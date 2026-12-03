# ADR-0030 — Verify static hosting with the provider's local runtime

Proposed · 30 November 2026 · Phase 1

## Context and prior

ADR-0006 chooses Cloudflare Workers Static Assets. The Node preview serves a local R2 fixture with range requests for the globe, map and headlines. It also resolves multiple HTML aliases directly. Cloudflare documents canonical redirects for those same URLs. The expected release behavior is an assets-only export with genuine 404 responses, per-page script policies and working deep links. [HTML handling](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/) · [Static Assets configuration](https://developers.cloudflare.com/workers/static-assets/binding/)

## Decision

Use the same tracked assets configuration for the local hosting rehearsal and the future protected release. It names the output directory, compatibility date, HTML handling and error document. A release still needs the owner-approved site identity and configured data origins. Keep the Node preview for R2 and failure fixtures.

Pin Wrangler as a web development dependency. The lockfile selects its native runtime and platform packages. The seven-day cooldown applies. The pinned esbuild and workerd packages can use their prebuilt platform binaries with postinstall scripts disabled. Tools and tests stay outside the browser bundle.

## Alternatives

Reimplementing provider routing in the fixture server would leave two independent copies of that behavior to maintain. Testing exclusively on hosted previews would need an account and version upload for each iteration. The local runtime can check these contracts before either action. It cannot measure CDN caching, public preview identity, billing or cross-origin R2 delivery.

## Evidence and operation

Run `mise run web:hosting`. It builds and checks the export, starts Wrangler on loopback with remote bindings, tunnels, telemetry and the request-geolocation metadata refresh disabled, then runs Chrome on desktop and phone viewports. GitHub runs the same native checks unconditionally in the existing read-only export job on pull requests and merge groups. The HTTP checks compare every public asset with the built bytes, including the custom 404, check cache and security headers, and require canonical redirects to preserve the query. The browser opens an unknown story through the 404 script and verifies that an unrelated missing URL retains its 404. The previous fixture server returned a successful page directly for the non-canonical cost URLs.

On 2 December 2026, the workspace overrides Miniflare's exact `ws` pin to the patched 8.23.0. Wrangler's published CLI separately bundles `ws` 8.21.0 in versions 4.166.0, 4.168.0 and 4.170.0. During the rehearsal its inspector client connected to a loopback peer even with `--inspector-port 0`. The CLI also uses the bundled client for remote log tails. The rehearsal runs only on loopback. The release artifact contains only static files. Check both the Miniflare pin and the CLI bundle when upgrading Wrangler. [Upstream advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) · [Wrangler inspector proxy](https://github.com/cloudflare/workers-sdk/blob/wrangler@4.166.0/packages/wrangler/src/api/startDevWorker/ProxyController.ts)

A future provider change to routing, headers or compatibility date should run this check before the next owner-approved hosted smoke test. This PR requests no account, deployment or billing change. Removing the rehearsal and its development dependency leaves the exported app independent of Wrangler. [Static Assets billing and range limits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
