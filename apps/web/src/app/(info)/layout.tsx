import { costCopy, information, strings } from "@globalens/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./information.module.css";

export default function InformationLayout({ children }: { children: ReactNode }) {
  return <div className={styles.page}>
    <header className={styles.bar}>
      <Link prefetch={false} href="/" className={styles.brand} aria-label={strings.brand.home}><i aria-hidden="true" /> {strings.brand.name}</Link>
      <nav aria-label={information.about}>
        <Link prefetch={false} href="/attributions">{strings.attribution.sources}</Link>
        <Link prefetch={false} href="/stats">{costCopy.stats}</Link>
        <Link prefetch={false} href="/cost">{costCopy.cost}</Link>
        <Link prefetch={false} href="/privacy">{information.privacyHeading}</Link>
      </nav>
    </header>
    <main className={styles.content}>{children}</main>
  </div>;
}
