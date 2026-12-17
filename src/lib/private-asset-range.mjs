export function parseSingleByteRange(header, size) {
  if (typeof header !== "string" || !Number.isSafeInteger(size) || size < 0) {
    return { kind: "invalid" };
  }
  if (!header.startsWith("bytes=") || header.includes(",")) return { kind: "invalid" };
  const value = header.slice(6).trim();
  const match = /^(\\d*)-(\\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) return { kind: "invalid" };

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { kind: "invalid" };
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
      return { kind: "invalid" };
    }
    end = Math.min(end, size - 1);
  }
  return { kind: "valid", start, end, length: end - start + 1 };
}
