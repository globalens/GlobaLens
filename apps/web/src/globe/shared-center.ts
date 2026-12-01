/** Parse only the explicit geographic centre. Self-contained for the pre-hydration SVG script. */
export function sharedCenter(ll: string | null): [number, number] | null {
  if (!ll || !/^-?(?:\d+\.?\d*|\.\d+),-?(?:\d+\.?\d*|\.\d+)$/.test(ll)) return null;
  const [lat, lon] = ll.split(",").map(Number);
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lon, lat];
}
