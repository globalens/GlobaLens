import { costCopy as copy, strings } from "@globalens/ui";
import type { Metadata } from "next";
import styles from "../information.module.css";
import { FeedPanel } from "./FeedPanel";

export const metadata: Metadata = {
  title: `${copy.stats} · ${strings.brand.name}`,
};

export default function Stats() {
  return <><h1>{copy.stats}</h1><p className={styles.intro}>{copy.statsIntro}</p><FeedPanel /></>;
}
