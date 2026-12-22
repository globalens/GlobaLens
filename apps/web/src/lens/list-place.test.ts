import {expect, test} from "vitest";
import {LIST_PLACE, without} from "../reader/world-history";
import {firstInView, savedPlace} from "./list-place";

const place = {story:"2000000.17", top:-12, rows:50, view:"/", drawer:"half"};
const state = {__NA:true, [LIST_PLACE]:place};

test("a place is used only for the list it was saved in", () => {
  expect(savedPlace(state,"/")).toEqual(place);
  expect(savedPlace(state,"/oil")).toBeNull();
  expect(savedPlace(null,"/")).toBeNull();
});

test("a damaged place is ignored", () => {
  for (const wrong of [{story:"<b>1.2"},{top:"3"},{top:NaN},{rows:undefined},{drawer:"wide"}]) {
    expect(savedPlace({[LIST_PLACE]:{...place,...wrong}},"/"),JSON.stringify(wrong)).toBeNull();
  }
});

test("a new entry keeps everything but the place", () => {
  expect(without(state,LIST_PLACE)).toEqual({__NA:true});
  const other = {__NA:true};
  expect(without(other,LIST_PLACE)).toBe(other);
});

test("the first headline in view is the one that reaches below the top edge", () => {
  const rows = [{top:-200,bottom:-100},{top:-100,bottom:40},{top:40,bottom:160}];
  expect(firstInView(rows,0)).toBe(1);
  expect(firstInView(rows,40)).toBe(2);
  expect(firstInView(rows,900)).toBe(2);
});
