import test from "node:test";
import assert from "node:assert/strict";
import { toPublicCatalogView } from "../src/lib/publication-public-view.mjs";

test("public catalog projection never emits paid file URLs, IDs, hashes or storage keys", () => {
  const result = toPublicCatalogView({
    title: "Baribudos", price: 4.99, project_id: "p1",
    assets: {
      cover: "https://cdn.example/cover.webp",
      gallery: ["https://cdn.example/page.webp"],
      private_downloads: [{ asset_id: "paid_asset_01", sha256: "a".repeat(64), storage_key: "private/v1/a" }],
      downloadable_files: ["https://private.example/book.epub"],
    },
    _studio: { checksum: "secret" },
  });
  assert.equal(result.title, "Baribudos");
  assert.deepEqual(result.assets, {
    cover: "https://cdn.example/cover.webp",
    gallery: ["https://cdn.example/page.webp"],
  });
  const serialized = JSON.stringify(result);
  for (const secret of ["private_downloads", "downloadable_files", "paid_asset_01", "private/v1/a", "secret", "book.epub"]) {
    assert.equal(serialized.includes(secret), false, secret);
  }
});
