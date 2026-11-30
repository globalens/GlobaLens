// Capture stays on USB loopback. Git supplies the device-specific prior and all input identities.
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessSuite, checkConditions, modes, requireThat } from './phone-suite.mjs';

const here = fileURLToPath(new URL('../', import.meta.url));
const results = path.join(here, 'results');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: here, encoding: 'utf8' }).trim();
const read = (source, name) => execFileSync('git', ['show', source + ':' + name], { cwd: here });
const marker = '<!-- phone reference and prospective prior -->';
const sha = /^[a-f0-9]{40}$/;

function inputs(source) {
  requireThat(
    sha.test(source) && git('rev-parse', '--verify', source + '^{commit}') === source,
    'unknown capture commit'
  );
  const prereg = read(source, 'lab/p1-render/prereg.md');
  const devices = read(source, 'docs/perf/devices.md');
  const json = prereg
    .toString()
    .split('## 11. Amendments')[1]
    ?.split(marker)[1]
    ?.match(/^\s*```json\s+([\s\S]*?)\s*```/);
  const reference = json && JSON.parse(json[1]);
  requireThat(
    ['physical-android', 'synthetic-test'].includes(reference?.kind) &&
      ['model', 'soc', 'android', 'chromeChannel'].every(
        (k) => typeof reference[k] === 'string' && reference[k].trim().length > 0
      ) &&
      [reference.ramGiB, reference.nativeDpr, reference.priorFps, reference.maxRefreshHz].every(
        (n) => Number.isFinite(n) && n > 0
      ) &&
      Number.isFinite(reference.probability) &&
      reference.probability >= 0 &&
      reference.probability <= 1 &&
      Array.isArray(reference.resolution) &&
      reference.resolution.length === 2 &&
      reference.resolution.every((n) => Number.isSafeInteger(n) && n > 0),
    'name the physical phone and commit its prior in prereg §11 first'
  );
  const section = devices.toString().split('## Reference Android')[1]?.split('\n## ')[0];
  requireThat(
    section?.includes(reference.model) && !section.includes('**Not chosen.**'),
    'device note must name the same reference phone'
  );
  const pkg = JSON.parse(read(source, 'lab/p1-render/package.json')).dependencies;
  const versions = { maplibre: pkg['maplibre-gl'], deck: pkg['@deck.gl/core'], flechette: pkg['@uwdata/flechette'] };
  const pin = JSON.parse(read(source, 'lab/p1-render/sample/pinned.json'));
  const list = read(source, 'lab/p1-render/picks.json'),
    { picks, sampleSha256 } = JSON.parse(list);
  requireThat(sampleSha256 === pin.sha256 && picks.length === 1000, 'pinned sample and picks disagree');
  return {
    source,
    reference,
    referenceHash: hash(Buffer.concat([prereg, devices])),
    priorTime: Date.parse(git('show', '-s', '--format=%cI', source)),
    versions,
    sampleHash: pin.sha256,
    picksHash: hash(list),
    picks
  };
}

function listRecords() {
  return readdirSync(results)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const body = JSON.parse(readFileSync(path.join(results, f)));
      return { name: f, body };
    })
    .filter(
      ({ name, body }) =>
        name.includes('phone-c') ||
        body.host?.phone ||
        (body.state?.params ?? body.params)?.label?.startsWith('phone')
    );
}

export function summarisePhone(source) {
  try {
    let rows = listRecords();
    requireThat(rows.length, 'no captured runs');
    const builds = new Set(rows.map(({ body }) => body.host?.phone?.source));
    if (source) rows = rows.filter(({ body }) => !body.host?.phone || body.host.phone.source === source);
    else {
      requireThat(builds.size === 1, 'select one phone build by its full source commit');
      [source] = builds;
    }
    const r = assessSuite(
      rows.map(({ body }) => body),
      inputs(source)
    );
    if (r.kind === 'synthetic-test') {
      console.log(JSON.stringify({ scope: 'synthetic test only', source, ...r }, null, 2));
      console.error('Physical Android evidence is still missing');
      return 2;
    }
    console.log(JSON.stringify({ physicalDevice: 'operator declaration', source, ...r }, null, 2));
    if (r.departures.length) {
      console.error('Documented condition departures require operator review');
      return 2;
    }
    if (r.status === 'incomplete') {
      console.error('Phone control coverage is incomplete; review the reported gaps and measured misses');
      return 2;
    }
    return r.status === 'met' ? 0 : 1;
  } catch (e) {
    console.error('Phone evidence incomplete or invalid: ' + e.message);
    return 2;
  }
}

function capture([code, run, conditionsFile, ...extra]) {
  requireThat(
    !extra.length &&
      Object.hasOwn(modes, code) &&
      /^[1-5][b-z]?$/.test(run) &&
      (code === 'c2' || Number(run[0]) <= 3) &&
      conditionsFile,
    'usage: ./run.sh phone capture c2|c3|c4|c5 RUN CONDITIONS.json'
  );
  const source = git('rev-parse', 'HEAD'),
    pins = inputs(source);
  requireThat(pins.reference.kind === 'physical-android', 'capture requires the named physical phone');
  const changes = git(
    'status',
    '--porcelain',
    '--',
    'src',
    'index.html',
    'build.mjs',
    'run.sh',
    'serve.mjs',
    'tools',
    'prereg.md',
    'sample/pinned.json',
    'picks.json',
    'package.json',
    'package-lock.json',
    '../../docs/perf/devices.md'
  );
  requireThat(!changes, 'commit the capture code and prior before measuring');
  requireThat(
    hash(readFileSync(path.join(here, 'data/sample-300k.arrow'))) === pins.sampleHash,
    'sample differs from pinned Arrow input'
  );
  const c = JSON.parse(readFileSync(conditionsFile));
  checkConditions(c);
  requireThat(c.physicalReferenceInHand === true, 'operator must confirm the named physical reference for this run');
  for (const k of ['oneTab', 'freshProfile', 'devToolsClosed', 'otherAppsClosed'])
    requireThat(typeof c[k] === 'boolean', 'record the actual browser conditions');
  const label = 'phone-' + code;
  const previous = listRecords().filter(
    ({ body }) =>
      body.host?.phone?.source === source && body.host.phone.label === label && body.host.phone.run === run
  );
  requireThat(!previous.length, 'this slot and attempt already has a receipt; retain it');
  execFileSync(process.execPath, ['build.mjs'], { cwd: here, stdio: 'inherit' });
  const port = Number(process.env.SPIKE_PORT || 5173);
  requireThat(Number.isInteger(port) && port > 0 && port < 65536, 'invalid SPIKE_PORT');
  const capture = randomBytes(16).toString('hex');
  const phone = {
    source,
    referenceHash: pins.referenceHash,
    sampleHash: pins.sampleHash,
    picksHash: pins.picksHash,
    capture,
    label,
    run,
    model: pins.reference.model,
    physicalReferenceInHand: true,
    start: new Date().toISOString()
  };
  // Keep unrelated fields (including any serial, name or account information) out of the receipt.
  for (const key of [
    'power',
    'batteryPercent',
    'temperatureC',
    'saver',
    'chromeVersion',
    'chromeChannel',
    'android',
    'freshProfile',
    'oneTab',
    'devToolsClosed',
    'otherAppsClosed'
  ])
    phone[key] = c[key];
  const temp = mkdtempSync(path.join(tmpdir(), 'globalens-phone-'));
  try {
    const declaration = path.join(temp, 'run.json');
    writeFileSync(declaration, JSON.stringify({ phone }), { mode: 0o600 });
    const query = new URLSearchParams({ mode: modes[code], n: '100000', label, run, phoneCapture: capture });
    console.log('On the physical phone, open http://127.0.0.1:' + port + '/?' + query);
    const proc = spawnSync(process.execPath, ['serve.mjs', '--port', String(port), '--phone-state', declaration], {
      cwd: here,
      stdio: 'inherit'
    });
    requireThat(proc.status === 0, 'phone collector stopped before successful capture');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, ...args] = process.argv.slice(2);
  try {
    if (action === 'capture') capture(args);
    else if (!action || action === 'check') process.exitCode = summarisePhone(args[0]);
    else throw new Error('see lab/p1-render/phone.md; use phone check or phone capture');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
