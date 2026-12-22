import { information, strings } from "@globalens/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageLinks } from "../../shell/pages";
import paper from "../../shell/paper.module.css";
import styles from "./information.module.css";

export default function InformationLayout({ children }: { children: ReactNode }) {
  return <div className={`${paper.paper} ${styles.page}`}>
    <header className={`${paper.topBar} ${styles.bar}`}>
      <Link prefetch={false} href="/" className={paper.brand} aria-label={strings.brand.home}>
        <span className={paper.brandMark} aria-hidden="true" /><span>{strings.brand.name}</span>
      </Link>
      <PageLinks label={information.about} className={styles.pages} />
    </header>
    <main className={styles.content}>{children}</main>
  </div>;
}
