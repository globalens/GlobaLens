import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";

import { serve } from "../scripts/serve.ts";

test("the local data plane serves exact Arrow and PMTiles ranges", async ({ request }, info) => {
  const data = info.outputPath("data");
  await mkdir(data, { recursive: true });
  const bytes = Buffer.from([0, 9, 8, 7, 6]);
  for (const name of ["titles.arrow", "map.pmtiles"]) await writeFile(join(data, name), bytes);

  const server = serve({ root: info.outputDir, port: 0, data });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing test server port");
    for (const name of ["titles.arrow", "map.pmtiles"]) {
      const url = `http://127.0.0.1:${address.port}/data/${name}`;
      const slice = await request.get(url, { headers: { Range: "bytes=1-3" } });
      expect(slice.status()).toBe(206);
      expect(slice.headers()["content-range"]).toBe("bytes 1-3/5");
      expect(slice.headers()["content-length"]).toBe("3");
      expect(await slice.body()).toEqual(bytes.subarray(1, 4));

      const head = await request.head(url, { headers: { Range: "bytes=1-3" } });
      expect(head.status()).toBe(200);
      expect(head.headers()["accept-ranges"]).toBe("bytes");
      expect(head.headers()["content-length"]).toBe("5");
      expect(await head.body()).toHaveLength(0);
      const full = await request.get(url, { headers: { Range: "bytes=1-3", "If-Range": '"other"' } });
      expect(full.status()).toBe(200);
      expect(await full.body()).toEqual(bytes);
      const missing = await request.get(url, { headers: { Range: "bytes=5-" } });
      expect(missing.status()).toBe(416);
      expect(missing.headers()["content-range"]).toBe("bytes */5");
      expect(await missing.body()).toHaveLength(0);
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
