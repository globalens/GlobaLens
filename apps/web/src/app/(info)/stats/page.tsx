import { costCopy as copy, strings } from "@globalens/ui";
import type { Metadata } from "next";
import { CostPanel } from "../cost/CostPanel";
import styles from "../information.module.css";

export const metadata: Metadata = { title: `${copy.stats} · ${strings.brand.name}` };

export default function Stats() {
  return <><h1>{copy.stats}</h1><p className={styles.intro}>{copy.statsIntro}</p>
    <h2>{copy.panel}</h2><CostPanel /></>;
}
