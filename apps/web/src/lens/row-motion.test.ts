import { afterEach, expect, test, vi } from "vitest";
import { finishRows, prepareRows } from "./row-motion";

function element(y: number) {
  return {
    y,
    getBoundingClientRect() { return {top:this.y}; },
    animate: vi.fn(() => ({finished:Promise.resolve(), cancel:vi.fn()})),
  };
}
function setup(reduced: boolean) {
  vi.stubGlobal("document", {hidden:false});
  vi.stubGlobal("Element", class { animate() {} });
  vi.stubGlobal("matchMedia", () => ({matches:reduced}));
  const a = element(10), b = element(40), c = element(70), d = element(40);
  const list = Object.assign(element(10), {children:[a,b,c]});
  return {a,b,c,d,list,dom:list as unknown as HTMLElement};
}
afterEach(() => vi.unstubAllGlobals());

test("departures fade first, retained DOM rows move, entering rows fade and layout shifts cancel out", async () => {
  const {a,b,c,d,list,dom} = setup(false);
  const signal = new AbortController().signal;
  const before = await prepareRows(dom, [{hash:"a"},{hash:"b"},{hash:"c"}], [{hash:"c"},{hash:"d"},{hash:"a"}], signal);
  expect(b.animate).toHaveBeenCalledOnce();
  expect(a.animate).not.toHaveBeenCalled();
  expect(c.animate).not.toHaveBeenCalled();
  if (!before) throw new Error("missing layout");
  list.y = 40; a.y = 100; c.y = 40; d.y = 70;
  list.children = [c,d,a];
  finishRows(dom, before, signal);
  expect(c.animate).toHaveBeenCalledWith([{transform:"translateY(60px)"},{transform:"translateY(0)"}],expect.anything());
  expect(a.animate).toHaveBeenCalledWith([{transform:"translateY(-60px)"},{transform:"translateY(0)"}],expect.anything());
  expect(d.animate).toHaveBeenCalledWith([{opacity:0},{opacity:1}],expect.anything());
});

test("reduced motion cuts immediately and an interrupted settle cannot animate more rows", async () => {
  const {a,dom} = setup(true);
  const controller = new AbortController();
  expect(await prepareRows(dom,[{hash:"a"}],[],controller.signal)).toBeNull();
  finishRows(dom,new Map(),controller.signal);
  controller.abort();
  vi.stubGlobal("matchMedia", () => ({matches:false}));
  expect(await prepareRows(dom,[],[],controller.signal)).toBeNull();
  finishRows(dom,new Map(),controller.signal);
  expect(a.animate).not.toHaveBeenCalled();
});

test("rows below the shown ones fade in, and a shown row that grew shakes nothing", async () => {
  const {a,b,c,list,dom} = setup(false);
  const signal = new AbortController().signal;
  const shown = [{hash:"a"},{hash:"b"},{hash:"c"}];
  const before = await prepareRows(dom, shown, [...shown,{hash:"e"}], signal, true);
  if (!before) throw new Error("missing layout");
  const e = element(120);
  b.y = 60; c.y = 90;
  list.children = [a,b,c,e];
  finishRows(dom, before, signal, true);
  for (const old of [a,b,c]) expect(old.animate).not.toHaveBeenCalled();
  expect(e.animate).toHaveBeenCalledWith([{opacity:0.6},{opacity:1}],expect.anything());
});

test("rows of another hour replace the old ones without a gap", async () => {
  const {a,b,c,d,list,dom} = setup(false);
  const signal = new AbortController().signal;
  const before = await prepareRows(dom, [{hash:"a"},{hash:"b"},{hash:"c"}], [{hash:"d"}], signal, true);
  for (const old of [a,b,c]) expect(old.animate).not.toHaveBeenCalled();
  if (!before) throw new Error("missing layout");
  list.children = [d];
  finishRows(dom, before, signal, true);
  expect(d.animate).toHaveBeenCalledWith([{opacity:0.6},{opacity:1}],expect.anything());
});
