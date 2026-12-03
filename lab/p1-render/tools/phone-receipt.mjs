// Only the numerical experiment and the preregistered device observations belong in a saved phone receipt.
// The page and collector both apply the same projection, including for void or incomplete records.
const numbers = (names) => Object.fromEntries(names.split(' ').map((key) => [key, numeric]));
const numeric = (v) => {
  if (v === null || Number.isFinite(v)) return v;
  throw new TypeError('expected numeric experiment field');
};
const flag = (v) => {
  if (typeof v === 'boolean') return v;
  throw new TypeError('expected boolean experiment field');
};
const textMatching = (pattern) => (v) => (typeof v === 'string' && pattern.test(v) ? v : null);
const stage = textMatching(/^(orbit|picks|farside|labels)$/);
const label = textMatching(/^phone-c[2-5]$/);
const run = textMatching(/^[1-5][b-z]?$/);
const word = textMatching(/^[A-Za-z0-9 ._+()-]{1,100}$/);
const hash = textMatching(/^[a-f0-9]{40}$|^[a-f0-9]{64}$/);
const utc = textMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const items = (map) => (list) => (list === null ? null : Array.isArray(list) ? list.map(map) : undefined);
const fields = (schema) => (obj) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => Object.hasOwn(obj, key))
      .map(([key, read]) => [key, read(obj[key])])
  );
};
// These are the fixed outcomes emitted by checks.js. Free-form diagnostics can contain URLs.
const outcomes = new Set([
  'baseline has marker pixels',
  'disc pixels',
  'disc picked over viewport',
  'disc picked through the globe',
  'arc pixels',
  'arc picked over viewport',
  'label pixels',
  'label queried',
  'discs: hidden set does not show with the mechanism off',
  'discs: near set keeps under 90% of its pixels',
  'discs: near picks under 45 of 50',
  'arcs: far set does not show with the mechanism off',
  'arcs: near set keeps under 90% of its pixels',
  'labels: near set has no pixels',
  'no test label in the central 80% at this camera',
  'under 99% of the test labels returned',
  'no label pixels',
  'labels keep under 90% of their pixels with discs beneath',
  'labels do not lose pixels with discs above'
]);
const observed = items((v) => (outcomes.has(v) ? v : 'unclassified'));
const params = fields({
  ...numbers('n w h dpr arcHeight'),
  mode: stage,
  label,
  run,
  phoneCapture: textMatching(/^[0-9a-f]{32}$/),
  hide: flag,
  arcs: flag,
  billboard: flag,
  labels: flag,
  discDepth: flag,
  arcDepth: flag,
  post: flag,
  standin: flag
});
const coords = fields(numbers('width height'));
const refresh = fields(numbers('medianIntervalMs hz frames'));
const state = fields({
  pageCommit: hash,
  dateUtc: utc,
  versions: fields({ maplibre: word, deck: word, flechette: word }),
  // Keep OS/browser family and Chrome major for the declaration comparison. Omit custom UA text.
  userAgent: (v) =>
    typeof v === 'string'
      ? [/\bAndroid\b/i.test(v) ? 'Android' : 'other', /\bChrome\/\d+/.exec(v)?.[0] ?? 'other'].join(' ')
      : null,
  webglRenderer: textMatching(/^[\x20-\x7e]{1,300}$/),
  ...numbers('devicePixelRatio mapPixelRatio'),
  screen: coords,
  window: fields(numbers('innerWidth innerHeight')),
  viewport: fields({ ...numbers('width height'), clipped: flag }),
  sample: fields({ ...numbers('bytes rows languages decodeMs'), sha256: hash }),
  params,
  refresh,
  orbit: fields(numbers('zoom targetDiameterPx limbDiameterPx globeRadiusPx cameraDistanceRadii'))
});
const row = fields({
  ...numbers('i zoom x y got emptyHit'),
  correct: flag,
  idle: flag,
  precond: flag,
  gotCoordinates: items(numeric)
});
const stop = fields({
  ...numbers('baselineMarkerPixels cameraDistanceRadii globeRadiusPx horizonDeg oracleMaxDiffPx'),
  stop: fields({ ...numbers('lon lat zoom'), zoomName: word }),
  sets: fields(numbers('near limbFar farCap')),
  discs: fields(
    numbers(
      'hiddenPixelsOn hiddenPickedOverViewport transparentProbes transparentProbeHits hiddenPixelsOff nearPixelsOn nearProbes nearReturned nearPixelsOff hiddenInViewIfTransparent'
    )
  ),
  arcs: fields(
    numbers('farArcs nearArcs maxRiseRadii farPixelsOn farPickedOverViewport farPixelsOff nearPixelsOn nearPixelsOff')
  ),
  labels: fields(numbers('hidden hiddenPixels hiddenQueried near nearInView nearPixels nearQueried')),
  violations: observed,
  controlFailures: observed
});
const cam = fields({
  ...numbers(
    'zoom expectedLabels returned returnedShare pixelsNoDiscs pixelsDiscsBeneath pixelsDiscsAbove keptWithDiscsBeneath'
  ),
  projection: word,
  withDefaultCollision: fields(numbers('pixels queried')),
  failures: observed
});
const shared = {
  kind: stage,
  state,
  params,
  pageCommit: hash,
  dateUtc: utc,
  void: flag,
  captureError: flag,
  refresh,
  reason: (v) =>
    v === 'sample load failed'
      ? v
      : /^the window is hidden or covered/.test(v)
        ? 'the window is hidden or covered'
        : 'unclassified',
  mapErrors: items((v) =>
    v === 'resource loading failed' ||
    /(?:HTTP|AJAXError|network|fetch|tile).*https?:|https?:.*(?:network|fetch|tile|HTTP)/i.test(v)
      ? 'resource loading failed'
      : 'unclassified map error'
  ),
  voidEvents: items(
    fields({
      t: numeric,
      what: textMatching(/^(tab hidden( at start)?|window lost focus|window not focused at start)$/)
    })
  )
};
const measurements = {
  orbit: {
    ...numbers('lapMs frames mapRenders fpsP50 intervalsOver33ms'),
    gating: flag,
    scene: fields(numbers('discs arcs labels')),
    intervalMs: fields(numbers('p5 p50 p95 p99 min max')),
    intervals: items(numeric)
  },
  picks: {
    ...numbers('picksRun correct notIdleWithin15s knownAnswerCheckFailedAtRunTime elapsedMs'),
    partial: flag,
    listSha256: hash,
    emptyProbes: fields(numbers('run returnedSomething')),
    rows: items(row),
    misses: items(row)
  },
  farside: {
    controlMethod: textMatching(/^original-sample-v1$/),
    ...numbers('stopsRun violations controlFailures'),
    partial: flag,
    stops: items(stop)
  },
  labels: {
    failures: numeric,
    cameras: items(cam),
    densest: fields(numbers('lon lat pointsInCell pointsAtCoordinate'))
  }
};
const declaration = fields({
  source: hash,
  referenceHash: hash,
  sampleHash: hash,
  picksHash: hash,
  capture: textMatching(/^[a-f0-9]{32}$/),
  model: (v) => (typeof v === 'string' ? v : null),
  start: utc,
  label,
  run,
  physicalReferenceInHand: flag,
  power: word,
  ...numbers('batteryPercent temperatureC'),
  saver: word,
  chromeVersion: word,
  chromeChannel: word,
  android: word,
  freshProfile: flag,
  oneTab: flag,
  devToolsClosed: flag,
  otherAppsClosed: flag
});
export function phoneObservation(body) {
  return fields({ ...shared, ...measurements[body.kind] })(body);
}
export function phoneReceipt(body, phone, receivedUtc) {
  return {
    ...phoneObservation(body),
    host: { phone: declaration(phone) },
    receivedUtc
  };
}
export function matchesShot(phone, name) {
  if (phone.label === 'phone-c4') {
    for (const zoom of ['orbit', 'z4'])
      for (const lon of [-135, -45, 45, 135])
        for (const lat of [-50, 0, 50])
          if (name === `farside-${phone.label}-${phone.run}-${zoom}-${lon}_${lat}-${phone.capture}`) return true;
  }
  return (
    phone.label === 'phone-c5' &&
    [3, 10.5, 11, 11.5, 13].some(
      (zoom) => name === `labels-${phone.label}-${phone.run}-z${zoom}-beneath-${phone.capture}`
    )
  );
}
