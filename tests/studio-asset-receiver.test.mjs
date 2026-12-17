import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = await mkdtemp(join(tmpdir(), "baribudos-asset-receiver-"));
const source = await (await import("node:fs/promises")).readFile(
  new URL("../src/lib/studio-asset-receiver.ts", import.meta.url), "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const modulePath = join(root, "studio-asset-receiver.mjs");
await (await import("node:fs/promises")).writeFile(modulePath, compiled);
const { receiveStudioAsset } = await import(pathToFileURL(modulePath));

class MemoryStorage {
  objects = new Map();
  async put(key, bytes) {
    if (this.objects.has(key) && !this.objects.get(key).equals(bytes)) {
      throw new Error("immutable_conflict");
    }
    this.objects.set(key, Buffer.from(bytes));
  }
  async read(key) { return this.objects.get(key) ?? null; }
  async has(key) { return this.objects.has(key); }
  async remove(key) { this.objects.delete(key); }
}

const validBytes = Buffer.from("%PDF-1.7\nminimal test fixture");
const digest = createHash("sha256").update(validBytes).digest("hex");
const makeRequest = (bytes = validBytes, overrides = {}) => new Request(
  "https://website.invalid/api/studio/assets/testasset01",
  {
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
      "x-asset-content-type": "application/pdf",
      "x-asset-size": String(bytes.length),
      "x-asset-sha256": digest,
      ...overrides,
    },
    body: bytes,
  },
);

test("valid authenticated PDF is stored byte-for-byte after all checks", async () => {
  const storage = new MemoryStorage();
  const result = await receiveStudioAsset(makeRequest(), storage, "testasset01", {
    authenticate() {}, maxBytes: 1024,
  });
  assert.equal(result.sha256, digest);
  assert.equal(result.content_type, "application/pdf");
  assert.deepEqual(await storage.read("incoming/testasset01"), validBytes);
});

test("tampered bytes are rejected and nothing is stored", async () => {
  const storage = new MemoryStorage();
  const altered = Buffer.from("%PDF-1.7\nadulterated");
  await assert.rejects(
    receiveStudioAsset(makeRequest(altered), storage, "testasset02", { authenticate() {}, maxBytes: 1024 }),
    /asset_sha256_mismatch/,
  );
  assert.equal(storage.objects.size, 0);
});

test("declared MIME that does not match the byte signature is rejected", async () => {
  const storage = new MemoryStorage();
  await assert.rejects(
    receiveStudioAsset(makeRequest(validBytes, { "x-asset-content-type": "image/png" }), storage, "testasset03", {
      authenticate() {}, maxBytes: 1024,
    }),
    /asset_content_type_mismatch/,
  );
  assert.equal(storage.objects.size, 0);
});

test("missing authentication is rejected before reading or storing bytes", async () => {
  const storage = new MemoryStorage();
  await assert.rejects(
    receiveStudioAsset(makeRequest(), storage, "testasset04", {
      authenticate() { throw Object.assign(new Error("Unauthorized studio request."), { status: 401 }); },
      maxBytes: 1024,
    }),
    /Unauthorized studio request/,
  );
  assert.equal(storage.objects.size, 0);
});

test("oversized assets and mismatched declared sizes are rejected", async () => {
  const storage = new MemoryStorage();
  await assert.rejects(
    receiveStudioAsset(makeRequest(), storage, "testasset05", { authenticate() {}, maxBytes: 4 }),
    /asset_too_large/,
  );
  await assert.rejects(
    receiveStudioAsset(makeRequest(validBytes, { "x-asset-size": "1" }), storage, "testasset06", {
      authenticate() {}, maxBytes: 1024,
    }),
    /asset_size_mismatch/,
  );
  assert.equal(storage.objects.size, 0);
});

test.after(async () => { await rm(root, { recursive: true, force: true }); });
