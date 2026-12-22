"use client";

import { costCopy as copy } from "@globalens/ui";
import { useEffect, useState } from "react";
import { dataPlaneBase } from "../../../data/base";
import { BUDGET_CENTS, CHARGES, FREE, fetchCost, isCurrent, quotaState, spend, USAGE, type CostReport, type Usage } from "../../../data/cost";
import { SAVED_DAY, SITE_HOSTS } from "../../../data/hosts";
import styles from "./cost.module.css";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const money = (cents: number | null) => cents === null ? copy.pending : usd.format(cents / 100);

function usageText(key: Usage, n: number): string {
  return key === "storage_milli_gb_month" ? count.format(n / 1000) : count.format(n);
}

function Report({ report }: { report: CostReport }) {
  const { cents, complete } = spend(report.charges_cents);
  return <>
    <div className={styles.month}>{monthName.format(Date.parse(report.month + "-01"))}</div>
    <dl className={styles.summary}>
      <div><dt>{complete ? copy.total : copy.subtotal}</dt><dd>{money(cents)}</dd></div>
      <div><dt>{copy.budget}</dt><dd>{money(BUDGET_CENTS)}</dd></div>
    </dl>
    {cents !== null && cents >= BUDGET_CENTS && <p className={styles.alert}>{copy.cap}</p>}
    <p className={styles.date}>{report.through ? <>{copy.cutoff} <time dateTime={report.through}>{report.through}</time> {copy.utc}</> : copy.missing}</p>
    {report.through && !isCurrent(report, Date.now()) && <p>{copy.stale}</p>}
    <section><h2>{copy.charges}</h2>
      <dl className={styles.rows}>{CHARGES.map(key => <div key={key}><dt>{copy[key]}</dt><dd>{money(report.charges_cents[key])}</dd></div>)}</dl>
    </section>
    <section><h2>{copy.usage}</h2><p>{copy.allowance}</p>
      <dl className={styles.rows}>{USAGE.map(key => {
        const value = report.usage[key];
        const state = quotaState(value, FREE[key]);
        return <div key={key}><dt>{copy[key]}</dt><dd>
          {value === null ? copy.pending : <>{usageText(key, value)} {copy.of} {usageText(key, FREE[key])} {key === "storage_milli_gb_month" ? copy.gb : copy.requests}</>}
          {(state === "warning" || state === "cap") && <span className={styles.alert}>{copy[state]}</span>}
        </dd></div>;
      })}</dl>
    </section>
    <section><h2>{copy.oneOff}</h2><p>{copy.recorded} <time dateTime={report.ledgerThrough}>{report.ledgerThrough}</time> {copy.utc}</p>
      {Object.keys(report.oneOff).length === 0 ? <p>{copy.emptyLedger}</p> :
        <dl className={styles.rows}>{(Object.keys(report.oneOff) as (keyof CostReport["oneOff"])[]).map(key =>
          <div key={key}><dt>{copy[key]}</dt><dd>{money(report.oneOff[key] ?? null)}</dd></div>)}</dl>}
    </section>
  </>;
}

/** A saved day has no running system behind it, so there is nothing to load and nothing to retry. */
export function CostPanel({ savedDay = SAVED_DAY }: { savedDay?: string | null }) {
  return <div className={styles.panel}>
    {savedDay === null ? <LiveReport /> : <p>{copy.saved}</p>}
    <p className={styles.excluded}>{copy.excluded}</p>
  </div>;
}

function LiveReport() {
  const [report, setReport] = useState<CostReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const base = dataPlaneBase(new URL(window.location.href), SITE_HOSTS);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const load = base ? fetchCost(base, signal) : Promise.reject(Error("unconfigured host"));
    void load.then(data => { if (active) setReport(data); }, () => { if (active) setFailed(true); });
    return () => { active = false; controller.abort(); };
  }, [attempt]);
  return report ? <Report report={report} /> : <div role="status"><p>{failed ? copy.failed : copy.waiting}</p>
    {failed && <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>{copy.retry}</button>}
    <noscript>{copy.noScript}</noscript></div>;
}
