/** A single inclusive HTTP byte range. Ignore malformed/unsupported Range fields (RFC 9110 §14).
 * PMTiles and Arrow readers request a single range. Other clients can read the full object. */
export function dataRange(header: string | undefined, size: number):
  { start: number; end: number } | "unsatisfiable" | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return undefined;
  const [, first = "", last = ""] = match;
  if (!first && !last) return undefined;

  // A legal decimal offset can exceed JavaScript's safe integer range. Compare it to the
  // actual object size before converting the inclusive stream offsets to numbers.
  const length = BigInt(size);
  if (!first) {
    const suffix = BigInt(last);
    if (size === 0 || suffix === 0n) return "unsatisfiable";
    return { start: suffix >= length ? 0 : Number(length - suffix), end: size - 1 };
  }

  const start = BigInt(first);
  const end = last ? BigInt(last) : undefined;
  if (end !== undefined && end < start) return undefined;
  if (start >= length) return "unsatisfiable";
  return { start: Number(start), end: end === undefined || end >= length ? size - 1 : Number(end) };
}
