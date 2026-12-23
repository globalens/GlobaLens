import {expect,test} from "vitest";
import {collectedAt,worldCopies} from "./use-world";
import type {WorldHit} from "./world-search";

const hit = (outlet: string, iv: number): WorldHit =>
  ({title:"Synthetic council opens library",outlet,url:`https://${outlet}/story`,language:0,latitude:1,longitude:2,iv,key:iv});

test("one headline has no copies, and more are counted by outlet from their first time", () => {
  expect(worldCopies([hit("a.example",8)])).toBeUndefined();
  const copies = worldCopies([hit("a.example",8),hit("b.example",12),hit("a.example",4)]);
  expect(copies).toMatchObject({copies:2,outlets:2});
  expect(copies?.byOutlet.map(({outlet,count,firstAt}) => [outlet,count,firstAt])).toEqual([
    ["a.example",2,collectedAt(hit("a.example",4))],["b.example",1,collectedAt(hit("b.example",12))]]);
});
