import {readFileSync} from "node:fs";
import {expect,test} from "vitest";
import {searchWords,topicMatcher} from "./topic";

const {cases} = JSON.parse(readFileSync(new URL("../../../../tests/fixtures/search-words.json", import.meta.url), "utf8")) as
  {cases: {topic:string; asks:string[]; title:string; found:boolean}[]};

test.each(cases)("$topic in “$title”: $found", ({topic,asks,title,found}) => {
  expect(searchWords(topic)).toEqual(asks);
  expect(topicMatcher(topic)(title)).toBe(found);
});

test("words may stand in any order, and in the English line", () => {
  expect(topicMatcher("forecast Français")("Point météo français", "Friday forecast")).toBe(true);
  expect(topicMatcher("friday rain")("Rain on Friday")).toBe(true);
  expect(topicMatcher("friday snow")("Rain on Friday")).toBe(false);
});

test("no topic takes every headline", () => {
  expect(topicMatcher("  ")("Rain on Friday")).toBe(true);
});

test("the parts of a word do not reach from the title into the English line", () => {
  expect(topicMatcher("x-ray")("Doctor X", "Ray of hope")).toBe(false);
  expect(topicMatcher("doctor hope")("Doctor X", "Ray of hope")).toBe(true);
});
