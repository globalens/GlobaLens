import {expect,test,vi} from "vitest";
import {bucket, searchWorld} from "./world-search";
const root = "https://example.test/reader-search/v1/" + "0".repeat(32) + "/";
const row = {title:"Synthetic market opens",language:0,latitude:50,longitude:30,outlet:"weekly.example",url:null,iv:40,key:1};
test("intersects literal terms and only reads the matching row chunk", async () => {
  const pages:Record<string,unknown> = {["terms-"+bucket("market")+".json"]:{market:[0,100]},
    ["terms-"+bucket("opens")+".json"]:{opens:[0]}, "rows-0.json":[row]};
  const fetcher = vi.fn<typeof fetch>(async url => new Response(JSON.stringify(pages[String(url).slice(root.length)])));
  expect(await searchWorld(root,"Márket opens",new AbortController().signal,fetcher)).toEqual([row]);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
test("search rejects an invalid location or outbound scheme", async () => {
  const fetcher:typeof fetch = async url => new Response(JSON.stringify(String(url).includes("terms-") ?
    {market:[0]} : [{...row,url:"javascript:alert(1)"}]));
  await expect(searchWorld(root,"market",new AbortController().signal,fetcher)).rejects.toThrow("Invalid topic result");
});
