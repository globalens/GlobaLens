"use client";

import { statsCopy as copy } from "@globalens/ui";
import { useEffect, useState, type ReactNode } from "react";
import { dataPlaneBase } from "../../../data/base";
import { SAVED_DAY, SITE_HOSTS } from "../../../data/hosts";
import {
  fetchStats,
  percent,
  type StatsReport,
  type StreamStats,
} from "../../../data/stats";
import styles from "./stats.module.css";

const count = new Intl.NumberFormat("en");
const date = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
function Instant({ at }: { at: number }) {
  return (
    <time dateTime={new Date(at).toISOString()}>{date.format(at)} UTC</time>
  );
}
function duration(seconds: number | null) {
  if (seconds === null) return copy.noLag;
  if (seconds < 60) return `${seconds} s`;
  const remainder = seconds % 60;
  return `${count.format(Math.floor(seconds / 60))} min${remainder ? ` ${remainder} s` : ""}`;
}
function Fraction({ n, expected }: { n: number; expected: number }) {
  const ratio = percent(n, expected);
  return ratio === null ? (
    copy.noExpected
  ) : (
    <>
      <span className={styles.ratio}>{ratio}</span>
      <progress aria-hidden="true" max={expected} value={n} />
      <small>
        {count.format(n)} / {count.format(expected)}
      </small>
    </>
  );
}

function Comparison({
  title,
  note,
  streams,
  rows,
}: {
  title: string;
  note: string;
  streams: StatsReport["streams"];
  rows: ReadonlyArray<[string, (stream: StreamStats) => ReactNode]>;
}) {
  return (
    <section className={styles.comparison}>
      <h3>{title}</h3>
      <table aria-label={title}>
        <thead>
          <tr>
            <th scope="col">{copy.metric}</th>
            <th scope="col">{copy.english}</th>
            <th scope="col">{copy.translated}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, format]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{format(streams.english)}</td>
              <td>{format(streams.translated)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{note}</p>
    </section>
  );
}
function coverageRows(
  legacy: boolean,
): ReadonlyArray<[string, (stream: StreamStats) => ReactNode]> {
  return [
    [
      legacy ? copy.legacyThirty : copy.thirty,
      (s) => s.ledger_30m === null
        ? <Fraction n={s.grid_30m} expected={s.expected} />
        : <Fraction n={s.ledger_30m} expected={s.expected + s.known_gaps} />,
    ],
    [copy.day, (s) => <Fraction n={s.complete_24h} expected={s.expected} />],
    [copy.expected, (s) => count.format(s.expected)],
    [copy.knownGaps, (s) => count.format(s.known_gaps)],
    [copy.published, (s) => count.format(s.published)],
  ];
}
const lagRows: ReadonlyArray<[string, (stream: StreamStats) => ReactNode]> = [
  [copy.observed, (s) => count.format(s.observed_lag_n)],
  [copy.median, (s) => duration(s.observed_p50_s)],
  [copy.p95, (s) => duration(s.observed_p95_s)],
];
function Report({ report }: { report: StatsReport }) {
  const p = report.publisher;
  const legacy = report.streams.english.ledger_30m === null;
  return (
    <>
      <dl className={styles.period}>
        <div>
          <dt>{copy.period}</dt>
          <dd>
            <Instant at={report.start} /> <span>{copy.until}</span>{" "}
            <Instant at={report.end} />
          </dd>
        </div>
        <div>
          <dt>{copy.generated}</dt>
          <dd>
            <Instant at={report.generated} />
          </dd>
        </div>
      </dl>
      <Comparison
        title={copy.coverage}
        note={legacy ? copy.legacyGridNote : copy.gridNote}
        streams={report.streams}
        rows={coverageRows(legacy)}
      />
      <Comparison
        title={copy.lag}
        note={copy.lagNote}
        streams={report.streams}
        rows={lagRows}
      />
      <section className={styles.publisher}>
        <h3>{copy.publisher}</h3>
        <p>{copy.pubNote}</p>
        <dl>
          {(
            [
              [copy.passes, p.completed_passes],
              [copy.measured, p.measured_passes],
              [copy.puts, p.puts],
              [copy.bytes, p.bytes],
              ...(report.set_aside
                ? ([
                    [copy.setAside, report.set_aside.now],
                    [copy.repaired, report.set_aside.repaired_7d],
                  ] as const)
                : []),
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value === null ? copy.unmeasured : count.format(value)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

/** A saved day has no running system behind it, so there is nothing to load and nothing to retry. */
export function FeedPanel({ savedDay = SAVED_DAY }: { savedDay?: string | null }) {
  return (
    <section className={styles.feed} aria-labelledby="feed-heading">
      <h2 id="feed-heading">{copy.feed}</h2>
      {savedDay === null ? <LiveReport /> : <p>{copy.saved}</p>}
    </section>
  );
}

function LiveReport() {
  const [report, setReport] = useState<StatsReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    const base = dataPlaneBase(new URL(location.href), SITE_HOSTS);
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]);
    const load = base
      ? fetchStats(base, signal)
      : Promise.reject(Error("Unconfigured host"));
    void load.then(
      (result) => {
        if (!abort.signal.aborted) setReport(result);
      },
      () => {
        if (!abort.signal.aborted) setFailed(true);
      },
    );
    return () => abort.abort();
  }, [attempt]);
  if (report) return <Report report={report} />;
  return (
    <div role="status">
      <p>{failed ? copy.failed : copy.waiting}</p>
      {failed && (
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          {copy.retry}
        </button>
      )}
      <noscript>{copy.noScript}</noscript>
    </div>
  );
}
