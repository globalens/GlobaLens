// The one place that says which clock the page reads. A saved day's badge names a day in UTC (ADR-0037),
// so every time on such a page is in UTC too. The live site uses the visitor's own clock.
import { readerStrings } from "@globalens/ui";

import { SAVED_DAY } from "./hosts";

/** For Intl: "UTC" on a saved day, and undefined, which means the browser's own zone, otherwise. */
export const pageZone = (savedDay: string | null = SAVED_DAY): string | undefined => savedDay === null ? undefined : "UTC";

/** The words after a time that say which clock it is on. */
export const pageZoneName = (savedDay: string | null = SAVED_DAY): string => savedDay === null ? readerStrings.yourTime : readerStrings.utcTime;
