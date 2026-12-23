import {expect,test} from "vitest";
import {isCollected,reportedAt,worldCopies} from "./use-world";
import type {WorldHit} from "./world-search";

const hit = (outlet: string, iv: number): WorldHit =>
  ({title:"Synthetic council opens library",outlet,url:`https://${outlet}/story`,lang:0,hash:"00",place:{latitude:1,longitude:2},t:iv*15,iv,key:iv});

test("one headline has no copies, and more are counted by outlet from their first time", () => {
  expect(worldCopies([hit("a.example",8)])).toBeUndefined();
  const copies = worldCopies([hit("a.example",8),hit("b.example",12),hit("a.example",4)]);
  expect(copies).toMatchObject({copies:2,outlets:2});
  expect(copies?.byOutlet.map(({outlet,count,firstAt}) => [outlet,count,firstAt])).toEqual([
    ["a.example",2,reportedAt(hit("a.example",4))],["b.example",1,reportedAt(hit("b.example",12))]]);
});

test("a report has its publishing time, or the time GDELT collected it when there is none before that", () => {
  const report = hit("a.example",100);
  expect([1480,1500,1589].map(t => [reportedAt({...report,t}) / 60_000,isCollected({...report,t})])).toEqual([[1480,false],[1500,true],[1500,true]]);
  expect(worldCopies([report,{...hit("b.example",100),t:1480}])?.byOutlet.map(({outlet,collected}) => [outlet,collected])).toEqual([["a.example",true],["b.example",undefined]]);
});
