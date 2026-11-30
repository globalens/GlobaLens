import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { assessSuite } from './phone-suite.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const picksFile = readFileSync(new URL('../picks.json', import.meta.url));
const pins = {
  source: 'a'.repeat(40),
  referenceHash: 'b'.repeat(64),
  priorTime: Date.parse('2026-11-01'),
  sampleHash: read('../sample/pinned.json').sha256,
  picksHash: createHash('sha256').update(picksFile).digest('hex'),
  picks: JSON.parse(picksFile).picks,
  versions: { maplibre: '6.18.0', deck: '9.4.1', flechette: '2.8.0' },
  reference: {
    kind: 'synthetic-test',
    model: 'Test phone',
    nativeDpr: 2,
    maxRefreshHz: 120,
    android: 'test',
    soc: 'test',
    ramGiB: 6,
    priorFps: 35,
    probability: 0.8,
    chromeChannel: 'stable',
    resolution: [800, 1600]
  }
};
function sample(kind, slot) {
  const name = readdirSync(new URL('../results/', import.meta.url)).find((n) => n.startsWith(kind + '-desktop-c'));
  const r = read('../results/' + name);
  const code = { orbit: 2, picks: 3, farside: 4, labels: 5 }[kind];
  const start = new Date(Date.UTC(2026, 10, 10, code, slot * 3));
  const token = String(code * 10 + slot).padStart(32, '0');
  const s = r.state;
  Object.assign(s.params, {
    label: 'phone-c' + code,
    run: String(slot),
    n: 100000,
    w: null,
    h: null,
    phoneCapture: token
  });
  Object.assign(s, {
    pageCommit: pins.source,
    userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/150.0.0.0 Mobile',
    webglRenderer: 'Test suite GPU',
    devicePixelRatio: 2,
    mapPixelRatio: 2,
    viewport: { width: 400, height: 750, clipped: false },
    window: { innerWidth: 400, innerHeight: 750 },
    screen: { width: 400, height: 800 },
    dateUtc: new Date(+start + 65_000).toISOString()
  });
  r.host = {
    phone: {
      oneTab: true,
      freshProfile: true,
      otherAppsClosed: true,
      devToolsClosed: true,
      model: pins.reference.model,
      physicalReferenceInHand: true,
      source: pins.source,
      referenceHash: pins.referenceHash,
      sampleHash: pins.sampleHash,
      picksHash: pins.picksHash,
      capture: token,
      label: s.params.label,
      run: s.params.run,
      chromeVersion: '150.0.0.0',
      android: '13',
      chromeChannel: 'stable',
      start: start.toISOString(),
      power: 'usb',
      temperatureC: 29,
      batteryPercent: 80,
      saver: 'off'
    }
  };
  r.receivedUtc = s.dateUtc;
  if (kind === 'orbit') {
    Object.assign(r, {
      intervals: Array(1200).fill(25),
      frames: 1201,
      fpsP50: 40,
      scene: { discs: 100000, arcs: 0, labels: 0 },
      intervalMs: { p5: 25, p50: 25, p95: 25, p99: 25, min: 25, max: 25 },
      intervalsOver33ms: 0,
      mapRenders: 1200,
      mapErrors: []
    });
  }
  if (kind === 'picks') r.elapsedMs = 30_000;
  if (kind === 'picks')
    for (const row of r.rows) {
      const pk = pins.picks[row.i];
      row.got = pk.target;
      row.gotCoordinates = [pk.lon, pk.lat];
    }
  if (kind === 'farside') r.controlMethod = 'original-sample-v1';
  if (kind === 'farside')
    for (const stop of r.stops) {
      stop.discs.nearProbes = 50;
      stop.discs.nearReturned = 50;
      stop.discs.nearPixelsOff = 500;
      stop.discs.nearPixelsOn = 500;
      stop.arcs.nearPixelsOn = 500;
      stop.arcs.nearPixelsOff = 500;
      stop.labels.nearInView = 1;
      stop.labels.nearPixels = 20;
    }
  return r;
}
const suite = () =>
  ['orbit', 'picks', 'farside', 'labels'].flatMap((kind, index) =>
    Array.from({ length: index ? 3 : 5 }, (_, i) => sample(kind, i + 1))
  );
test('a complete synthetic suite is explicitly a test and reconciles all raw iterations', () => {
  const r = assessSuite(suite(), pins);
  assert.equal(r.status, 'met');
  assert.equal(r.fps, 40);
  assert.equal(r.kind, 'synthetic-test');
});
test('missing, relabelled, fabricated, replayed and unpinned evidence cannot score', () => {
  for (const change of [
    (r) => r.splice(0),
    (r) => r.pop(),
    (r) => {
      r[0].state.webglRenderer = 'ANGLE Apple M3 Metal';
    },
    (r) => {
      r[0].intervals = [];
    },
    (r) => {
      r[0].fpsP50 = 144;
    },
    (r) => {
      r[0].state.sample.sha256 = '0'.repeat(64);
    },
    (r) => {
      r[5].listSha256 = '0'.repeat(64);
    },
    (r) => {
      r[5].rows.pop();
    },
    (r) => {
      r[5].correct = 999;
    },
    (r) => {
      r[8].controlMethod = 'test-only-unapproved';
    },
    (r) => {
      r[8].stops.pop();
    },
    (r) => {
      r[8].stops[0].discs.nearProbes = 0;
    },
    (r) => {
      r[11].cameras = [];
    },
    (r) => {
      r[0].host.phone.referenceHash = '0'.repeat(64);
    },
    (r) => {
      r[1] = r[0];
    }
  ]) {
    const rows = suite();
    change(rows);
    assert.throws(() => assessSuite(rows, pins));
  }
});
test('a complete under-threshold suite is measured evidence', () => {
  const rows = suite();
  for (const r of rows.slice(0, 3))
    Object.assign(r, {
      intervals: Array(600).fill(50),
      frames: 601,
      fpsP50: 20,
      mapRenders: 600,
      intervalMs: { min: 50, max: 50, p5: 50, p50: 50, p95: 50, p99: 50 },
      intervalsOver33ms: 600
    });
  const result = assessSuite(rows, pins);
  assert.equal(result.status, 'missed');
  assert.equal(result.fps, 20);
});

test('both normal summary entry points refuse a synthetic capture as physical evidence', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'phone-suite-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lab = path.join(root, 'lab/p1-render');
  for (const name of ['tools', 'sample', 'results']) mkdirSync(path.join(lab, name), { recursive: true });
  mkdirSync(path.join(root, 'docs/perf'), { recursive: true });
  for (const file of [
    'tools/phone-suite.mjs',
    'tools/phone.mjs',
    'tools/summarise.mjs',
    'run.sh',
    'picks.json',
    'sample/pinned.json',
    'package.json'
  ]) {
    copyFileSync(new URL('../' + file, import.meta.url), path.join(lab, file));
  }
  const note = '## Reference Android\nTest phone\n',
    prereg =
      '## 11. Amendments\n<!-- phone reference and prospective prior -->\n```json\n' +
      JSON.stringify(pins.reference) +
      '\n```\n';
  writeFileSync(path.join(root, 'docs/perf/devices.md'), note);
  writeFileSync(path.join(lab, 'prereg.md'), prereg);
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z' }
    });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'synthetic test');
  const source = git('rev-parse', 'HEAD').trim();
  const summary = () => spawnSync(process.execPath, ['tools/summarise.mjs', 'phone'], { cwd: lab, encoding: 'utf8' });
  assert.equal(summary().status, 2);
  const rows = suite();
  for (const r of rows) {
    r.host.phone.source = source;
    r.state.pageCommit = source;
    r.host.phone.referenceHash = createHash('sha256')
      .update(prereg + note)
      .digest('hex');
    writeFileSync(
      path.join(lab, 'results', r.host.phone.label + '-' + r.host.phone.run + '.json'),
      JSON.stringify(r)
    );
  }
  const commands = [summary, () => spawnSync('bash', ['run.sh', 'phone'], { cwd: lab, encoding: 'utf8' })];
  const verify = (exit, status, scope) => {
    for (const cmd of commands) {
      const out = cmd();
      assert.equal(out.status, exit, out.stderr);
      const result = JSON.parse(out.stdout);
      assert.equal(result.status, status);
      assert.equal(result.scope ?? result.physicalDevice, scope);
    }
  };
  verify(2, 'met', 'synthetic test only');
  // Exercise the operator-declared exit codes only inside this disposable test repository.
  const declared = prereg.replace('"kind":"synthetic-test"', '"kind":"physical-android"');
  writeFileSync(path.join(lab, 'prereg.md'), declared);
  git('add', 'lab/p1-render/prereg.md');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'test-only declaration'
  );
  const build = git('rev-parse', 'HEAD').trim();
  const save = (r) =>
    writeFileSync(
      path.join(lab, 'results', r.host.phone.label + '-' + r.host.phone.run + '.json'),
      JSON.stringify(r)
    );
  for (const r of rows) {
    r.host.phone.source = r.state.pageCommit = build;
    r.host.phone.referenceHash = createHash('sha256')
      .update(declared + note)
      .digest('hex');
    save(r);
  }
  verify(0, 'met', 'operator declaration');
  const far = rows[8],
    d = far.stops[0].discs;
  d.nearReturned = d.nearPixelsOn = d.nearPixelsOff = 0;
  far.stops[0].controlFailures = ['discs: near picks under 45 of 50'];
  far.controlFailures = 1;
  save(far);
  verify(1, 'missed', 'operator declaration');
  d.nearProbes = 0;
  far.stops[0].controlFailures = [];
  far.controlFailures = 0;
  save(far);
  verify(2, 'incomplete', 'operator declaration');
});
test('a saved void may be superseded while a scored miss cannot be replaced', () => {
  const rows = suite(),
    retry = structuredClone(rows[0]);
  rows[0].host.phone.saver = 'on';
  retry.host.phone.capture = retry.state.params.phoneCapture = 'e'.repeat(32);
  retry.host.phone.run = retry.state.params.run = '1b';
  retry.host.phone.start = new Date(Date.parse(rows[0].receivedUtc) + 1000).toISOString();
  retry.state.dateUtc = retry.receivedUtc = new Date(Date.parse(retry.host.phone.start) + 65_000).toISOString();
  for (const r of rows.slice(1, 5)) {
    r.host.phone.start = new Date(Date.parse(r.host.phone.start) + 120_000).toISOString();
    r.state.dateUtc = r.receivedUtc = new Date(Date.parse(r.receivedUtc) + 120_000).toISOString();
  }
  assert.equal(assessSuite([...rows, retry], pins).voids.length, 1);
  rows[0].host.phone.saver = 'off';
  assert.throws(() => assessSuite([...rows, retry], pins));
});

test('complete picking, far-side and label misses remain scored measurements', () => {
  const rows = suite();
  const picking = rows[5];
  for (const row of picking.rows.slice(0, 11)) {
    Object.assign(row, { got: null, gotCoordinates: null, correct: false });
  }
  picking.correct = 989;
  picking.misses = picking.rows.slice(0, 11);
  const far = rows[8];
  far.stops[0].discs.nearReturned = 44;
  far.stops[0].controlFailures = ['discs: near picks under 45 of 50'];
  far.controlFailures = 1;
  const label = rows[11];
  label.cameras[0].returned = 0;
  label.cameras[0].returnedShare = 0;
  label.cameras[0].failures = ['under 99% of the test labels returned'];
  label.failures = 1;
  const scored = assessSuite(rows, pins);
  assert.equal(scored.status, 'missed');
  assert.deepEqual(scored.criteria, { c2: true, c3: false, c4: false, c5: false });
});

test('C4 keeps a measured 0/50 miss separate from an unmeasured 0/0 control', () => {
  const rows = suite(),
    far = rows[8];
  const first = far.stops[0];
  Object.assign(first.discs, { nearReturned: 0, nearPixelsOn: 0, nearPixelsOff: 0 });
  first.controlFailures = ['discs: near picks under 45 of 50'];
  far.controlFailures = 1;
  const measured = assessSuite(rows, pins);
  assert.equal(measured.status, 'missed');
  assert.equal(measured.criteria.c4, false);
  const other = far.stops[1];
  Object.assign(other.discs, { nearProbes: 0, nearReturned: 0, nearPixelsOn: 0, nearPixelsOff: 0 });
  Object.assign(other.labels, { nearInView: 0, nearPixels: 0 });
  const partial = assessSuite(rows, pins);
  assert.equal(partial.status, 'incomplete');
  assert.deepEqual(partial.criteria, { c2: true, c3: true, c4: false, c5: null });
  assert.ok(partial.gaps.some((s) => s.includes('0/50 near disc probes')));
  assert.ok(partial.misses.some((s) => s.includes('0/50 near disc picks')));
  first.discs.nearProbes = first.discs.nearReturned = 43;
  first.controlFailures = [];
  far.controlFailures = 0;
  const incomplete = assessSuite(rows, pins);
  assert.equal(incomplete.criteria.c4, null);
  assert.deepEqual(incomplete.misses, []);
  other.discs.hiddenPixelsOn = 1;
  other.violations = ['disc pixels'];
  far.violations = 1;
  assert.equal(assessSuite(rows, pins).criteria.c4, false);
});

test('the phone receipt keeps declared experiment fields and drops unrelated browser text', async () => {
  const { phoneReceipt, phoneObservation, matchesShot } = await import('./phone-receipt.mjs');
  const rows = suite();
  for (const r of rows) {
    Object.assign(r, { other: 'test-only marker', detail: 'test-only marker' });
    Object.assign(r.state, { url: 'test-only marker', extra: 'test-only marker' });
    Object.assign(r.state.params, { other: 'test-only marker' });
    r.host.phone.extra = 'test-only marker';
    if (r.rows) r.rows[0].extra = 'test-only marker';
  }
  const projected = rows.map((r) => phoneReceipt(phoneObservation(r), r.host.phone, r.receivedUtc));
  const reported = { ...rows[0], mapErrors: ['tile fetch failed: https://tiles.example.invalid/test-only'] };
  assert.deepEqual(phoneObservation(phoneObservation(reported)).mapErrors, ['resource loading failed']);
  assert.ok(!JSON.stringify(projected).includes('test-only marker'));
  assert.equal(assessSuite(projected, pins).status, 'met');
  const req = rows[8].host.phone;
  const name = 'farside-phone-c4-1-orbit--135_0-' + req.capture;
  assert.equal(matchesShot(req, name), true);
  assert.equal(matchesShot(req, name.replace('orbit', 'elsewhere')), false);
  assert.equal(matchesShot(rows[0].host.phone, name), false);
  assert.equal(matchesShot(req, name.replace(req.capture, 'e'.repeat(32))), false);
  assert.equal(
    matchesShot(rows[11].host.phone, 'labels-phone-c5-1-z10.5-beneath-' + rows[11].host.phone.capture),
    true
  );
});
