// The free preview answers a limited number of map and live-file reads a day (ADR-0037). Past that,
// Cloudflare answers 429 until midnight UTC, and trying again before then cannot work.
import { SAVED_DAY } from "./hosts";

export class DayLimit extends Error {}

/** Pass a response on, unless it says that a saved day has used up its reads. */
export function withinDayLimit(response: Response, savedDay: string | null = SAVED_DAY): Response {
  if (savedDay !== null && response.status === 429) throw new DayLimit("this preview's free reads for the day are used up");
  return response;
}

export const dayFetch: typeof fetch = async (input, init) => withinDayLimit(await fetch(input, init));
