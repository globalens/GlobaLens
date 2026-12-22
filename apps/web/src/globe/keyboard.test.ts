import { expect, test, vi } from "vitest";
import { mapKeys } from "./keyboard";

test("each key asks for one step and leaves browser shortcuts alone", () => {
  const actions = {toggleTiming:vi.fn(), dismiss:vi.fn(), pan:vi.fn(), zoom:vi.fn()};
  const handle = mapKeys(actions);
  const press = (key: string, more = {}) => {
    const event = {key, preventDefault:vi.fn(), stopPropagation:vi.fn(), ...more};
    handle(event as unknown as KeyboardEvent);
    return event;
  };
  expect(press("ArrowLeft").preventDefault).toHaveBeenCalled();
  press("ArrowDown", {shiftKey:true});
  expect(actions.pan.mock.calls).toEqual([[-8, 0], [0, 72]]);
  for (const key of ["[", "]", "+", "-"]) press(key);
  expect(actions.zoom.mock.calls).toEqual([[0.5], [-0.5], [1], [-1]]);
  expect(press("ArrowLeft", {metaKey:true}).preventDefault).not.toHaveBeenCalled();
  expect(press("a").preventDefault).not.toHaveBeenCalled();
  press("Escape");
  press("P", {shiftKey:true});
  press("P", {shiftKey:true, repeat:true});
  expect(actions.dismiss).toHaveBeenCalledOnce();
  expect(actions.toggleTiming).toHaveBeenCalledOnce();
  expect(actions.pan).toHaveBeenCalledTimes(2);
});
