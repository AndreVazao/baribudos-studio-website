import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSingleByteRange } from "../src/lib/private-asset-range.mjs";

test("byte ranges support bounded, open-ended and suffix resume requests", () => {
  assert.deepEqual(parseSingleByteRange("bytes=0-3", 10), { kind: "valid", start: 0, end: 3, length: 4 });
  assert.deepEqual(parseSingleByteRange("bytes=4-", 10), { kind: "valid", start: 4, end: 9, length: 6 });
  assert.deepEqual(parseSingleByteRange("bytes=-3", 10), { kind: "valid", start: 7, end: 9, length: 3 });
  assert.deepEqual(parseSingleByteRange("bytes=7-99", 10), { kind: "valid", start: 7, end: 9, length: 3 });
});

test("byte ranges reject malformed, multi-range, unsatisfiable and zero-byte requests", () => {
  for (const header of ["items=0-1", "bytes=1-2,4-5", "bytes=-0", "bytes=10-", "bytes=5-2", "bytes=-", "bytes=abc"]) {
    assert.deepEqual(parseSingleByteRange(header, 10), { kind: "invalid" }, header);
  }
  assert.deepEqual(parseSingleByteRange("bytes=0-", 0), { kind: "invalid" });
});
