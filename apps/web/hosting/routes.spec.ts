import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { walk } from "../scripts/lib/files";

const exported = fileURLToPath(new URL("../out/", import.meta.url));
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

test("the reviewed hosting configuration serves only the export", () => {
  const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8"));
  expect(Object.keys(config).sort()).toEqual(["$schema", "assets", "compatibility_date", "name"]);
  expect(config.assets).toEqual({
    directory: "./out",
    html_handling: "auto-trailing-slash",
    not_found_handling: "404-page",
  });
});

test("the native asset server returns the checked export and headers", async ({ request }) => {
  const files = walk(exported);
  expect(files).toEqual(expect.arrayContaining([
    "index.html", "cost.html", "stats.html", "attributions.html", "privacy.html", "404.html", "_headers",
  ]));
  const publicFiles = files.filter(file => file !== "_headers" && file !== "404.html");
  const routes = publicFiles.map(file => {
    const path = file === "index.html" ? "/" : "/" + file.replace(/\/index\.html$/, "/").replace(/\.html$/, "");
    return { path, file, status: 200 };
  });
  for (const path of ["/unmapped-route", "/story/synthetic-story/", "/_headers"]) {
    routes.push({ path, file: "404.html", status: 404 });
  }
  for (const route of routes) {
    const response = await request.get(route.path, {maxRedirects: 0});
    expect(response.status(), route.path).toBe(route.status);
    expect(digest(await response.body()), route.path).toBe(digest(readFileSync(join(exported, route.file))));
    expect(response.headers(), route.path).toMatchObject({
      "strict-transport-security": "max-age=63072000; includeSubDomains",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "content-security-policy": "frame-ancestors 'none'",
      "content-security-policy-report-only": "require-trusted-types-for 'script'; trusted-types globalens-worker-url",
    });
    const cache = response.headers()["cache-control"]?.split(",").map(value => value.trim());
    if (route.path.startsWith("/_next/static/")) {
      expect(cache, route.path).toEqual(expect.arrayContaining(["public", "max-age=31536000", "immutable"]));
    } else if (route.path.startsWith("/globe/")) {
      expect(cache, route.path).toContain("max-age=86400");
    } else if (route.file.endsWith(".html") || route.file.endsWith(".txt")) {
      expect(cache, route.path).toEqual(expect.arrayContaining(["max-age=0", "must-revalidate"]));
      expect(cache, route.path).not.toContain("immutable");
    }
    await response.dispose();
  }
  for (const alias of ["/cost/", "/cost.html"]) {
    const response = await request.get(alias + "?view=review", {maxRedirects: 0});
    expect(response.status(), alias).toBe(307);
    expect(response.headers()["location"]).toBe("/cost?view=review");
  }
});
