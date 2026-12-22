// Who made the data (plan §4 and §7: GDELT is attributed in the UI; prov/sources.yml): in the sheet
// about the map and below the last headline.
import { strings } from "@globalens/ui";
import { useGlobeStage } from "../globe/provider";

export function Attribution({zoom, className, label = strings.attribution.label}: {zoom?: number | undefined; label?: string; className?: string | undefined}) {
  const { webgl, mapMode, settled } = useGlobeStage();
  const showingMap = webgl === "ready";
  const showingHighZoom = mapMode === "openfreemap-only" || (mapMode === "full" && (zoom ?? settled?.zoom ?? 0) >= 7);
  return (
    <nav className={className} aria-label={label}>
      <a href="https://www.gdeltproject.org/" title={strings.attribution.gdeltTitle}>
        {strings.attribution.gdelt}
      </a>
      <a href="https://www.naturalearthdata.com/" title={strings.attribution.naturalEarthTitle}>
        {strings.attribution.naturalEarth}
      </a>
      {showingMap && <>
        {showingHighZoom ? <>
          <a href="https://openfreemap.org/">{strings.attribution.openFreeMap}</a>
          <a href="https://openmaptiles.org/">{strings.attribution.openMapTiles}</a>
        </> : <a href="https://protomaps.com/">{strings.attribution.protomaps}</a>}
        <a href="https://www.openstreetmap.org/copyright">{strings.attribution.osm}</a>
      </>}
    </nav>
  );
}
