# Physical Android render capture

## Before the first measurement

Choose a borrowed or owned mid-range Android and record its model in
`docs/perf/devices.md`. Replace the pending JSON in prereg §11 with the
operator's declaration and prospective C2 estimate. Commit both before the
first measurement. Record the current display resolution in portrait physical
pixels and the maximum refresh rate for the selected display mode. The fields
below are a **format example only**. Replace every example value with the named
device's observations and a prospective estimate.

```json
{"kind":"physical-android","model":"Model from Settings","soc":"Chip model","ramGiB":6,
 "android":"Android version","chromeChannel":"stable","resolution":[1080,2400],
 "nativeDpr":2.625,"maxRefreshHz":120,"priorFps":35,"probability":0.75}
```

Build the pinned packages with `./run.sh build` from this directory. Restore the
sample or run `./run.sh sample` before using the phone. The latter fetches 576
GDELT archives. Each capture checks the Arrow file against `sample/pinned.json`
and uses the committed pick list. The local collector never contacts a provider.
The phone's browser must be able to load the preregistered OpenFreeMap style,
tiles and fonts.

Enable developer options and USB debugging on the unlocked phone. Connect it to
the trusted computer with a data cable, accept that computer's RSA prompt on
the phone and use Android SDK Platform Tools to run `adb reverse tcp:5173 tcp:5173`.
Open Chrome on the phone in portrait in a fresh profile with one tab. Close
DevTools and other apps, use the phone's own display scale and turn battery
saver off. Keep device serials, accounts, owner names and raw ADB dumps out of
the repository. [Chrome USB setup](https://developer.chrome.com/docs/devtools/remote-debugging/) · [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools)

## Capture and check

Before each run, record the actual battery percentage, battery temperature in
degrees Celsius, power source (`usb`, `battery` or `mains`), saver state,
browser and Android versions and conditions in a local JSON file outside the
checkout. Confirm `physicalReferenceInHand` only when using the named handset.
The collector copies only the fields listed here.

```json
{"physicalReferenceInHand":true,"power":"usb","batteryPercent":80,"temperatureC":29,
 "saver":"off","chromeVersion":"150.0.0.0","chromeChannel":"stable","android":"13",
 "freshProfile":true,"oneTab":true,"devToolsClosed":true,"otherAppsClosed":true}
```

```sh
./run.sh phone capture c2 1 /path/to/conditions.json
```

Open the printed loopback URL on the phone after the host reports that the
collector is listening. Keep the tab visible and focused. Wait for **Saved on
the host** and the result filename. This runs one warm-up lap and one timed lap
for C2. Each capture gets a fresh token and stops after saving its matching JSON.
Leave at least 60 seconds after each C2 capture before starting the next.

| Criterion | Runs | Evidence |
|---|---:|---|
| C2 orbit | 1–5 | 100,000 discs at native DPR, five 30-second timed laps |
| C3 picks | 1–3 | All 1,000 pinned targets and separate empty-space probes per run |
| C4 far side | 1–3 | The original 24 camera stops with far-side and near-side controls |
| C5 labels | 1–3 | All five original cameras, projection and layer-order measurements |

The collector retains the declared device and browser fields, timing and camera
observations. The page and the saved receipt omit page addresses and raw error messages.
C4 and C5 send only the map canvas as a JPEG. The collector accepts its own
run token, criterion and camera names, and saves each frame once. An operator
can review the images locally before including them in a pull request.

Keep every result and supporting screenshot, including misses. The preregistration
specifies the void reasons. After a saved void, retry that slot with a suffix,
for example `1b`. A complete measurement below threshold belongs in the score.
If a run produces no receipt, report the interruption when reviewing the suite.
A displayed result alone does not establish successful receipt on the host.

Run `./run.sh phone` or `node tools/summarise.mjs phone` after capture. Both
check the prior and inputs at the captured Git commit, join each receipt to the
operator's recorded conditions, and recompute the phone criteria from raw
iterations. With multiple builds, select one deliberately using
`./run.sh phone check FULL_SOURCE_COMMIT`. Exit 0 means the complete measured
phone suite meets the numeric criteria. Exit 1 means a complete suite misses
at least one. Exit 2 flags missing or inconsistent evidence, a synthetic suite,
or recorded condition departures that need review. If one control has no eligible
targets, the summary names the camera and keeps any failures established by
other observations. A measured 0 of 50 near disc returns fails. With 0 attempts,
the near-disc pick result is unmeasured. The current checker uses the original
sample-based C4 method. Review reported browser-condition departures, voids,
screenshots and the desktop
controls before the renderer decision. The operator supplies physical-device
identity. WebGL and browser observations detect contradictions and do not
attest hardware. Remove the port mapping with `adb reverse --remove tcp:5173`
when finished.
