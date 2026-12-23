// The place someone chose in the search. It names the page until the globe moves away from it.
import { EARTH_RADIUS_KM } from "./geometry";

export interface PickedPlace {
  name: string; longitude: number; latitude: number;
  /** A state or province. The ring then stands around all of it, not around a point. */
  isRegion?: boolean | undefined;
}
interface View { longitude: number; latitude: number; radiusKm: number }

const rad = Math.PI / 180;
function apartKm(a: Pick<View,"longitude" | "latitude">, b: Pick<View,"longitude" | "latitude">) {
  const h = Math.sin((a.latitude - b.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((a.longitude - b.longitude) * rad / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}

// A wheel zooms around the pointer, which shifts the centre by the pointer's distance from it, in rings,
// times the change of the ring. A pointer is rarely more than three rings away.
const POINTER_RINGS = 3;
/** Whether the way from one view to the next was only a zoom, and the place is still inside the ring. */
export function staysAt(place: PickedPlace, from: View, to: View): boolean {
  return apartKm(from, to) <= 0.02 * to.radiusKm + POINTER_RINGS * Math.abs(to.radiusKm - from.radiusKm) &&
    apartKm(place, to) <= to.radiusKm;
}

/** Kept in the history entry and never in the address, where a link could write any text into the page. */
export const PICKED_PLACE = "glPickedPlace";
export function pickedPlace(state: unknown): PickedPlace | null {
  if (!state || typeof state !== "object" || !(PICKED_PLACE in state)) return null;
  const saved = state[PICKED_PLACE] as Partial<PickedPlace> | null;
  return saved && typeof saved.name === "string" && saved.name.length > 0 && saved.name.length <= 160 &&
    Number.isFinite(saved.longitude) && Number.isFinite(saved.latitude) ? saved as PickedPlace : null;
}

/** The longest "North Carolina, United States" that stays on one line beside the language on a 320 px screen. */
const COUNTRY_LINE = 29;
/** "Springfield, Illinois, United States", without the state when the line has no room for it. */
export function headingName(name: string): string {
  const [town = "", ...rest] = name.split(", ");
  return rest.length > 1 && rest.join(", ").length > COUNTRY_LINE ? town + ", " + rest.at(-1) : name;
}
