import {createLensCap} from "@globalens/lens/cap";
import {prepareIndexedReadout, prepareReadout, type LensReadout, type ReadoutColumns, type ReadoutIndex} from "@globalens/lens/readout";
import {EARTH_RADIUS_KM} from "../globe/geometry";
import type {CameraSample} from "../globe/interactive-map";

/** Where the outlet index was built: on the page for a small window, else in the worker,
 * or on the page after the worker failed or missed its deadline. */
export type Prepared = "page" | "worker" | "fallback";
type Present = (counts:LensReadout, start:number | null, prepared:Prepared) => void;

/** Windows of at least this many rows prepare their outlet index in a worker. */
export const WORKER_ROWS = 32_768;
/** A worker that has not answered by then is replaced by preparation on the page. */
export const WORKER_DEADLINE_MS = 3000;

/** Prepare a large window off the UI thread once. A camera sample then commits its
 * numeric reading before MapLibre can occupy the main thread with the next frame. */
export class LiveMeter {
  readonly #present: Present;
  #worker: Worker | null = null;
  #query: ReturnType<typeof prepareReadout> | null = null;
  #latest: {camera:CameraSample; language:number | null; start:number | null} | null = null;
  #deadline: ReturnType<typeof setTimeout> | undefined;
  #prepared: Prepared = "page";

  constructor(columns:readonly ReadoutColumns[], present:Present,
    open = () => new Worker(new URL("./meter.worker.ts",import.meta.url), {type:"module"})) {
    this.#present = present;
    const rows = columns.reduce((total,part) => total + part.lang.length, 0);
    if (rows < WORKER_ROWS) {
      this.#query = prepareReadout(columns);
      return;
    }
    const ready = (query:ReturnType<typeof prepareReadout>, prepared:Prepared) => {
      clearTimeout(this.#deadline);
      this.#worker?.terminate();
      this.#worker = null;
      this.#query = query;
      this.#prepared = prepared;
      // A sample taken before the index existed waited for preparation, not for the count.
      // Publish it untimed so the p95 measures camera turns only.
      if (this.#latest) this.#latest = {...this.#latest, start:null};
      this.#publish();
    };
    const fallback = () => ready(prepareReadout(columns), "fallback");
    try {
      const worker = this.#worker = open();
      worker.onmessage = ({data}: MessageEvent<ReadoutIndex>) => {
        if (worker !== this.#worker) return;
        try {
          ready(prepareIndexedReadout(columns,data), "worker");
        } catch {
          fallback();
        }
      };
      worker.onerror = worker.onmessageerror = () => {
        if (worker === this.#worker) fallback();
      };
      this.#deadline = setTimeout(fallback,WORKER_DEADLINE_MS);
      worker.postMessage(columns.map(part => part.outlet));
    } catch {
      fallback();
    }
  }

  #publish() {
    if (!this.#latest || !this.#query) return;
    const {camera,language,start} = this.#latest;
    const cap = createLensCap(camera.longitude,camera.latitude,camera.radiusKm / EARTH_RADIUS_KM);
    this.#present(this.#query(cap,language),start,this.#prepared);
  }

  read(camera:CameraSample, language:number | null, start:number | null) {
    const previous = this.#latest;
    if (previous && previous.language === language && previous.camera.latitude === camera.latitude &&
        previous.camera.longitude === camera.longitude && previous.camera.radiusKm === camera.radiusKm) return;
    this.#latest = {camera, language, start};
    this.#publish();
  }

  close() {
    clearTimeout(this.#deadline);
    this.#worker?.terminate();
    this.#worker = null;
    this.#latest = null;
    this.#query = null;
  }
}
