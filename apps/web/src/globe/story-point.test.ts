import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { decodePointShard } from "@globalens/lens/point-shard";
import * as tables from "@globalens/lens/title-table";
import { TITLE_STEP_BYTES } from "@globalens/lens";
import { TitleCache } from "../lens/title-cache";
import { pointTitleQuery } from "./point-title";
import { storyId } from "./story-point";

test.each([
  {text:"Synthetic local dispatch", usable:true},
  {text:"%%title%% | Synthetic Guide", usable:false},
  {text:"News | fixture.example", usable:false, leftOut:true},
])("point title lookup verifies its ranges and returns only the selected displayable title ($text)", async ({text, usable, leftOut}) => {
  const root = new URL("../../e2e/fixtures/lens-feed/", import.meta.url);
  const pointer = JSON.parse(readFileSync(new URL("now.json",root),"utf8"));
  const unit = JSON.parse(readFileSync(new URL(pointer.manifest,root),"utf8")).open[0];
  const data = decodePointShard(readFileSync(new URL(unit.points.key,root)),unit.points);
  for (const ref of Object.values(unit.titles.cells) as {bytes:number}[]) ref.bytes = TITLE_STEP_BYTES+200;
  const entry = {ref:unit.points, stamps:[unit.stamp], data, titles:{kind:"unit" as const,index:unit.titles}};
  const point = {entry,row:0}, base = "https://example.invalid/";
  const title = {...storyId(point), lang:data.points.lang[0] as number,t:17, title:text,url:null,outlet:"fixture.example",hash:"sample"};
  const decoder = vi.spyOn(tables,"decodeCityTitles").mockReturnValue([title]);
  const ranges:string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const header = new Headers(init?.headers).get("Range") ?? "";
    ranges.push(header);
    const [start,end] = header.slice(6).split("-").map(Number) as [number,number];
    return new Response(new Uint8Array(end-start+1),{status:206,headers:{"Content-Range":`bytes ${start}-${end}/${TITLE_STEP_BYTES+200}`}});
  };
  try {
    const query = pointTitleQuery(base,point,new TitleCache(base),fetcher);
    const signal = new AbortController().signal;
    expect(await query.next(signal)).toEqual({rows:[],more:true});
    const next = await query.next(signal);
    if (usable) expect(next.rows[0]).toMatchObject(title);
    else expect(next).toEqual({rows:[],more:false});
    // A page name is no headline, but the report behind it can still be opened.
    expect(query.leftOut).toEqual(leftOut ? title : null);
    expect(ranges).toEqual(["bytes=0-249999","bytes=250000-250199"]);
  } finally { decoder.mockRestore(); }
});
