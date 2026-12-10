# ADR-0034 · Run frozen-reader translations ahead of time on CPU

Status: proposed · 3 December 2026 · Phase 2 reader

## Context

A reader following a moving globe needs the first headline immediately. The frozen title shards already carry the original title, source language, outlet and link. The reader fetches these shards within a byte allowance and caches their immutable keys. The phase plan also requires respect for publishers' AI-use reservations and a measured adequacy floor for each language.

## Decision

For the frozen reader, evaluate Mozilla's released English-target models in a separate offline batch process. Pin the upstream model files and Bergamot runtime in `models.lock`. The installer checks SHA-256 and stages the files locally. A Node worker runs the Bergamot WebAssembly build on the host CPU. Each process holds one language model. Browser responses carry prepared text, model revision and a source mark as optional columns in the original title shard. Older title shards still decode. [Mozilla model registry and licence](https://github.com/mozilla/translations) · [Bergamot](https://github.com/browsermt/bergamot-translator)

A fresh reviewed publisher policy for the article's exact hostname is required both before model input and when joining an output to a row. Store the reviewed robots bytes and digest privately. RSL and TDM reservations are withheld pending interpretation. Inputs without a matching outlet or known source language stay original. Model output is treated as untrusted display text and passes the shared sanitizer and a conservative surface filter. A rejected or missing gloss leaves the original title intact.

Language-wide approval uses the phase's adequacy study, tied to the model revision. A private frozen walkthrough can also admit exact individually reviewed outputs, tied to a hash of the language, revision, source and translation. An assessment below the floor withholds that language. Source text, model output, policies and walkthrough evidence stay local. The unchanged basemap and point shards can serve either replay. The regular publisher can join the same precomputed results from an optional local catalogue. A catalogue can be prepared directly from a loaded interval. The publisher refreshes it before a pass and drops stale or missing outlet permissions.

## Alternatives and prior

Direct Marian and CTranslate2 remain candidates for the free-node comparison. They bring architecture-specific installation or conversion work. Bergamot already reads these released files on ARM and x86 through WebAssembly. We expected it to be sufficient to review real output on a laptop. Verify sustained throughput and peak resident memory on the intended node before selecting a production runtime. A browser translator depends on the viewer's browser and model downloads. Hosted translation would transmit titles and incur service costs.

## Evidence and consequences

The replay tests exercise old and enriched Arrow, mixed permitted and reserved copies, unknown hosts, exact-output approval, stale policies and content-addressed publication. The source pointer is retained. A second run yields the same output pointer. Synthetic inputs exercised all the pinned English-target models on the local CPU. Private frozen-day samples exposed differences in name preservation, word order, quoted claims and script-specific length. The private reader serves individually reviewed results for the exact model, original and translation. A repeatable preparation job filters current publisher policy before reusing drafts, removes revoked results and leaves the normal publisher free of model work. [Trial protocol](../../lab/p2-mt/prereg.md) · [Reproduction instructions](../../apps/jobs/translation/README.md)

Human spot-check and free-node throughput are outstanding for general language coverage. Rotating a model revision invalidates its assessment and exact-output approvals. Serving the previous head restores the original-only replay. There is no new paid service.
