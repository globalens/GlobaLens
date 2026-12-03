# ADR-0022 — Decode the P1 point shard with Flechette and fzstd

Proposed · 30 November 2026 · Phase 1, task 13

## Context

The publisher writes a point object containing two Arrow IPC streams. The second stream holds area counts. Each compressed buffer inside each stream uses zstd. The browser needs signed int16 coordinates, unsigned article keys and exact counts to draw the precision layers. The SVG first paint has no use for these data. [Phase 1 design, §6.3](../design/p1.md#63-point-shard-proposed-schema) · [Publisher PR](https://github.com/globalens/GlobaLens/pull/16)

## Prior and options

The render lab already pins Flechette 2.8.0. We expected its column accessors to expose the coordinates as typed arrays once a codec could decode the producer’s compressed buffers. Its codec interface returns a byte array synchronously. The browser’s native DecompressionStream delivers output asynchronously. Using it here would require changing the reader or preprocessing Arrow’s individual buffer messages. The Apache Arrow JavaScript library is another reader to test if a future producer field falls outside Flechette’s support. [Flechette](https://idl.uw.edu/flechette/) · [DecompressionStream](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream) · [Arrow JavaScript](https://arrow.apache.org/docs/js/)

fzstd supplies synchronous zstd decoding in JavaScript. A WebAssembly codec would introduce module initialization and another asset or an embedded binary. Revisit that option if decoding exceeds the frame or worker budget on the reference phone. [fzstd](https://github.com/101arrowz/fzstd)

## Decision

Expose `decodePointShard(bytes, ref)` from `@globalens/lens/point-shard`. Pin Flechette 2.8.0 (BSD-3-Clause) and fzstd 0.1.1 (MIT). Flechette’s wk-geojson dependency is BSD-3-Clause. Bundle the decoder with the layers that consume it. It requires neither a remote script nor a subscription. The default Lens entry stays independent of this module.

## Evidence

The checked-in mixed and empty objects come from the publisher’s `worker.shards.point_shard`. The generator reads them back with PyArrow to produce the expected columns. The public entry’s tests verify every column, segment bounds, the declared point count, schema versions and the distinction between city points and area counts. [Synthetic fixtures](../../packages/lens/tests/fixtures/generate.py) · [Decoder tests](../../packages/lens/src/point-shard.test.ts)

In a separate check, Chromium loaded the bundled decoder under a self-only script policy. Its ordered point and area column digests matched PyArrow over the final pointers of both private day replays and the local live store. The decoded coordinate arrays were signed int16. The comparison kept real titles and URLs out of the repository.

## Consequences

Task 13’s loader can pass a manifest reference and the corresponding bytes to the decoder. An incompatible schema or a mismatched manifest raises an error before a layer receives any data. The renderer must surface the normal failed-data state on that error. The published package contract lets a later codec change keep the same callers. First-route, complete globe-chunk and phone measurements still apply when the renderer starts importing it.
