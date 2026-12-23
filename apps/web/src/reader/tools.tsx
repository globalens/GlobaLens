"use client";
import {readerStrings as copy} from "@globalens/ui";
import {lazy, Suspense, useCallback, useEffect, useRef, useState} from "react";
import {useGlobeStage} from "../globe/provider";
import {withCamera} from "../globe/view-state";
import {passKey, withReaderState} from "./share";
import {dismissWorldSearch,worldSearchReturn,type WorldSearchReturn} from "./world-history";
import {Timeline,useDayPlayback} from "./timeline";
import {OPEN_SEARCH} from "./use-topic";
import {SAVED_DAY} from "../data/hosts";
import styles from "./tools.module.css";

const Search = lazy(() => import("./search").then(m => ({default:m.Search})));
type Tool = "search" | "timeline" | "share";
const names = {search:copy.searchTitle,timeline:copy.time,share:copy.shareView} as const;

export function ReaderTools() {
  const {settled,view,shared,pickedStory,coverage,detent,suspendNewspaper} = useGlobeStage();
  const {selection} = coverage;
  const playback = useDayPlayback(coverage);
  const {setPlaying} = playback;
  const [tool,setTool] = useState<Tool | null>(null);
  const [resume,setResume] = useState<WorldSearchReturn | null>(null);
  const [ready,setReady] = useState(false);
  const pending = useRef<Tool | null>(null);
  const [url,setUrl] = useState("");
  const [copied,setCopied] = useState(false);
  const popup = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const timelineReturn = useRef<{selection:typeof selection; restore:NonNullable<ReturnType<typeof suspendNewspaper>>} | null>(null);
  const restoreTimelineDrawer = useCallback(() => {
    const saved = timelineReturn.current;
    timelineReturn.current = null;
    if (saved?.selection === selection) return saved.restore();
  },[selection]);
  useEffect(() => {
    if (timelineReturn.current?.selection !== selection) timelineReturn.current = null;
  },[selection]);
  const close = useCallback(() => {
    dismissWorldSearch();
    if (!popup.current?.open) return;
    restoreTimelineDrawer();
    popup.current.close();
    setTool(null);
    // Native close is queued. Restore now so a later click or keyboard focus wins.
    opener.current?.focus({preventScroll:true});
  },[restoreTimelineDrawer]);
  function open(next:Tool, trigger:HTMLElement) {
    setResume(null);
    if (playback.playing) {
      playback.setPlaying(false);
      if (next === "timeline" && tool !== "timeline") return;
    }
    if (tool === next) { close(); return; }
    const shareDrawer = tool === "timeline" ? (restoreTimelineDrawer() ?? detent) : detent;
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
      withReaderState(link, shareDrawer, pickedStory);
      setUrl(link.href); setCopied(false);
    }
    if (next === "timeline" && detent !== "peek" && matchMedia("(max-width:767px) and (orientation:portrait)").matches) {
      const restore = suspendNewspaper();
      if (restore) timelineReturn.current = {selection,restore};
    }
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
    const show = () => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPlaying(false); setResume(null); setTool("search");
    };
    window.addEventListener(OPEN_SEARCH,show);
    return () => window.removeEventListener(OPEN_SEARCH,show);
  },[setPlaying]);
  useEffect(() => {
    setReady(true);
    const key = (event:KeyboardEvent) => {
      const dialog = popup.current;
      if (event.key === "Escape" && !event.defaultPrevented && dialog?.open && dialog.dataset.tool === "timeline") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.isComposing) {
        event.preventDefault();
        if (!popup.current?.open) {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setPlaying(false);
          setResume(null);
          setTool("search");
        }
      }
    };
    window.addEventListener("keydown",key);
    return () => window.removeEventListener("keydown",key);
  },[setPlaying,close]);
  // A history traversal can change the selection synchronously in another listener.
  // Keep this subscription in place while the timeline's close handler changes.
  useEffect(() => {
    const restore = (event:PopStateEvent) => {
      timelineReturn.current = null;
      const found = worldSearchReturn(event.state);
      // A result that was opened from the headline list is found again there, not in the search box.
      const saved = found?.inList ? null : found;
      setResume(saved);
      if (saved) {
        setPlaying(false);
        opener.current = document.getElementById("reader-search");
        if (popup.current?.open && popup.current.dataset.tool !== "search") {
          pending.current = "search";
          popup.current.close();
        } else setTool("search");
      } else if (popup.current?.open) {
        popup.current.close();
        setTool(null);
      }
    };
    window.addEventListener("popstate",restore);
    return () => window.removeEventListener("popstate",restore);
  },[setPlaying]);
  return <nav className={styles.tools} aria-label={copy.tools}>
    {(["search","timeline","share"] as const).map(name => <button type="button" key={name}
      id={name === "search" ? "reader-search" : undefined} disabled={!ready} aria-haspopup={name === "timeline" && playback.playing && !tool ? undefined : "dialog"}
      aria-label={name === "timeline" && playback.playing && !tool ? copy.pause : undefined}
      onClick={event => open(name,event.currentTarget)}>{name === "timeline" && playback.playing && !tool
        ? <><span className={styles.pauseLong}>{copy.pause}</span><span className={styles.pauseShort}>{copy.pauseShort}</span></>
        : copy[name]}</button>)}
    <dialog data-tool={tool} onCancel={event => {event.preventDefault(); close();}} onKeyDown={event => {if (event.key === "Escape") close();}} ref={popup} className={styles.dialog} aria-labelledby="reader-tool-title"
      onClick={event => {if (event.target === popup.current) {
        const box = popup.current.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}}
      onClose={() => {
        if (popup.current?.open) return;
        const next = pending.current;
        pending.current = null;
        setTool(next);
      }}>
      {tool && <>
        <header><h2 id="reader-tool-title">{names[tool]}</h2><button type="button" onClick={close} aria-label={copy.close}>×</button></header>
        {tool === "search" && <Suspense fallback={<p role="status">{copy.openingSearch}</p>}><Search key={resume ? [resume.edition,resume.query,resume.story].join("/") : "new"} resume={resume} done={close}/></Suspense>}
        {tool === "timeline" && <Timeline playback={playback} onPlay={() => {
          timelineReturn.current = null;
          if (matchMedia("(max-width:767px), (max-height:500px)").matches) close();
        }}/>}
        {tool === "share" && <><p>{copy.shareHelp} {SAVED_DAY ? copy.shareLastsDay : copy.shareLasts}</p><input className={styles.search} aria-label={copy.link} readOnly ref={input} value={url} onFocus={event => event.target.select()}/>
          <button type="button" onClick={async () => {
            try {await navigator.clipboard.writeText(url); setCopied(true);}
            catch {input.current?.focus(); input.current?.select();}
          }}>{copy.copy}</button><span role="status">{copied && copy.shareCopied}</span></>}
      </>}
    </dialog>
  </nav>;
}
