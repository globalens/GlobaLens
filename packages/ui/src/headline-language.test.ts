import {expect, test} from "vitest";
import {directionOf} from "./lang";
import {headlineLanguage, headlineLanguageLabel} from "./headline-language";

test("a conflicting feed tag identifies the script without guessing a language", () => {
  const tag = headlineLanguage("افتتاح مكتبة جديدة في المدينة", "en");
  expect(tag).toBe("und-Arab");
  expect(headlineLanguageLabel(tag)).toBe("Arabic script");
  expect(directionOf(tag)).toBe("rtl");
  expect(headlineLanguage("Новый городской читальный зал", "en")).toBe("und-Cyrl");
});

test("compatible scripts, short names, transliteration and mixed titles retain their evidence", () => {
  expect(headlineLanguage("افتتاح مكتبة جديدة في المدينة", "ar")).toBe("ar");
  expect(headlineLanguage("کتابخانه جدید برای کودکان", "fa")).toBe("fa");
  expect(headlineLanguage("市立図書館が開館", "ja")).toBe("ja");
  expect(headlineLanguage("漢字", "ja")).toBe("ja");
  expect(headlineLanguage("A new show opens in 東京", "en")).toBe("en");
  expect(headlineLanguage("2026", "ar")).toBe("ar");
});
