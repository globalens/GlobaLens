"use client";

import { useEffect, useRef, useState } from "react";
import { directionOf } from "../lang";
import { translationStrings as copy } from "../translation-strings";
import styles from "./translation.module.css";

interface DeviceTranslator {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface Options { sourceLanguage: string; targetLanguage: string }
interface TranslatorFactory {
  availability(options: Options): Promise<"available" | "unavailable" | "downloading" | "downloadable">;
  create(options: Options & { signal: AbortSignal }): Promise<DeviceTranslator>;
}

function nativeTranslator(lang: string) {
  if (!lang || /^und(?:-|$)/i.test(lang)) return undefined;
  return (window as Window & { Translator?: TranslatorFactory }).Translator;
}

function TranslationDialog({ title, lang, close }: { title: string; lang: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const original = useRef<HTMLParagraphElement>(null);
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<"checking" | "ready" | "pack" | "busy" | "manual">("checking");
  const [english, setEnglish] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const controller = new AbortController();
    request.current = controller;
    const api = nativeTranslator(lang);
    async function check() {
      try {
        const pair = await api?.availability({ sourceLanguage: lang, targetLanguage: "en" });
        if (!controller.signal.aborted) setState(pair === "available" ? "ready" : pair === "downloadable" || pair === "downloading" ? "pack" : "manual");
      } catch {
        if (!controller.signal.aborted) setState("manual");
      }
    }
    void check();
    return () => { controller.abort(); element?.close(); };
  }, [lang]);

  async function translate() {
    const signal = request.current?.signal, api = nativeTranslator(lang);
    if (!signal || !api) { setState("manual"); return; }
    setState("busy");
    let translator: DeviceTranslator | undefined;
    try {
      translator = await api.create({ sourceLanguage: lang, targetLanguage: "en", signal });
      signal.throwIfAborted();
      const text = (await translator.translate(title, { signal })).trim();
      signal.throwIfAborted();
      if (text) setEnglish(text);
      else setState("manual");
    } catch {
      if (!signal.aborted) setState("manual");
    } finally {
      translator?.destroy();
    }
  }

  function select() {
    const selection = window.getSelection();
    if (original.current && selection) {
      selection.selectAllChildren(original.current);
      setNotice(copy.selected);
    }
  }
  async function copyTitle() {
    try {
      await navigator.clipboard.writeText(title);
      setNotice(copy.copied);
    } catch { select(); }
  }
  function dismiss() {
    dialog.current?.close();
    close();
  }
  const dir = directionOf(lang);
  return <dialog ref={dialog} className={styles.dialog} aria-label={copy.heading}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onKeyDown={event => event.stopPropagation()}>
    <div className={styles.heading}><strong>{copy.heading}</strong>
      <button type="button" onClick={dismiss}>{copy.close}</button></div>
    <p ref={original} className={styles.original} lang={lang} dir={dir}>{dir === "auto" ? <bdi>{title}</bdi> : title}</p>
    {english ? <div role="status"><p lang="en" dir="ltr">{english}</p><small>{copy.device}</small></div>
      : state === "manual" ? <p>{copy.manual}</p> : <>
        <p>{state === "pack" ? copy.pack : state === "busy" ? copy.working : copy.local}</p>
        <button type="button" disabled={state === "checking" || state === "busy"} onClick={() => void translate()}>{copy.toEnglish}</button>
      </>}
    <div className={styles.actions}>
      <button type="button" onClick={() => void copyTitle()}>{copy.copy}</button>
      <button type="button" onClick={select}>{copy.select}</button>
    </div>
    <small role="status">{notice}</small>
  </dialog>;
}

/** Translation starts only from an explicit gesture, using the browser's own on-device API. */
export function HeadlineTranslation({ title, lang }: { title: string; lang: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (/^en(?:-|$)/i.test(lang)) return null;
  return <span className={styles.control}>
    <button type="button" ref={trigger} className={styles.trigger} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>{copy.translate}</button>
    {open && <TranslationDialog key={lang + title} title={title} lang={lang} close={() => {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }}/>}
  </span>;
}
