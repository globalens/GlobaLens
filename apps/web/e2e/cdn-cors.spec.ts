// Real browser CORS over a loopback HTTP connection. Only the synthetic Workers page is
// fulfilled locally. Every CDN request, including OPTIONS, goes through the browser's network stack.
import { expect, test as base, type Page } from "@playwright/test";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { gzipSync } from "node:zlib";
import { dataRange } from "../scripts/lib/data-range";
import type { TitleShardRead } from "../../../packages/lens/src/title-shard";
import type { FetchSource, PMTiles } from "pmtiles";
import type { SiteHosts, dataPlaneBase } from "../src/data/base";

const source = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");
const policy = JSON.parse(
  source("../../../infra/live/storage/tests/reader-policy.json"),
) as {
  allowed: { origins: string[]; methods: string[]; headers: string[] };
  expose_headers: string[];
};
const hosts = JSON.parse(
  source("../../../infra/live/storage/tests/site-configured.json"),
) as SiteHosts;
const titleModule = stripTypeScriptTypes(
  source("../../../packages/lens/src/title-shard.ts"),
);
const hostsModule = stripTypeScriptTypes(source("../src/data/base.ts"));
const pmtiles = source("../node_modules/pmtiles/dist/pmtiles.js");
const mapFixture = readFileSync(
  new URL("./fixtures/map.pmtiles", import.meta.url),
);

function allows(origin: string) {
  return policy.allowed.origins.some((pattern) => {
    const star = pattern.indexOf("*");
    return star < 0
      ? origin === pattern
      : origin.startsWith(pattern.slice(0, star)) &&
          origin.endsWith(pattern.slice(star + 1));
  });
}

interface Cdn {
  url: string;
  requests: {
    origin: string;
    method: string;
    range: string;
    requestedHeaders: string;
  }[];
}
const test = base.extend<{ cdn: Cdn }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires destructured fixture arguments.
  cdn: async ({}, use) => {
    const requests: Cdn["requests"] = [];
    const titleBytes = Buffer.from([0, 1, 2, 3, 4, 5]);
    const server = createServer((req, res) => {
      const archive = req.url?.endsWith(".pmtiles");
      const bytes = archive ? mapFixture : titleBytes;
      const origin = req.headers.origin ?? "";
      const method = req.method ?? "";
      const requestedHeaders =
        req.headers["access-control-request-headers"] ?? "";
      requests.push({
        origin,
        method,
        range: req.headers.range ?? "",
        requestedHeaders,
      });
      if (allows(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader(
          "Access-Control-Expose-Headers",
          policy.expose_headers.join(", "),
        );
        if (method === "OPTIONS") {
          res.setHeader(
            "Access-Control-Allow-Methods",
            policy.allowed.methods.join(", "),
          );
          res.setHeader(
            "Access-Control-Allow-Headers",
            policy.allowed.headers.join(", "),
          );
        }
      }
      if (method === "OPTIONS") {
        res.writeHead(204).end();
        return;
      }
      if (!policy.allowed.methods.includes(method)) {
        res.writeHead(405).end();
        return;
      }
      res.setHeader("ETag", '"fixture"');
      const range = req.url?.endsWith("/ignored")
        ? undefined
        : dataRange(req.headers.range, bytes.length);
      // R2 can return 416 for the first 16 KiB lookup on a shorter archive.
      if (
        range === "unsatisfiable" ||
        (archive && req.headers.range === "bytes=0-16383")
      ) {
        res
          .writeHead(416, { "Content-Range": `bytes */${bytes.length}` })
          .end();
        return;
      }
      let body = bytes;
      if (range) {
        res.setHeader("Content-Encoding", "identity");
        body = bytes.subarray(range.start, range.end + 1);
        res.setHeader(
          "Content-Range",
          `bytes ${req.url?.endsWith("/wrong") ? 1 : range.start}-${range.end}/${bytes.length}`,
        );
      }
      if (req.url?.endsWith("/encoded")) {
        body = gzipSync(body);
        res.setHeader("Content-Encoding", "gzip");
      }
      res
        .writeHead(range ? 206 : 200, { "Content-Length": body.length })
        .end(method === "HEAD" ? undefined : body);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Expected an ephemeral loopback port");
    try {
      await use({ url: `http://127.0.0.1:${address.port}`, requests });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
});

async function reader(page: Page, host: string, cdn: Cdn) {
  const origin = `https://${host}`;
  // The public-name page visits a loopback data fixture, so Chromium needs its local network permission.
  await page.context().grantPermissions(["local-network-access"], { origin });
  await page.route(`${origin}/probe`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<link rel=icon href=data:,><title>Reader CORS fixture</title>",
    }),
  );
  await page.goto(`${origin}/probe`);
  await page.unroute(`${origin}/probe`);
  await page.addScriptTag({ content: pmtiles });
  return page.evaluateHandle(
    async ({ titleModule, hostsModule, hosts, cdn }) => {
      const module = (code: string) =>
        import(
          URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
        );
      const titles: { TitleShardRead: typeof TitleShardRead } =
        await module(titleModule);
      const site: { dataPlaneBase: typeof dataPlaneBase } =
        await module(hostsModule);
      const maps = (
        window as unknown as {
          pmtiles: { FetchSource: typeof FetchSource; PMTiles: typeof PMTiles };
        }
      ).pmtiles;
      return {
        TitleShardRead: titles.TitleShardRead,
        FetchSource: maps.FetchSource,
        PMTiles: maps.PMTiles,
        selected: site.dataPlaneBase(new URL(location.href), {
          production: { ...hosts.production, dataPlane: cdn + "/" },
          preview: { ...hosts.preview, dataPlane: cdn + "/preview/" },
        }),
      };
    },
    { titleModule, hostsModule, hosts, cdn: cdn.url },
  );
}

for (const [host, prefix] of [
  ["reader.fixture.workers.dev", "/"],
  ["pr-42-reader.fixture.workers.dev", "/preview/"],
] as const) {
  test(`configured ${host} can read and resume published byte ranges`, async ({
    page,
    cdn,
  }) => {
    const client = await reader(page, host, cdn);
    const result = await client.evaluate(
      async ({ TitleShardRead, FetchSource, selected }) => {
        if (!selected) throw Error("No selected data origin");
        const url = selected + "object";
        const title = new TitleShardRead(url, 6);
        const partial = await title.read(3);
        const firstOffset = title.received;
        const complete = await title.read(3);
        const source = new FetchSource(url);
        const tile = await source.getBytes(1, 2);
        const head = await fetch(url, { method: "HEAD" });
        // A suffix range is valid but not CORS-safelisted, exercising the browser's OPTIONS path.
        const suffix = await fetch(url, { headers: { Range: "bytes=-2" } });
        return {
          selected,
          partial,
          firstOffset,
          complete: complete && [...complete],
          tile: [...new Uint8Array(tile.data)],
          etag: tile.etag,
          head: [head.status, head.headers.get("ETag")],
          range: [
            suffix.status,
            suffix.headers.get("Content-Range"),
            suffix.headers.get("Content-Encoding"),
          ],
        };
      },
    );
    expect(result).toEqual({
      selected: cdn.url + prefix,
      partial: null,
      firstOffset: 3,
      complete: [0, 1, 2, 3, 4, 5],
      tile: [1, 2],
      etag: '"fixture"',
      head: [200, '"fixture"'],
      range: [206, "bytes 4-5/6", "identity"],
    });
    expect(cdn.requests.filter((r) => r.method === "OPTIONS")).toMatchObject([
      { origin: `https://${host}`, requestedHeaders: "range" },
    ]);
    expect(
      cdn.requests.filter((r) => r.method === "GET").map((r) => r.range),
    ).toEqual(["bytes=0-2", "bytes=3-5", "bytes=1-2", "bytes=-2"]);
    await expect(
      page.evaluate(
        (url) => fetch(url, { headers: { "X-Extra": "1" } }),
        cdn.url,
      ),
    ).rejects.toThrow(/fetch/i);
    expect(cdn.requests.at(-1)).toMatchObject({
      method: "OPTIONS",
      requestedHeaders: "x-extra",
    });
    const readsBeforeMap = cdn.requests.length;
    const map = await client.evaluate(async ({ PMTiles, selected }) => {
      const archive = new PMTiles(selected + "basemap.pmtiles");
      const header = await archive.getHeader();
      const tile = await archive.getZxy(0, 0, 0);
      return {
        version: header.specVersion,
        etag: header.etag,
        tileBytes: tile?.data.byteLength,
      };
    });
    expect(map).toMatchObject({ version: 3, etag: '"fixture"' });
    expect(map.tileBytes).toBeGreaterThan(0);
    expect(
      cdn.requests
        .slice(readsBeforeMap, readsBeforeMap + 2)
        .map((r) => r.range),
    ).toEqual(["bytes=0-16383", `bytes=0-${mapFixture.length - 1}`]);
  });
}

test("an unrelated Workers origin has no selected data plane and cannot read a response", async ({
  page,
  cdn,
}) => {
  const client = await reader(page, "other.fixture.workers.dev", cdn);
  expect(await client.evaluate(({ selected }) => selected)).toBeNull();
  await expect(
    page.evaluate((url) => fetch(url).then((r) => r.text()), cdn.url),
  ).rejects.toThrow(/fetch/i);
});

test("the cross-origin readers reject a malformed partial response or a changed archive", async ({
  page,
  cdn,
}) => {
  const client = await reader(page, "reader.fixture.workers.dev", cdn);
  for (const mode of ["ignored", "wrong", "encoded"]) {
    await expect(
      client.evaluate(async ({ TitleShardRead, selected }, mode) => {
        const title = new TitleShardRead(selected + mode, 6);
        try {
          await title.read(3);
        } catch (e) {
          if (title.received !== 0)
            throw Error("Invalid range advanced offset", { cause: e });
          throw e;
        }
      }, mode),
      mode,
    ).rejects.toThrow(
      mode === "encoded"
        ? /Failed to fetch|does not match the requested bytes/
        : /does not match the requested bytes/,
    );
  }
  await expect(
    client.evaluate(({ FetchSource, selected }) =>
      new FetchSource(selected + "object").getBytes(1, 2, undefined, '"old"'),
    ),
  ).rejects.toThrow(/ETag/);
  await expect(
    client.evaluate(({ FetchSource, selected }) =>
      new FetchSource(selected + "ignored").getBytes(1, 2),
    ),
  ).rejects.toThrow(/Byte Serving/);
});
