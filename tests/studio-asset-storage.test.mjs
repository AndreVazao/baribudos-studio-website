import assert from "node:assert/strict";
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
const { LocalTestStudioAssetStorage } = await import(pathToFileURL(adapterPath));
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

test.after(async () => { await rm(root, { recursive: true, force: true }); });
