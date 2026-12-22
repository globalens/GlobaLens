// The map's keys. MapLibre's own handler is off, because every key here eases to an end that
// repeated presses add to.
const ARROWS: Record<string, readonly [number, number]> = {ArrowLeft:[-1, 0], ArrowRight:[1, 0], ArrowUp:[0, -1], ArrowDown:[0, 1]};
const ZOOMS: Record<string, number> = {"[":0.5, "]":-0.5, "+":1, "=":1, "-":-1, "_":-1};
const STEP_PX = 8, LONG_STEP_PX = 72;

export function mapKeys(actions: {
  toggleTiming(): void; dismiss(): void; pan(x: number, y: number): void; zoom(delta: number): void;
}) {
  return (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey && event.key.toLowerCase() === "p") {
      event.preventDefault();
      if (!event.repeat) actions.toggleTiming();
      return;
    }
    if (event.key === "Escape") { actions.dismiss(); return; }
    const arrow = ARROWS[event.key], zoom = ZOOMS[event.key];
    if (arrow) {
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? LONG_STEP_PX : STEP_PX;
      actions.pan(arrow[0] * step, arrow[1] * step);
    } else if (zoom !== undefined) {
      event.preventDefault();
      actions.zoom(zoom);
    }
  };
}
