export type ParsedByteRange =
  | { kind: "valid"; start: number; end: number; length: number }
  | { kind: "invalid" };

export function parseSingleByteRange(
  header: string,
  size: number,
): ParsedByteRange;
