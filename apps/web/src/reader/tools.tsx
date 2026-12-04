"use client";
import {readerStrings as copy} from "@globalens/ui";
import {lazy, Suspense, useCallback, useEffect, useRef, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {withCamera} from "../globe/view-state";
import {passKey} from "./share";
import {Timeline,useDayPlayback} from "./timeline";
import styles from "./tools.module.css";

const Search = lazy(() => import("./search").then(m => ({default:m.Search})));
type Tool = "search" | "timeline" | "share";
const names = {search:copy.searchTitle,timeline:copy.time,share:copy.shareView} as const;

export function ReaderTools() {
  const {settled,view,shared,pickedStory,coverage,detent,setDetent} = useGlobeStage();
  const playback = useDayPlayback(coverage);
  const {setPlaying} = playback;
  const [tool,setTool] = useState<Tool | null>(null);
  const [ready,setReady] = useState(false);
  const pending = useRef<Tool | null>(null);
  const [url,setUrl] = useState("");
  const [copied,setCopied] = useState(false);
  const popup = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = useCallback(() => popup.current?.close(),[]);
  function open(next:Tool, trigger:HTMLElement) {
    if (playback.playing) {
      playback.setPlaying(false);
      if (next === "timeline" && tool !== "timeline") return;
    }
    if (tool === next) { close(); return; }
    if (next === "share") {
      const link = new URL(location.href);
      if (settled) withCamera(link,settled);
      else if (!link.searchParams.has("ll")) link.searchParams.set("ll", [shared?.[1] ?? view.lat,shared?.[0] ?? view.lon].join(","));
      const edition = coverage.shownNow?.search?.split("/")[2];
      if (edition) {
        link.searchParams.set("edition",edition);
        link.searchParams.delete("pass");
      } else {
        const pass = coverage.shownNow && passKey(coverage.shownNow.manifest);
        if (pass) link.searchParams.set("pass",pass);
      }
      if (pickedStory) link.searchParams.set("story",pickedStory.iv + "." + pickedStory.key);
      else link.searchParams.delete("story");
      if (detent !== "peek") link.searchParams.set("drawer",detent);
      else link.searchParams.delete("drawer");
      setUrl(link.href); setCopied(false);
    }
    if (next === "timeline" && detent !== "peek" && matchMedia("(max-width:767px) and (orientation:portrait)").matches) setDetent("peek");
    opener.current = trigger;
    if (popup.current?.open) {
      pending.current = next;
      popup.current.close();
    } else setTool(next);
  }
  useEffect(() => {
    if (!tool || popup.current?.open) return;
    if (tool === "timeline") popup.current?.show();
    else {
      popup.current?.showModal();
      if (tool === "search") popup.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    }
  },[tool]);
  useEffect(() => {
    setReady(true);
    const key = (event:KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.isComposing) {
        event.preventDefault();
        if (!popup.current?.open) {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setPlaying(false);
          setTool("search");
        }
      }
    };
    window.addEventListener("keydown",key);
    return () => window.removeEventListener("keydown",key);
  },[setPlaying]);
  return <nav className={styles.tools} aria-label={copy.tools}>
    {(["search","timeline","share"] as const).map(name => <button type="button" key={name}
      id={name === "search" ? "reader-search" : undefined} disabled={!ready} aria-haspopup={name === "timeline" && playback.playing && !tool ? undefined : "dialog"}
      aria-label={name === "timeline" && playback.playing && !tool ? copy.pause : undefined}
      onClick={event => open(name,event.currentTarget)}>{name === "timeline" && playback.playing && !tool ? copy.pauseShort : copy[name]}</button>)}
    <dialog data-tool={tool} onKeyDown={event => {if (event.key === "Escape") close();}} ref={popup} className={styles.dialog} aria-labelledby="reader-tool-title"
      onClick={event => {if (event.target === popup.current) {
        const box = popup.current.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}}
      onClose={() => {
        const next = pending.current;
        pending.current = null;
        setTool(next);
        if (!next) opener.current?.focus({preventScroll:true});
      }}>
      {tool && <>
        <header><h2 id="reader-tool-title">{names[tool]}</h2><button type="button" onClick={close} aria-label={copy.close}>×</button></header>
        {tool === "search" && <Suspense fallback={null}><Search done={close}/></Suspense>}
        {tool === "timeline" && <Timeline playback={playback} onPlay={() => {if (matchMedia("(max-width:767px), (max-height:500px)").matches) close();}}/>}
        {tool === "share" && <><p>{copy.shareHelp}</p><input className={styles.search} aria-label={copy.link} readOnly ref={input} value={url} onFocus={event => event.target.select()}/>
          <button type="button" onClick={async () => {
            try {await navigator.clipboard.writeText(url); setCopied(true);}
            catch {input.current?.focus(); input.current?.select();}
          }}>{copy.copy}</button><span role="status">{copied && copy.shareCopied}</span></>}
      </>}
    </dialog>
  </nav>;
}
