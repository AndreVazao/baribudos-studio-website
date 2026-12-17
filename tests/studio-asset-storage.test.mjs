import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = await mkdtemp(join(tmpdir(), "baribudos-studio-assets-"));
const build = async (sourcePath, outputPath, replacements = []) => {
  const source = await readFile(new URL(sourcePath, import.meta.url), "utf8");
  let compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const [from, to] of replacements) compiled = compiled.replaceAll(from, to);
  const target = join(root, outputPath);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(target, compiled);
  return target;
};

const contractPath = await build("../src/lib/studio-asset-storage.ts", "studio-asset-storage.mjs");
const adapterPath = await build("../src/lib/local-test-studio-asset-storage.ts", "local-test-studio-asset-storage.mjs", [[
  '"./studio-asset-storage"', '"./studio-asset-storage.mjs"'
]]);
const s3AdapterPath = await build("../src/lib/s3-compatible-studio-asset-storage.ts", "s3-compatible-studio-asset-storage.mjs", [[
  '"./studio-asset-storage"', '"./studio-asset-storage.mjs"'
]]);
const { LocalTestStudioAssetStorage } = await import(pathToFileURL(adapterPath));
const {
  S3CompatibleStudioAssetStorage,
  createS3CompatibleStudioAssetStorageFromEnv,
} = await import(pathToFileURL(s3AdapterPath));
const { assertStudioAssetStorageKey } = await import(pathToFileURL(contractPath));

test("local test storage writes and reads exact bytes under an opaque key", async () => {
  const storage = new LocalTestStudioAssetStorage(join(root, "store"));
  const bytes = Buffer.from([0, 1, 2, 255, 10]);
  await storage.put("publication/asset-01", bytes);
  assert.deepEqual(await storage.read("publication/asset-01"), bytes);
  assert.equal(await storage.has("publication/asset-01"), true);
});

test("replaying identical bytes is idempotent and changed bytes conflict", async () => {
  const storage = new LocalTestStudioAssetStorage(join(root, "idempotent"));
  const bytes = Buffer.from("stable-content");
  await storage.put("pub/cover", bytes);
  await storage.put("pub/cover", bytes);
  assert.deepEqual(await storage.read("pub/cover"), bytes);
  await assert.rejects(storage.put("pub/cover", Buffer.from("tampered")), /immutable_conflict/);
  assert.deepEqual(await storage.read("pub/cover"), bytes);
});

test("missing keys read as null and remove is idempotent", async () => {
  const storage = new LocalTestStudioAssetStorage(join(root, "missing"));
  assert.equal(await storage.read("absent"), null);
  assert.equal(await storage.has("absent"), false);
  await storage.remove("absent");
});

test("local storage supports inclusive range reads", async () => {
  const storage = new LocalTestStudioAssetStorage(join(root, "local-range"));
  await storage.put("pub/range", Buffer.from("0123456789"));
  assert.deepEqual(await storage.readRange("pub/range", 3, 6), Buffer.from("3456"));
  assert.equal(await storage.readRange("absent", 0, 2), null);
  await assert.rejects(storage.readRange("pub/range", -1), /range_invalid/);
});

test("unsafe keys and non-absolute roots are rejected", async () => {
  for (const key of ["../escape", "a/../b", "/absolute", "a//b", ""]) {
    assert.throws(() => assertStudioAssetStorageKey(key), /invalid_studio_asset_storage_key/);
  }
  assert.throws(() => new LocalTestStudioAssetStorage("relative/path"), /root_must_be_absolute/);
});

test("temporary staging files are cleaned after successful writes", async () => {
  const directory = join(root, "cleanup");
  const storage = new LocalTestStudioAssetStorage(directory);
  await storage.put("nested/asset", Buffer.from("ok"));
  const entries = await readdir(join(directory, "nested"));
  assert.deepEqual(entries, ["asset"]);
});

async function createS3ProtocolDouble() {
  const objects = new Map();
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean);
    const key = decodeURIComponent(parts.slice(1).join("/"));
    const authorization = request.headers.authorization || "";
    if (!authorization.startsWith("AWS4-HMAC-SHA256 ")
      || !request.headers["x-amz-date"]
      || !request.headers["x-amz-content-sha256"]) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === "PUT") {
      if (request.headers["if-none-match"] !== "*") {
        response.writeHead(400).end();
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const bytes = Buffer.concat(chunks);
      if (objects.has(key)) {
        response.writeHead(412).end();
        return;
      }
      objects.set(key, bytes);
      response.writeHead(200).end();
      return;
    }
    if (request.method === "GET") {
      const bytes = objects.get(key);
      if (!bytes) {
        response.writeHead(404).end();
        return;
      }
      const range = request.headers.range;
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!match) {
          response.writeHead(416).end();
          return;
        }
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
        if (start >= bytes.length || end < start) {
          response.writeHead(416).end();
          return;
        }
        const chunk = bytes.subarray(start, end + 1);
        response.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${bytes.length}`,
          "Content-Length": String(chunk.length),
        }).end(chunk);
        return;
      }
      response.writeHead(200, { "Content-Length": String(bytes.length) }).end(bytes);
      return;
    }
    if (request.method === "HEAD") {
      response.writeHead(objects.has(key) ? 200 : 404).end();
      return;
    }
    if (request.method === "DELETE") {
      objects.delete(key);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(405).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test_server_address_unavailable");
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test("S3-compatible adapter signs requests, writes idempotently, reads and resumes byte ranges", async () => {
  const protocol = await createS3ProtocolDouble();
  try {
    const storage = new S3CompatibleStudioAssetStorage({
      endpoint: protocol.endpoint,
      bucket: "private-assets",
      region: "test-region-1",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key-not-real",
      allowHttpForTests: true,
    });
    const bytes = Buffer.from("0123456789");
    await storage.put("publication/asset.bin", bytes);
    await storage.put("publication/asset.bin", bytes);
    assert.deepEqual(await storage.read("publication/asset.bin"), bytes);
    assert.deepEqual(await storage.readRange("publication/asset.bin", 4, 7), Buffer.from("4567"));
    assert.deepEqual(await storage.readRange("publication/asset.bin", 8), Buffer.from("89"));
    assert.equal(await storage.has("publication/asset.bin"), true);
    await assert.rejects(
      storage.put("publication/asset.bin", Buffer.from("tampered")),
      /immutable_conflict/,
    );
    assert.equal(await storage.read("missing/object"), null);
    assert.equal(await storage.readRange("missing/object", 0, 1), null);
    assert.equal(await storage.has("missing/object"), false);
    await storage.remove("publication/asset.bin");
    await storage.remove("publication/asset.bin");
    assert.equal(await storage.has("publication/asset.bin"), false);
  } finally {
    await protocol.close();
  }
});

test("S3 environment configuration is all-or-nothing and never falls back", () => {
  assert.equal(createS3CompatibleStudioAssetStorageFromEnv({}), null);
  assert.throws(
    () => createS3CompatibleStudioAssetStorageFromEnv({
      STUDIO_ASSET_S3_ENDPOINT: "https://objects.example.test",
      STUDIO_ASSET_S3_BUCKET: "private-assets",
    }),
    /configuration_incomplete/,
  );
  assert.throws(() => new S3CompatibleStudioAssetStorage({
    endpoint: "https://objects.example.test",
    bucket: "private-assets",
    region: "region-1",
    accessKeyId: "",
    secretAccessKey: "",
  }), /accessKeyId_missing_or_invalid/);
  assert.throws(() => new S3CompatibleStudioAssetStorage({
    endpoint: "http://objects.example.test",
    bucket: "private-assets",
    region: "region-1",
    accessKeyId: "access-key",
    secretAccessKey: "secret-key",
  }), /endpoint_must_be_https/);
});

test.after(async () => { await rm(root, { recursive: true, force: true }); });
