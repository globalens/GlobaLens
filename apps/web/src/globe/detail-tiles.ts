// MapLibre normally draws an HTTP 404 as an empty vector tile. Keep that behavior for
// sparse coverage, but recover the local coast when a whole group of provider tiles is gone.
import { FAILURE_THRESHOLD, OPENFREEMAP_HOST } from "@globalens/basemap";
import { addProtocol, AJAXError, removeProtocol, type Map as LibreMap } from "maplibre-gl";

const provider = `https://${OPENFREEMAP_HOST}/`;
let nextMap = 0;

export function watchDetailTiles(map: LibreMap, onMissing: () => void): () => void {
  const scheme = `gl-detail-${++nextMap}`;
  const prefix = `${scheme}://${OPENFREEMAP_HOST}/`;
  const missing = new Set<string>();
  let receivedTile = false;

  // Only actual high-detail tile requests use the protocol. The index, PMTiles
  // range reads and all other resources keep MapLibre's normal transport.
  map.setTransformRequest((url, type) => {
    if (type === "Tile" && url.startsWith(provider)) return {url: prefix + url.slice(provider.length)};
    return undefined;
  });
  addProtocol(scheme, async (request, {signal}) => {
    if (!request.url.startsWith(prefix)) throw new Error("Invalid detail tile URL");
    const url = provider + request.url.slice(prefix.length);
    const response = await fetch(url, {
      signal, headers: request.headers, cache: request.cache ?? "default", credentials: "omit",
    });
    signal.throwIfAborted();
    if (!response.ok) {
      if (response.status === 404 && missing.size < FAILURE_THRESHOLD) missing.add(url);
      // Preserve the HTTP status for MapLibre, including its native sparse-parent lookup.
      throw new AJAXError(response.status, response.statusText, url, new Blob());
    }
    const data = await response.arrayBuffer();
    signal.throwIfAborted();
    receivedTile = true; // A 200 with no features is still a successful tile.
    const etag = response.headers.get("ETag");
    return {
      data,
      cacheControl: response.headers.get("Cache-Control"),
      expires: response.headers.get("Expires"),
      ...(etag ? {etag} : {}),
    };
  });

  function settle() {
    // Wait for the renderer to finish the view, including slower successful siblings
    // and sparse ancestors. A repeated request for one missing tile counts only once.
    const unavailable = !receivedTile && missing.size >= FAILURE_THRESHOLD;
    missing.clear();
    receivedTile = false;
    if (unavailable) onMissing();
  }
  map.on("idle", settle);
  return () => {
    map.off("idle", settle);
    removeProtocol(scheme);
  };
}
