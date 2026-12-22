import { information, strings } from "@globalens/ui";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { Metadata } from "next";
import styles from "../information.module.css";

export const metadata: Metadata = { title: `${information.sourcesHeading} · ${strings.brand.name}` };

interface SourceCredit {
  source_id: string;
  name: string;
  terms_url: string;
  licence: string;
  attribution_text: string;
}

export default function Attributions() {
  const root = resolve(process.cwd(), "../..");
  const json = execFileSync("uv", ["run", "--no-sync", "python", "db/seedgen.py", "credits"], { cwd: root, encoding: "utf8" });
  const sources = JSON.parse(json) as SourceCredit[];
  return <>
    <h1>{information.sourcesHeading}</h1>
    <p className={styles.intro}>{information.sourcesIntro}</p>
    <dl className={styles.sources}>
      {sources.map(source => <div key={source.source_id}>
        <dt>{source.name}</dt>
        <dd><p>{source.attribution_text}</p><a href={source.terms_url}>{source.licence}</a></dd>
      </div>)}
    </dl>
    <section>
      <h2>{information.publishersHeading}</h2>
      <p>{information.publishers}</p>
      <p><a href={information.optOutUrl}>{information.optOut}</a></p>
    </section>
  </>;
}
