import { costCopy as copy, strings } from "@globalens/ui";
import type { Metadata } from "next";
import styles from "../information.module.css";
import { CostPanel } from "./CostPanel";

export const metadata: Metadata = { title: `${copy.cost} · ${strings.brand.name}` };

export default function Cost() {
  return <><h1>{copy.title}</h1><p className={styles.intro}>{copy.intro}</p><CostPanel /></>;
}
