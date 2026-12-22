// The credits on the map (plan §4 and §7: GDELT is attributed in the UI; prov/sources.yml). The
// first paint draws Natural Earth's land; the basemap's own credits join with task 18.
import Link from "next/link";
import { strings } from "@globalens/ui";
import { useGlobeStage } from "../globe/provider";

import styles from "./shell.module.css";

export function Attribution({zoom, className = styles.attribution, more = true}: {
  zoom?: number | undefined; className?: string | undefined;
  /** Link to the page with every source. */
  more?: boolean;
}) {
  const { webgl, mapMode, settled } = useGlobeStage();
  const showingMap = webgl === "ready";
  const showingHighZoom = mapMode === "openfreemap-only" || (mapMode === "full" && (zoom ?? settled?.zoom ?? 0) >= 7);
  return (
    <nav className={className} aria-label={strings.attribution.label}>
      <a href="https://www.gdeltproject.org/" title={strings.attribution.gdeltTitle}>
        {strings.attribution.gdelt}
      </a>
      <span aria-hidden="true"> · </span>
      <a href="https://www.naturalearthdata.com/" title={strings.attribution.naturalEarthTitle}>
        {strings.attribution.naturalEarth}
      </a>
      {showingMap && <>
        {" · "}{showingHighZoom ? <>
          <a href="https://openfreemap.org/">{strings.attribution.openFreeMap}</a>
          {" · "}<a href="https://openmaptiles.org/">{strings.attribution.openMapTiles}</a>
        </> : <a href="https://protomaps.com/">{strings.attribution.protomaps}</a>}
        {" · "}<a href="https://www.openstreetmap.org/copyright">{strings.attribution.osm}</a>
      </>}
      {more && <>{" · "}<Link href="/attributions" prefetch={false}>{strings.attribution.sources}</Link></>}
    </nav>
  );
}
