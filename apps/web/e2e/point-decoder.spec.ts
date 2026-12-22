// A phone decodes its point files in a worker, which starts while the first file is still loading.
// Unit tests cover the decoder. This one covers that the page hands the decoder's fetch on.
import {expect,test} from "@playwright/test";

test("a phone opens the decoding worker before its first point file arrives", async ({page,isMobile}) => {
  test.skip(!isMobile,"only the phone layout decodes in a worker");
  let arrive = () => {};
  const arrived = new Promise<void>(resolve => { arrive = resolve; });
  await page.route("**/shards/*.arrow",async route => { await arrived; await route.continue(); });
  // The map's worker lies under /globe/. The list's workers only open for far more rows than this fixture has.
  const worker = page.waitForEvent("worker",opened => !new URL(opened.url()).pathname.startsWith("/globe/"));
  try {
    await page.goto("/?ll=20,30");
    await worker;
  } finally { arrive(); }
  await expect(page.getByRole("link",{name:"Synthetic city dispatch"})).toBeVisible();
});
