import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyAndStagePrivateAssets } from "../src/lib/studio-private-manifest.mjs";
class Store {
  objects = new Map(); writes = 0;
  async read(k) { return this.objects.get(k) ?? null; }
  async put(k,v) { this.writes++; this.objects.set(k,Buffer.from(v)); }
}
const epub = Buffer.from([80,75,3,4,98,111,111,107]);
const entry = (id, bytes=epub, role="PAID_EBOOK", mime="application/epub+zip") => ({
  asset_id:id, role, content_type:mime, size:bytes.length,
  sha256:createHash("sha256").update(bytes).digest("hex"),
});
test("missing manifest member aborts before staging any object", async () => {
  const s=new Store(); s.objects.set("incoming/a_asset_0001",epub);
  await assert.rejects(verifyAndStagePrivateAssets([entry("a_asset_0001"),entry("b_asset_0002")],"v1",s),/private_asset_missing/);
  assert.equal(s.writes,0);
});
test("altered bytes and wrong MIME abort before staging", async () => {
  const s=new Store(); s.objects.set("incoming/a_asset_0001",Buffer.from("altered"));
  await assert.rejects(verifyAndStagePrivateAssets([entry("a_asset_0001")],"v1",s),/integrity_mismatch/);
  s.objects.set("incoming/a_asset_0001",epub);
  await assert.rejects(verifyAndStagePrivateAssets([entry("a_asset_0001",epub,"PAID_EBOOK","image/png")],"v1",s),/type_mismatch/);
  assert.equal(s.writes,0);
});
test("valid replay uses same content-addressed private key", async () => {
  const s=new Store(); s.objects.set("incoming/a_asset_0001",epub);
  const a=await verifyAndStagePrivateAssets([entry("a_asset_0001")],"v1",s);
  const b=await verifyAndStagePrivateAssets([entry("a_asset_0001")],"v1",s);
  assert.deepEqual(a,b); assert.equal([...s.objects.keys()].filter(k=>k.startsWith("private/")).length,1);
});
test("cover is staged in public namespace and paid EPUB in private namespace", async () => {
  const s=new Store(); const cover=Buffer.from([255,216,255,0]);
  s.objects.set("incoming/cover_asset_01",cover); s.objects.set("incoming/paid_asset_0001",epub);
  const result=await verifyAndStagePrivateAssets([entry("cover_asset_01",cover,"PUBLIC_COVER","image/jpeg"),entry("paid_asset_0001")],"v1",s);
  assert.match(result[0].storage_key,/^public\//); assert.match(result[1].storage_key,/^private\//);
});


test("rejects EPUB bytes declared as a public cover before staging", async () => {
  const s=new Store(); s.objects.set("incoming/bad_cover_0001",epub);
  await assert.rejects(
    verifyAndStagePrivateAssets([entry("bad_cover_0001",epub,"PUBLIC_COVER","application/epub+zip")],"v1",s),
    /role_content_type_mismatch/
  );
  assert.equal(s.writes,0);
});

test("rejects image bytes declared as a paid EPUB before staging", async () => {
  const s=new Store(); const cover=Buffer.from([255,216,255,0]);
  s.objects.set("incoming/bad_epub_0001",cover);
  await assert.rejects(
    verifyAndStagePrivateAssets([entry("bad_epub_0001",cover,"PAID_EBOOK","image/jpeg")],"v1",s),
    /role_content_type_mismatch/
  );
  assert.equal(s.writes,0);
});
