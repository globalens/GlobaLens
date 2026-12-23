// Keep headline links in their native DOM nodes. Only the opacity and transform are animated.
interface Row { hash: string }
type Before = Map<Element, number>;
const EXIT_MS = 140;
const MOVE_MS = 280;
/** Where a new row starts when it takes the place of another hour's: already readable. */
const READABLE = 0.6;
function motionAllowed() {
  return !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    typeof Element.prototype.animate === "function";
}
function play(element: Element, frames: Keyframe[], duration: number, signal: AbortSignal): Animation {
  const animation = element.animate(frames, {duration, easing:"ease-out"});
  const cancel = () => animation.cancel();
  signal.addEventListener("abort", cancel, {once:true});
  const cleanup = () => signal.removeEventListener("abort", cancel);
  void animation.finished.then(cleanup, cleanup);
  return animation;
}

/**
 * Capture the settled positions and fade departing rows before React reconciles the list.
 * With `hold`, rows for another hour of the same view replace the old ones without a gap.
 */
export async function prepareRows(
  list: HTMLElement | null, previous: readonly Row[], next: readonly Row[], signal: AbortSignal, hold = false,
): Promise<Before | null> {
  if (!list || signal.aborted || !motionAllowed()) return null;
  const hashes = new Set(next.map(row => row.hash));
  const nodes = [...list.children];
  const fading = nodes.flatMap((node, index) => {
    const row = previous[index];
    return !hold && row && !hashes.has(row.hash)
      ? [play(node, [{opacity:1}, {opacity:0}], EXIT_MS, signal).finished] : [];
  });
  if (fading.length) await Promise.allSettled(fading);
  if (signal.aborted || !motionAllowed()) return null;
  const top = list.getBoundingClientRect().top;
  return new Map(nodes.map(node => [node, node.getBoundingClientRect().top - top]));
}

/** Called after reconciliation, before paint. Object identity distinguishes retained and new links. */
export function finishRows(list: HTMLElement | null, before: Before, signal: AbortSignal, hold = false): void {
  if (!list || signal.aborted || !motionAllowed()) return;
  const top = list.getBoundingClientRect().top;
  // Read layout before starting animations. Positions are relative to the list so scrolling the
  // panel or expanding its drawer does not masquerade as a change in headline rank.
  const positions = [...list.children].map(node => ({node, after:node.getBoundingClientRect().top - top}));
  // Older headlines only go below. A shown row can have grown by a line, and the browser then keeps
  // the view where it is. A slide would shake every row in it.
  const longer = [...before.keys()].every((node, i) => node === positions[i]?.node);
  for (const {node, after} of positions) {
    const was = before.get(node);
    if (was === undefined) {
      play(node, [{opacity:hold ? READABLE : 0}, {opacity:1}], MOVE_MS, signal);
    } else if (!longer && Math.abs(was - after) > 0.5) {
      play(node, [{transform:`translateY(${was - after}px)`}, {transform:"translateY(0)"}], MOVE_MS, signal);
    }
  }
}
