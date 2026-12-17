import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";

const temporaryDirectory = await mkdtemp(join(process.cwd(), ".tmp-studio-contract-"));

const compile = (source) => ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const priceSource = await readFile(new URL("../src/lib/publication-price.ts", import.meta.url), "utf8");
const assetUrlSource = await readFile(new URL("../src/lib/publication-asset-url.mjs", import.meta.url), "utf8");
const schemaSource = await readFile(new URL("../src/lib/publication-schema.ts", import.meta.url), "utf8");

await writeFile(join(temporaryDirectory, "publication-price.mjs"), compile(priceSource));
await writeFile(join(temporaryDirectory, "publication-asset-url.mjs"), assetUrlSource);
const compiledSchema = compile(schemaSource)
  .replaceAll('"@/lib/publication-price"', '"./publication-price.mjs"')
  .replaceAll('"@/lib/publication-asset-url.mjs"', '"./publication-asset-url.mjs"');
await writeFile(join(temporaryDirectory, "publication-schema.mjs"), compiledSchema);

const { websitePayloadSchema } = await import(
  pathToFileURL(join(temporaryDirectory, "publication-schema.mjs")).href
);
await rm(temporaryDirectory, { recursive: true, force: true });

const studioFixture = JSON.parse(
  await readFile(new URL("./fixtures/studio-package-website-contract-v1.json", import.meta.url), "utf8")
);

test("source-derived Studio package fixture is rejected at both incompatible media boundaries", () => {
  const result = websitePayloadSchema.safeParse(studioFixture.website_payload);

  assert.equal(result.success, false);
  if (!result.success) {
    const issuePaths = result.error.issues.map((issue) => issue.path.join("."));
    assert.ok(issuePaths.includes("assets.cover"), issuePaths.join(", "));
    assert.ok(issuePaths.includes("assets.downloadable_files"), issuePaths.join(", "));
    assert.ok(
      result.error.issues.some((issue) => issue.message === "paid_media_requires_private_asset_contract"),
      JSON.stringify(result.error.issues)
    );
  }
});

test("catalogue-only package projection is accepted when public media uses absolute HTTPS and paid files are absent", () => {
  const payload = {
    ...studioFixture.website_payload,
    assets: {
      ...studioFixture.website_payload.assets,
      cover: "https://cdn.example.com/public/cover-001.png",
      downloadable_files: [],
    },
  };

  const result = websitePayloadSchema.safeParse(payload);
  assert.equal(result.success, true, JSON.stringify(result.error?.issues ?? []));
  if (result.success) {
    assert.equal(result.data.assets.cover, "https://cdn.example.com/public/cover-001.png");
    assert.deepEqual(result.data.assets.downloadable_files, []);
  }
});
