import test from "node:test";
import assert from "node:assert/strict";
import { toPublicCatalogView } from "../src/lib/publication-public-view.mjs";
test("public catalog projection excludes every private asset locator and private payload field", () => {
  const view = toPublicCatalogView({ title:"Book", price:3.5, project_id:"p", _studio:{checksum:"private"},
    assets:{cover:"https://cdn.example/cover.webp",private_downloads:[{asset_id:"paid_asset_01",sha256:"a".repeat(64),storage_key:"private/v1/a"}],downloadable_files:["https://private.example/book.epub"]}});
  assert.equal(view.title,"Book");
  assert.deepEqual(view.assets,{cover:"https://cdn.example/cover.webp"});
  const json=JSON.stringify(view);
  for (const forbidden of ["private_downloads","downloadable_files","paid_asset_01","private/v1/a","book.epub","checksum"]) assert.equal(json.includes(forbidden),false);
});
