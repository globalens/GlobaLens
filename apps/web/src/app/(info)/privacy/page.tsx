import { information, strings } from "@globalens/ui";
import type { Metadata } from "next";
import styles from "../information.module.css";

export const metadata: Metadata = { title: `${information.privacyHeading} · ${strings.brand.name}` };

export default function Privacy() {
  return <>
    <h1>{information.privacyHeading}</h1>
    <p className={styles.intro}>{information.privacyIntro}</p>
    <section><h2>{information.visitHeading}</h2>
      <p>{information.requests}</p>
      <p>{information.search}</p>
      <p>{information.nearbyCity}</p>
      <p>{information.sharedLink}</p>
    </section>
    <section><h2>{information.tilesHeading}</h2>
      <p>{information.tiles}</p>
      <p><a href="https://openfreemap.org/privacy/">{information.providerPolicy}</a></p>
    </section>
    <section><h2>{information.headlinesHeading}</h2>
      <p>{information.headlines}</p>
    </section>
    <section><h2>{information.translationHeading}</h2>
      <p>{information.translation}</p>
    </section>
  </>;
}
