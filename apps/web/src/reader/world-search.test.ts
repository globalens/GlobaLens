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
test.each([{url:"javascript:alert(1)"},{iv:Number.MAX_SAFE_INTEGER}])("search rejects unusable story metadata %j", async invalid => {
  const fetcher:typeof fetch = async url => new Response(JSON.stringify(String(url).includes("terms-") ?
    {market:[0]} : [{...row,...invalid}]));
  await expect(searchWorld(root,"market",new AbortController().signal,fetcher)).rejects.toThrow("Invalid topic result");
});

test("search ignores archived title templates but keeps articles discussing template variables", async () => {
  const article = {...row,title:"Market editors investigate the %%title%% publishing bug",key:2};
  const fetcher:typeof fetch = async url => new Response(JSON.stringify(String(url).includes("terms-") ?
    {market:[0,1]} : [{...row,title:"%%title%% | Synthetic Market"}, article]));
  expect(await searchWorld(root,"market",new AbortController().signal,fetcher)).toEqual([article]);
});

test("intersects the entire query before limiting results and accepts a marked English line", async () => {
  const words = "one two three four five six seven eight ninth".split(" ");
  const posts:Record<string,Record<string,number[]>> = {};
  for (const word of words) {
    const name = "terms-"+bucket(word)+".json";
    (posts[name] ??= {})[word] = word === "ninth" ? [12] : Array.from({length:13},(_,i)=>i);
  }
  const gloss = {text:"A synthetic English title",model:"fixture",rough:false};
  const fetcher:typeof fetch = async url => {
    const name = String(url).slice(root.length);
    return new Response(JSON.stringify(name.startsWith("rows") ? Array.from({length:13},()=>({...row,gloss})) : posts[name]));
  };
  expect(await searchWorld(root,words.join(" "),new AbortController().signal,fetcher)).toEqual([{...row,gloss}]);
});
