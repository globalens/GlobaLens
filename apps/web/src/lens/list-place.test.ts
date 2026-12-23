import {expect, test} from "vitest";
import {LIST_PLACE, without} from "../reader/world-history";
import {areaOf, firstInView, savedPlace} from "./list-place";

const place = {story:"2000000.17", top:-12, pages:1, view:"/", area:"20,30/900", drawer:"half"};
const here = areaOf("?ll=20,30&z=3&r=900");
const state = {__NA:true, [LIST_PLACE]:place};

test("a place is used only for the list it was saved in", () => {
  expect(savedPlace(state,"/",here)).toEqual(place);
  expect(savedPlace(state,"/oil",here)).toBeNull();
  expect(savedPlace(null,"/",here)).toBeNull();
});

test("a place is forgotten when the area changes, but not when only the layout does", () => {
  for (const moved of ["?ll=21,30&r=900", "?ll=20,30&r=450", "?r=900", ""]) expect(savedPlace(state,"/",areaOf(moved)), moved).toBeNull();
  // A drawer or a window changes the zoom, can add the radius, and is exact to a few metres.
  for (const same of ["?ll=20,30&z=3&r=900", "?ll=20,30&z=4.2&r=900.004", "?lang=uk&ll=20,30"]) expect(savedPlace(state,"/",areaOf(same)), same).toEqual(place);
});

test("a damaged place is ignored", () => {
  for (const wrong of [{story:"<b>1.2"},{top:"3"},{top:NaN},{pages:undefined},{drawer:"wide"},{area:undefined}]) {
    expect(savedPlace({[LIST_PLACE]:{...place,...wrong}},"/",here),JSON.stringify(wrong)).toBeNull();
  }
});

test("the top of a longer list is a place too, without a headline", () => {
  const top = {...place, story:"", top:0, pages:3};
  expect(savedPlace({[LIST_PLACE]:top},"/",here)).toEqual(top);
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
