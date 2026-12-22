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

test("a language written in two scripts keeps its feed tag in either, and still flags a third", () => {
  expect(headlineLanguage("Nova biblioteka otvorena u gradu", "sr")).toBe("sr");
  expect(headlineLanguage("Нова библиотека отворена у граду", "sr")).toBe("sr");
  expect(headlineLanguage("لائبریری کھل گئی ہے", "pa")).toBe("pa");
  expect(headlineLanguage("ਲਾਇਬ੍ਰੇਰੀ ਖੁੱਲ੍ਹ ਗਈ ਹੈ", "pa")).toBe("pa");
  expect(headlineLanguage("Jaña kitaphana ashyldy", "kk")).toBe("kk");
  expect(headlineLanguage("افتتاح مكتبة جديدة في المدينة", "sr")).toBe("und-Arab");
  // Languages with one script still read a Latin title as a conflict.
  expect(headlineLanguage("Nova biblioteka otvorena u gradu", "ru")).toBe("und-Latn");
  expect(headlineLanguageLabel("und-Latn")).toBe("Language not confirmed");
});
