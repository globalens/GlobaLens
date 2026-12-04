import {expect,test} from "vitest";
import {topicMatcher} from "./topic";

test("words match across punctuation and case but not inside longer names", () => {
  const match = topicMatcher("weather");
  expect(match("Mayweather opens a boxing gym")).toBe(false);
  expect(match("Weekend weatherproofing workshop")).toBe(false);
  expect(match("Wet-weather warning")).toBe(true);
  expect(match("WEATHER: Friday outlook")).toBe(true);
  expect(topicMatcher("mayweather")("Mayweather opens a boxing gym")).toBe(true);
});

test("Unicode words, original headlines without spaces and English glosses stay searchable", () => {
  expect(topicMatcher("погода")("Погода: прогноз на п’ятницю")).toBe(true);
  expect(topicMatcher("سلام")("السلام")).toBe(false);
  expect(topicMatcher("سلام")("سلام، باران")).toBe(true);
  expect(topicMatcher("地震")("東京地震速報")).toBe(true);
  expect(topicMatcher("ฝน")("กรุงเทพฝนตก")).toBe(true);
  expect(topicMatcher("forecast Français")("Point météo français", "Friday forecast")).toBe(true);
  expect(topicMatcher("C++")("Introduction to C++17")).toBe(true);
});
