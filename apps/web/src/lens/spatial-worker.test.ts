import { expect, test, vi } from "vitest";
import { createLensCap } from "@globalens/lens/cap";
import type { WorkerReply, WorkerRequest } from "./spatial-protocol";
import { SpatialReader } from "./spatial-reader";

const cap = createLensCap(0, 0, 1);
const points = () => ({ vectors: new Float32Array(120_000), iv: new Uint32Array(40_000), lang: new Uint8Array(40_000), cell: new Uint8Array(40_000) });
class FakeWorker {
  messages: WorkerRequest[] = [];
  onmessage: ((event: { data: WorkerReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage(request: WorkerRequest) { this.messages.push(request); }
  reply(data: WorkerReply) { this.onmessage?.({ data }); }
}

test("cold reads proceed synchronously, warm reads reuse columns, and cancelled replies cannot replace a new selection", async () => {
  vi.useFakeTimers();
  const worker = new FakeWorker();
  const reader = new SpatialReader(() => worker as unknown as Worker);
  try {
    const columns = [points()], signal = new AbortController().signal;
    const first = await reader.select(columns, cap, null, signal);
    expect(first).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    const registered = worker.messages[0];
    if (registered?.type !== "window") throw Error("window missing");
    worker.reply({ type: "ready", version: registered.version });
    const controller = new AbortController();
    const cancelled = reader.select(columns, cap, null, controller.signal);
    const expectation = expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    controller.abort(); await expectation;
    const next = reader.select(columns, cap, 0, signal);
    const [stale, current] = worker.messages.slice(1);
    if (stale?.type !== "select" || current?.type !== "select") throw Error("request missing");
    worker.reply({ type: "selection", id: stale.id, selections: [] });
    worker.reply({ type: "selection", id: current.id, selections: first });
    expect(await next).toEqual(first);
    expect(worker.messages.filter(r => r.type === "window")).toHaveLength(1);
  } finally { reader.close(); vi.useRealTimers(); }
});

test("worker failure falls back to the same selection without losing a pending read", async () => {
  vi.useFakeTimers();
  const worker = new FakeWorker(), reader = new SpatialReader(() => worker as unknown as Worker);
  try {
    const columns = [points()], signal = new AbortController().signal;
    const expected = await reader.select(columns, cap, 0, signal);
    await vi.advanceTimersByTimeAsync(0);
    worker.reply({ type: "ready", version: 1 });
    const pending = reader.select(columns, cap, 0, signal);
    worker.onerror?.();
    expect(await pending).toEqual(expected);
    expect(worker.terminate).toHaveBeenCalledOnce();
  } finally { reader.close(); vi.useRealTimers(); }
});

test("a short window leaves the worker unloaded and a newer registration ignores older acknowledgements", async () => {
  vi.useFakeTimers();
  const worker = new FakeWorker();
  const open = vi.fn(() => worker as unknown as Worker);
  const reader = new SpatialReader(open);
  const signal = new AbortController().signal;
  try {
    await reader.select([], cap, null, signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(open).not.toHaveBeenCalled();
    const older = [points()];
    const newer = [points()];
    await reader.select(older, cap, null, signal);
    await vi.advanceTimersByTimeAsync(0);
    await reader.select(newer, cap, null, signal);
    await vi.advanceTimersByTimeAsync(0);
    worker.reply({ type: "ready", version: 1 });
    const local = await reader.select(newer, cap, null, signal);
    expect(worker.messages.map(message => message.type)).toEqual(["window", "window"]);
    worker.reply({ type: "ready", version: 2 });
    const hanging = reader.select(newer, cap, null, signal);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await hanging).toEqual(local);
  } finally {
    reader.close();
    vi.useRealTimers();
  }
});

test("switching to a short replay releases the retained large window", async () => {
  vi.useFakeTimers();
  const worker = new FakeWorker();
  const reader = new SpatialReader(() => worker as unknown as Worker);
  const signal = new AbortController().signal;
  try {
    await reader.select([points()], cap, null, signal);
    await vi.advanceTimersByTimeAsync(0);
    await reader.select([], cap, null, signal);
    expect(worker.terminate).toHaveBeenCalledOnce();
  } finally {
    reader.close();
    vi.useRealTimers();
  }
});
