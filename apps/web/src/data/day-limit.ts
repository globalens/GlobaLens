// The free preview answers a limited number of byte ranges a day (ADR-0037). Past that, Cloudflare
// answers 429 until midnight UTC, and trying again before then cannot work. Whole files are static
// there and have no limit, so a saved day asks for them at their static address.
import { storedPath } from "../../free-preview/parts";
import { SAVED_DAY } from "./hosts";

export class DayLimit extends Error {}

/** Pass a response on, unless it says that a saved day has used up its reads. */
export function withinDayLimit(response: Response, savedDay: string | null = SAVED_DAY): Response {
  if (savedDay !== null && response.status === 429) throw new DayLimit("this preview's free reads for the day are used up");
  return response;
}

/** Where to ask: a live site has one address for a file, and a saved day a free one for a whole file. */
function address(input: string | URL | Request, init?: RequestInit) {
  if (SAVED_DAY === null || input instanceof Request || new Headers(init?.headers).has("Range")) return input;
  return storedPath(String(input));
}

export const dayFetch: typeof fetch = async (input, init) => withinDayLimit(await fetch(address(input, init), init));
