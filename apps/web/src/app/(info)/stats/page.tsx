import { costCopy as copy, strings } from "@globalens/ui";
import type { Metadata } from "next";
import { FeedPanel } from "./FeedPanel";
import { CostPanel } from "../cost/CostPanel";

export const metadata: Metadata = {
  title: `${copy.stats} · ${strings.brand.name}`,
};

export default function Stats() {
  return (
    <>
      <h1>{copy.stats}</h1>
      <FeedPanel />
      <section aria-labelledby="cost-heading">
        <h2 id="cost-heading">{copy.panel}</h2>
        <CostPanel />
      </section>
    </>
  );
}
