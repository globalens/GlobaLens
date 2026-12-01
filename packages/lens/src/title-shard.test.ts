import { expect, test, vi } from "vitest";

import { TITLE_STEP_BYTES, TitleShardRead } from "./index.js";

const url = "https://data.example/live/titles/synthetic.arrow";
const input = Uint8Array.from({ length: 475_013 }, (_, i) => i % 251);

function rangeResponse(start: number, end: number): Response {
  return new Response(input.slice(start, end + 1), {
    status: 206,
    headers: { "Content-Range": `bytes ${start}-${end}/${input.length}` },
  });
}

test("continues a large immutable shard across remaining settle budgets without skipping bytes", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(rangeResponse(0, 119_999))
    .mockResolvedValueOnce(rangeResponse(120_000, 369_999))
    .mockResolvedValueOnce(rangeResponse(370_000, input.length - 1));
  const shard = new TitleShardRead(url, input.length, fetcher);

  expect(await shard.read(120_000)).toBeNull();
  expect(shard.received).toBe(120_000);
  expect(await shard.read(0)).toBeNull();
  expect(await shard.read(TITLE_STEP_BYTES)).toBeNull();
  const bytes = await shard.read(TITLE_STEP_BYTES);
  expect(bytes?.length).toBe(input.length);
  expect(bytes?.every((byte, i) => byte === input[i])).toBe(true);
  expect(await shard.read(0)).toBe(bytes);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Range"))).toEqual([
    "bytes=0-119999", "bytes=120000-369999", "bytes=370000-475012",
  ]);
});

test("a small first-settle shard is a single normal GET", async () => {
  const fetcher = vi.fn<typeof fetch>(async function (this: unknown) {
    // Browser fetch rejects a method call with an unrelated receiver.
    expect(this).toBeUndefined();
    return new Response(input.slice(0, 6));
  });
  const shard = new TitleShardRead(url, 6, fetcher);
  expect(await shard.read(6)).toEqual(input.slice(0, 6));
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has("Range")).toBe(false);
});

test.each([
  ["ignored range", 200, {}, 256],
  ["failed range", 416, {}, 0],
  ["unexposed range", 206, {}, 6],
  ["wrong start", 206, { "Content-Range": "bytes 1-6/8" }, 6],
  ["wrong object size", 206, { "Content-Range": "bytes 0-5/90" }, 6],
  ["truncated", 206, { "Content-Range": "bytes 0-5/8" }, 3],
  ["extra bytes", 206, { "Content-Range": "bytes 0-5/8" }, 7],
  ["bad length", 206, { "Content-Range": "bytes 0-5/8", "Content-Length": "50" }, 6],
  ["encoded range", 206, { "Content-Range": "bytes 0-5/8", "Content-Encoding": "gzip" }, 6],
] as const)("rejects %s and keeps the confirmed offset for a retry", async (_, status, headers, length) => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(new Uint8Array(length), { status, headers }))
    .mockResolvedValueOnce(new Response(input.slice(0, 8)));
  const shard = new TitleShardRead(url, 8, fetcher);
  await expect(shard.read(6)).rejects.toThrow();
  expect(shard.received).toBe(0);
  expect(await shard.read(8)).toEqual(input.slice(0, 8));
});

test("cancels an ignored range before consuming its full body", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ cancel });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream));
  const shard = new TitleShardRead(url, input.length, fetcher);
  await expect(shard.read(3)).rejects.toThrow();
  expect(cancel).toHaveBeenCalledOnce();
  expect(shard.received).toBe(0);
});

test("interrupted reads retain previous ranges and overlapping reads cannot append twice", async () => {
  const abort = new AbortController();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(rangeResponse(0, 2))
    .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })))
    .mockResolvedValueOnce(rangeResponse(3, 7));
  const shard = new TitleShardRead(url, input.length, fetcher);
  await shard.read(3);
  const pending = shard.read(5, abort.signal);
  await expect(shard.read(5)).rejects.toThrow();
  abort.abort();
  await expect(pending).rejects.toThrow();
  expect(shard.received).toBe(3);
  await shard.read(5);
  expect(shard.received).toBe(8);
});

test("invalid sizes and budgets never schedule a request", async () => {
  const fetcher = vi.fn<typeof fetch>();
  expect(() => new TitleShardRead(url, 0, fetcher)).toThrow();
  const shard = new TitleShardRead(url, 10, fetcher);
  for (const budget of [-1, 0.5, 250_001, Infinity, NaN]) {
    await expect(shard.read(budget)).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
});
