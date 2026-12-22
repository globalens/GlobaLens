// When the globe comes to rest, the lead story's light and its row in the newspaper swell once,
// together, so the eye connects the two (plan §4, "develop on settle").
import { useEffect, useRef, type RefObject } from "react";
import type { LensCap } from "@globalens/lens/cap";
import type { StoryId } from "./story-point";

/** After the list has taken its new order. */
export const ANSWER_DELAY_MS = 300;
export const ANSWER_MS = 1200;

/** One soft rise and fall, from 0 through 1 and back. It starts and ends at rest. */
export const swell = (elapsed: number) =>
  elapsed <= 0 || elapsed >= ANSWER_MS ? 0 : Math.sin(Math.PI * elapsed / ANSWER_MS) ** 2;

const TINT = "color-mix(in srgb, var(--color-att-2) 15%, transparent)";

export function useSettleMoment(list: RefObject<HTMLElement | null>, page: {cap: LensCap; rows: readonly StoryId[]} | null,
  answer: (story: StoryId) => boolean) {
  // New reports for the same view, or a longer list, are not a new arrival.
  const answered = useRef<LensCap | null>(null);
  useEffect(() => {
    const lead = page?.rows[0];
    if (!page || !lead || answered.current === page.cap) return;
    let animation: Animation | undefined;
    const timer = window.setTimeout(() => {
      if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const row = list.current?.firstElementChild;
      if (!row || !answer(lead)) return;
      answered.current = page.cap;
      const rest = {backgroundColor:"transparent"};
      animation = row.animate([rest, {backgroundColor:TINT}, rest], {id:"settle-moment", duration:ANSWER_MS, easing:"ease-in-out"});
    }, ANSWER_DELAY_MS);
    return () => { window.clearTimeout(timer); animation?.cancel(); };
  }, [list, page, answer]);
}
