// The plain P1 states (design note Q7; frame 2, column C), with the plan's own copy.
import { Badge, formatMoment, formatUtc, interpolate, staleCopy, strings, Time } from "@globalens/ui";
import { pageZone } from "../data/zone";

import type { PanelBlock } from "./state";
import styles from "./shell.module.css";

/** Without `onLatest` no block offers the latest edition: a site that is one saved day has none. */
export function StateBlocks({ blocks, onRetry, onLatest, announce = true }: {
  blocks: PanelBlock[]; onRetry: () => void; onLatest: (() => void) | undefined; announce?: boolean;
}) {
  return (
    <div className={styles.states} role={announce ? "status" : undefined}>
      {blocks.map((block) => (
        <div key={block.kind === "stale" ? block.streams.join("-") : block.kind} className={styles.state} data-state={block.kind}>
          <Block block={block} onRetry={onRetry} onLatest={onLatest} />
        </div>
      ))}
    </div>
  );
}

function Block({ block, onRetry, onLatest }: { block: PanelBlock; onRetry: () => void; onLatest: (() => void) | undefined }) {
  const latest = onLatest && <button type="button" className={styles.button} onClick={onLatest}>{strings.states.seeLatest}</button>;
  switch (block.kind) {
    case "loading":
      return (
        <div aria-busy="true">
          <span className="visually-hidden">{strings.states.loading}</span>
          <div className={`${styles.skeleton} ${styles.skeletonLong}`} />
          <div className={`${styles.skeleton} ${styles.skeletonMid}`} />
          <div className={`${styles.skeleton} ${styles.skeletonShort}`} />
        </div>
      );
    case "failed":
      return (
        <>
          <p className={styles.copy}>
            <b>{strings.states.failed}</b>
            {block.lastDataAt !== null && (
              <>
                {" "}
                {interpolate(strings.states.failedShowing, { time: <Time key="time" at={block.lastDataAt} timeZone={pageZone()} /> })}
              </>
            )}
          </p>
          <button type="button" className={styles.button} onClick={onRetry}>
            {strings.states.retry}
          </button>
        </>
      );
    case "day-limit":
      return <p className={styles.copy}>{strings.globe.dayLimit}</p>;
    case "saved":
      return (
        <>
          <p className={styles.copy}>
            <b>{interpolate(strings.states.saved, { time:
              <time key="time" dateTime={new Date(block.at).toISOString()} title={formatUtc(block.at)}>{formatMoment(block.at, pageZone())}</time> })}</b>
            {" "}{strings.states.savedHelp}
          </p>
          {latest}
        </>
      );
    case "saved-failed":
      return (
        <>
          <p className={styles.copy}>
            <b>{block.gone ? strings.states.savedGone : strings.states.savedFailed}</b>
            {block.gone && <> {strings.states.savedGoneHelp}</>}
          </p>
          <div className={styles.choices}>
            {!block.gone && <button type="button" className={styles.button} onClick={onRetry}>{strings.states.retry}</button>}
            {latest}
          </div>
        </>
      );
    case "stale":
      return (
        <Badge tone="warning" size="block">
          {interpolate(staleCopy(block.streams), { since: <Time key="since" at={block.since} timeZone={pageZone()} /> })}
        </Badge>
      );
    case "paused":
      return (
        <Badge tone="warning" size="block">
          {strings.states.paused}
        </Badge>
      );
    case "empty":
      return (
        <p className={styles.copy}>
          <b>{strings.states.empty}</b>
        </p>
      );
    case "no-webgl":
      return <p className={styles.copy}>{strings.states.noWebgl}</p>;
  }
}

export function CoverageWarning({cached, atLimit = false, onRetry, announce = true}: {cached: boolean; atLimit?: boolean; onRetry: () => void; announce?: boolean}) {
  return <div className={styles.state} role={announce ? "status" : undefined}>
    <p>{atLimit ? strings.globe.dayLimit : cached ? strings.globe.coverageUpdateFailed : strings.globe.coverageFailed}</p>
    {!atLimit && <button type="button" className={styles.button} onClick={onRetry}>{strings.globe.retryCoverage}</button>}
  </div>;
}
