// Evaluate the preregistered experiment from saved browser observations. A receipt establishes
// what the operator declared and the harness observed; it cannot authenticate a physical device.
import { deepStrictEqual as equal } from 'node:assert/strict';

export const modes = { c2: 'orbit', c3: 'picks', c4: 'farside', c5: 'labels' };
export const requireThat = (ok, why) => {
  if (!ok) throw new Error(why);
};
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const positive = (n) => Number.isFinite(n) && n > 0;
const time = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const pct = (values, q) => {
  const i = (values.length - 1) * q,
    lo = Math.floor(i);
  return values[lo] + (values[Math.ceil(i)] - values[lo]) * (i - lo);
};
const near = (a, b, tolerance) => Number.isFinite(a) && Math.abs(a - b) <= tolerance;

function orbit(r, displayHz) {
  const a = r.intervals;
  requireThat(
    r.gating === true &&
      r.lapMs === 30000 &&
      Array.isArray(a) &&
      a.length > 1 &&
      a.every(positive) &&
      r.frames === a.length + 1 &&
      count(r.mapRenders) &&
      r.mapRenders > 0 &&
      r.mapRenders <= r.frames + 1,
    'incomplete orbit frames'
  );
  equal(r.scene, { discs: 100000, arcs: 0, labels: 0 }, 'wrong orbit scene');
  const elapsed = a.reduce((n, v) => n + v, 0);
  // A phone receipt preserves the full precision of every rAF interval.
  requireThat(elapsed >= 30000 - 1e-7 && elapsed - a.at(-1) < 30000 + 1e-7, 'orbit does not span one lap');
  const ordered = [...a].sort((a, b) => a - b);
  for (const [key, q] of Object.entries({ min: 0, p5: 0.05, p50: 0.5, p95: 0.95, p99: 0.99, max: 1 })) {
    requireThat(near(r.intervalMs?.[key], pct(ordered, q), 1e-7), 'interval quantiles disagree with trace');
  }
  requireThat(positive(r.fpsP50) && near(1000 / r.fpsP50, r.intervalMs.p50, 1e-7), 'fps disagrees with trace');
  // Chrome timestamps can be quantised. A median hundreds of Hz above the physical
  // display limit cannot be evidence for this rAF experiment (prereg §5.2).
  requireThat(r.intervalMs.p50 >= 1000 / displayHz - 1, 'frame rate contradicts declared display limit');
  requireThat(r.intervalsOver33ms === a.filter((v) => v > 33.3).length, 'long-frame count disagrees with trace');
  return 1000 / pct(ordered, 0.5);
}

function picks(r, pins) {
  requireThat(
    r.partial === false &&
      r.listSha256 === pins.picksHash &&
      r.picksRun === 1000 &&
      r.rows?.length === 1000 &&
      pins.picks.length === 1000,
    'incomplete or unpinned picks'
  );
  let correct = 0,
    empty = 0,
    emptyHits = 0;
  for (const [i, row] of r.rows.entries()) {
    const target = pins.picks[i];
    requireThat(
      row.i === i &&
        row.zoom === target.zoom &&
        Number.isFinite(row.x) &&
        Number.isFinite(row.y) &&
        row.idle === true &&
        row.precond === true,
      'pick missing its camera, idle or known-answer precondition'
    );
    let hit = false;
    if (row.got !== null) {
      requireThat(
        count(row.got) &&
          row.got < 100000 &&
          Array.isArray(row.gotCoordinates) &&
          row.gotCoordinates.length === 2 &&
          row.gotCoordinates.every(Number.isFinite),
        'invalid picked object'
      );
      hit = row.gotCoordinates[0] === target.lon && row.gotCoordinates[1] === target.lat;
      requireThat(row.got !== target.target || hit, 'target coordinates disagree with pick list');
    } else requireThat(row.gotCoordinates === null, 'coordinates on an empty pick');
    requireThat(row.correct === hit, 'pick correctness disagrees with observed position');
    correct += Number(hit);
    if (target.empty) {
      empty++;
      if (row.emptyHit !== null) {
        requireThat(count(row.emptyHit) && row.emptyHit < 100000, 'invalid empty probe');
        emptyHits++;
      }
    } else requireThat(row.emptyHit === null, 'unexpected empty probe');
  }
  requireThat(
    r.correct === correct && r.notIdleWithin15s === 0 && r.knownAnswerCheckFailedAtRunTime === 0,
    'pick totals disagree'
  );
  equal(
    r.misses,
    r.rows.filter((row) => !row.correct),
    'miss list differs from observed picks'
  );
  equal(r.emptyProbes, { run: empty, returnedSomething: emptyHits }, 'empty probe totals disagree');
  return correct >= 990;
}

function farSide(r, gaps, misses) {
  requireThat(r.controlMethod === 'original-sample-v1', 'unrecognized phone far-side control method');
  let labelGap = false,
    met = true;
  requireThat(r.partial === false && r.stopsRun === 24 && r.stops?.length === 24, 'incomplete far-side stops');
  const seen = new Set();
  let violations = 0,
    controls = 0,
    labelsMet = true;
  for (const s of r.stops) {
    const { lon, lat, zoomName, zoom } = s.stop;
    requireThat(
      [-135, -45, 45, 135].includes(lon) &&
        [-50, 0, 50].includes(lat) &&
        ((zoomName === 'orbit' && zoom === r.state.orbit.zoom) || (zoomName === 'z4' && zoom === 4)),
      'wrong far-side camera'
    );
    seen.add([lon, lat, zoomName].join('/'));
    const d = s.discs,
      a = s.arcs,
      l = s.labels;
    const fields = [
      s.baselineMarkerPixels,
      d.hiddenPixelsOn,
      d.hiddenPickedOverViewport,
      d.transparentProbeHits,
      a.farPixelsOn,
      a.farPickedOverViewport,
      l.hiddenPixels,
      l.hiddenQueried
    ];
    for (const v of [
      ...fields,
      d.hiddenInViewIfTransparent,
      d.hiddenPixelsOff,
      d.nearPixelsOn,
      d.nearPixelsOff,
      d.nearReturned,
      d.nearProbes,
      d.transparentProbes,
      a.farArcs,
      a.nearArcs,
      a.farPixelsOff,
      a.nearPixelsOn,
      a.nearPixelsOff,
      l.hidden,
      l.nearInView,
      l.nearPixels
    ]) {
      requireThat(count(v), 'invalid far-side measurements');
    }
    requireThat(
      d.nearProbes <= 50 &&
        d.nearReturned <= d.nearProbes &&
        d.transparentProbes <= 50 &&
        d.transparentProbeHits <= d.transparentProbes &&
        Number.isFinite(a.maxRiseRadii) &&
        a.maxRiseRadii >= 0 &&
        a.maxRiseRadii <= 0.1,
      'invalid far-side probe counts or arc height'
    );
    const v = fields.filter((x) => x > 0).length;
    const control = [
      d.hiddenInViewIfTransparent > 0 && !d.hiddenPixelsOff,
      d.nearPixelsOn < 0.9 * d.nearPixelsOff,
      d.nearProbes > 0 && d.nearReturned < 0.9 * d.nearProbes,
      a.farArcs > 0 && !a.farPixelsOff,
      a.nearPixelsOn < 0.9 * a.nearPixelsOff,
      l.nearInView > 0 && !l.nearPixels
    ];
    const c = control.filter(Boolean).length;
    requireThat(
      Array.isArray(s.violations) &&
        s.violations.length === v &&
        Array.isArray(s.controlFailures) &&
        s.controlFailures.length === c,
      'far-side stop totals disagree'
    );
    const at = 'C4 run ' + r.state.params.run + ' ' + zoomName + ' (' + lon + ', ' + lat + '): ';
    if (d.nearProbes < 50) gaps.push(at + d.nearProbes + '/50 near disc probes');
    if (d.transparentProbes < 50) gaps.push(at + d.transparentProbes + '/50 far disc probes');
    if (!d.hiddenInViewIfTransparent) gaps.push(at + 'no in-view hidden disc control');
    // Count a known pick miss even if every as-yet untested target would return.
    const pickMiss = d.nearReturned + (50 - d.nearProbes) < 45;
    if (pickMiss) misses.push(at + d.nearReturned + '/' + d.nearProbes + ' near disc picks');
    if (!d.nearPixelsOff && !pickMiss) gaps.push(at + 'no near disc pixel baseline');
    if (!a.farArcs || !a.nearArcs || !a.nearPixelsOff) gaps.push(at + 'missing arc control');
    if (!l.hidden || !l.nearInView) {
      gaps.push(at + 'missing label control');
      labelGap = true;
    }
    if (v) misses.push(at + v + ' far-side or baseline violations');
    const otherControls = control.filter((failed, index) => index !== 2 && failed).length;
    if (otherControls) misses.push(at + otherControls + ' failed visibility controls');
    if (v || pickMiss || otherControls) met = false;
    if (l.hiddenPixels || l.hiddenQueried || (l.nearInView && !l.nearPixels)) labelsMet = false;
    violations += v;
    controls += c;
  }
  requireThat(
    seen.size === 24 && violations === r.violations && controls === r.controlFailures,
    'far-side totals disagree'
  );
  return { met, labelsMet, labelGap };
}

function labels(r) {
  const zooms = [3, 10.5, 11, 11.5, 13];
  let failures = 0;
  requireThat(r.cameras?.length === 5, 'incomplete label cameras');
  r.cameras.forEach((c, i) => {
    const n = c.expectedLabels,
      base = c.pixelsNoDiscs;
    requireThat(
      c.zoom === zooms[i] &&
        c.projection === (i === 0 ? 'globe' : i === 4 ? 'mercator' : 'morph') &&
        [n, c.returned, base, c.pixelsDiscsBeneath, c.pixelsDiscsAbove].every(count) &&
        c.returned <= n,
      'invalid label camera'
    );
    const f = [
      !n || c.returned < 0.99 * n,
      !base,
      base > 0 && c.pixelsDiscsBeneath < 0.9 * base,
      base > 0 && c.pixelsDiscsAbove >= base
    ].filter(Boolean).length;
    requireThat(c.failures?.length === f, 'label camera totals disagree');
    failures += f;
  });
  requireThat(r.failures === failures, 'label totals disagree');
  return failures === 0;
}

export function checkConditions(h) {
  requireThat(
    ['usb', 'battery', 'mains'].includes(h.power) &&
      Number.isFinite(h.batteryPercent) &&
      h.batteryPercent >= 0 &&
      h.batteryPercent <= 100 &&
      Number.isFinite(h.temperatureC) &&
      ['on', 'off'].includes(h.saver) &&
      /^\d+\.\d+\.\d+\.\d+$/.test(h.chromeVersion) &&
      typeof h.android === 'string' &&
      h.android.length > 0 &&
      typeof h.chromeChannel === 'string' &&
      h.chromeChannel.length > 0,
    'incomplete operator power, battery, temperature or OS/browser observations'
  );
}

export function assessSuite(records, pins) {
  const slots = new Map(),
    captures = new Set(),
    voids = [],
    departures = [],
    gaps = [],
    misses = [],
    outcomes = { c3: true, c4: true, c5: true };
  let viewport,
    labelGap = false;
  for (const r of records) {
    const s = r.state,
      p = s?.params ?? r.params,
      h = r.host?.phone;
    const code = p?.label?.slice(6);
    requireThat(
      h &&
        Object.hasOwn(modes, code) &&
        p.label === 'phone-' + code &&
        r.kind === modes[code] &&
        p.mode === r.kind &&
        p.n === 100000 &&
        p.standin === false &&
        p.dpr === null &&
        p.w === null &&
        p.h === null &&
        p.hide === true &&
        p.arcs === false &&
        p.labels === false &&
        p.billboard === false &&
        p.discDepth === false &&
        p.arcDepth === false &&
        p.arcHeight === 0.3 &&
        p.post === true,
      'wrong phone scene, mode or device override'
    );
    requireThat(
      h.physicalReferenceInHand === true &&
        h.model === pins.reference.model &&
        h.source === pins.source &&
        h.referenceHash === pins.referenceHash &&
        h.sampleHash === pins.sampleHash &&
        h.picksHash === pins.picksHash &&
        h.capture === p.phoneCapture &&
        /^[0-9a-f]{32}$/.test(h.capture) &&
        !captures.has(h.capture) &&
        p.label === h.label &&
        p.run === h.run,
      'unbound, repeated or substituted capture'
    );
    captures.add(h.capture);
    const run = /^([1-5])([b-z]?)$/.exec(p.run);
    requireThat(run && Number(run[1]) <= (code === 'c2' ? 5 : 3), 'unexpected run slot');
    const timestamp = Date.parse(h.start),
      finished = Date.parse(r.receivedUtc);
    requireThat(
      time(h.start) && time(r.receivedUtc) && timestamp >= pins.priorTime && finished >= timestamp,
      'capture predates its prior or lacks collector time'
    );
    requireThat(!r.captureError, 'capture stopped before measurement completed');
    checkConditions(h);
    for (const key of ['oneTab', 'freshProfile', 'devToolsClosed', 'otherAppsClosed']) {
      requireThat(typeof h[key] === 'boolean', 'missing preregistered browser condition');
      if (!h[key]) departures.push(p.label + ' run ' + p.run + ' ' + key + '=false');
    }
    const slot = code + '/' + run[1];
    const attempts = slots.get(slot) ?? [];
    slots.set(slot, attempts);
    const attempt = { name: p.run, stamp: timestamp, finished, valid: false };
    attempts.push(attempt);
    if (r.void === true) {
      requireThat(
        r.pageCommit === pins.source &&
          (/^the window is hidden or covered/.test(r.reason) || r.reason === 'sample load failed'),
        'unsupported early void reason or build'
      );
      voids.push(slot + ' ' + r.reason);
      continue;
    }
    requireThat(
      s?.pageCommit === pins.source &&
        s.sample?.sha256 === pins.sampleHash &&
        s.sample.rows === 300000 &&
        time(s.dateUtc),
      'wrong source, sample or time'
    );
    equal(s.versions, pins.versions, 'renderer dependency versions differ from capture source');
    requireThat(
      /Android/i.test(s.userAgent) &&
        /Chrome\/(\d+)/.exec(s.userAgent)?.[1] === h.chromeVersion.split('.')[0] &&
        typeof s.webglRenderer === 'string' &&
        s.webglRenderer.length &&
        !/\b(Apple|Metal|NVIDIA.*desktop|Android Emulator|Android Emulator OpenGL ES Translator|emulator)\b/i.test(
          s.webglRenderer
        ),
      'browser or GPU contradicts physical Android declaration'
    );
    requireThat(
      positive(s.devicePixelRatio) &&
        s.devicePixelRatio === pins.reference.nativeDpr &&
        s.mapPixelRatio === s.devicePixelRatio &&
        !s.viewport.clipped &&
        s.viewport.height > s.viewport.width &&
        s.viewport.width === s.window.innerWidth &&
        s.viewport.height === s.window.innerHeight &&
        positive(s.screen.width) &&
        positive(s.screen.height) &&
        s.screen.width <= s.screen.height &&
        near(s.screen.width * s.devicePixelRatio, pins.reference.resolution[0], s.devicePixelRatio) &&
        near(s.screen.height * s.devicePixelRatio, pins.reference.resolution[1], s.devicePixelRatio) &&
        positive(s.refresh?.hz) &&
        positive(s.orbit?.zoom),
      'wrong viewport, display or native pixel ratio'
    );
    const current = [s.viewport.width, s.viewport.height, s.orbit.zoom];
    if (viewport) equal(current, viewport, 'viewport or orbit zoom changed within suite');
    else viewport = current;
    requireThat(Array.isArray(r.voidEvents) && Array.isArray(r.mapErrors), 'missing browser observations');
    requireThat(
      r.mapErrors.every((error) => error === 'resource loading failed'),
      'map errors need review; only documented loading failures may void a run'
    );
    if (
      h.saver === 'on' ||
      /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(s.webglRenderer) ||
      r.voidEvents.length ||
      r.mapErrors.length
    ) {
      requireThat(
        r.voidEvents.every((e) => typeof e?.what === 'string' && /hidden|lost focus|not focused/.test(e.what)),
        'unrecognized void event'
      );
      voids.push(slot + ' saver, software renderer, visibility or loading error');
      continue;
    }
    requireThat(code !== 'c2' || finished - timestamp >= 60_000, 'missing warm-up and timed lap coverage');
    requireThat(
      code !== 'c3' || (positive(r.elapsedMs) && r.elapsedMs <= finished - timestamp + 1000),
      'pick measurement exceeds the captured host interval'
    );
    attempt.valid = true;
    if (code === 'c2') attempt.fps = orbit(r, pins.reference.maxRefreshHz);
    else if (code === 'c4') {
      const result = farSide(r, gaps, misses);
      labelGap ||= result.labelGap;
      outcomes.c4 &&= result.met;
      outcomes.c5 &&= result.labelsMet;
    } else {
      const met = code === 'c3' ? picks(r, pins) : labels(r);
      outcomes[code] = outcomes[code] && met;
    }
  }
  const timeline = [...slots.values()].flat().sort((a, b) => a.stamp - b.stamp);
  for (let index = 1; index < timeline.length; index++)
    requireThat(
      timeline[index].stamp >= timeline[index - 1].finished,
      'run intervals overlap on the declared device'
    );
  const orbits = [];
  for (const code of Object.keys(modes)) {
    for (let i = 1; i <= (code === 'c2' ? 5 : 3); i++) {
      const slot = code + '/' + i,
        attempts = slots.get(slot) ?? [];
      attempts.sort((a, b) => a.stamp - b.stamp);
      requireThat(
        attempts.length && attempts.at(-1).valid && attempts.filter((a) => a.valid).length === 1,
        'missing or duplicate completed slot ' + slot
      );
      attempts.forEach((a, k) => {
        const expected = String(i) + (k ? String.fromCharCode(97 + k) : '');
        requireThat(
          a.name === expected && (!k || a.stamp >= attempts[k - 1].finished),
          'unrecorded, overlapping or selective repeat for ' + slot
        );
      });
      if (code === 'c2') orbits.push(attempts.at(-1));
    }
  }
  for (let i = 1; i < orbits.length; i++)
    requireThat(orbits[i].stamp - orbits[i - 1].finished >= 60_000, 'C2 requires 60 s between repeats');
  const fps = pct(
    orbits.map((r) => r.fps).sort((a, b) => a - b),
    0.5
  );
  if (outcomes.c4 && gaps.length) outcomes.c4 = null;
  if (outcomes.c5 && labelGap) outcomes.c5 = null;
  return {
    kind: pins.reference.kind,
    status: gaps.length ? 'incomplete' : fps >= 30 && Object.values(outcomes).every(Boolean) ? 'met' : 'missed',
    gaps,
    misses,
    fps,
    criteria: { c2: fps >= 30, ...outcomes },
    voids,
    departures
  };
}
