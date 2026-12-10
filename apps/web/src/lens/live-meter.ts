import {createLensCap, type LensCap} from "@globalens/lens/cap";
import {prepareReadout, type LensReadout, type ReadoutColumns} from "@globalens/lens/readout";
import {EARTH_RADIUS_KM} from "../globe/geometry";
import type {CameraSample} from "../globe/interactive-map";
import type {MeterRequest, MeterReply} from "./meter-protocol";

interface Reading {
  id:number;
  camera:CameraSample;
  cap:LensCap;
  language:number | null;
  start:number | null;
}

type Present = (counts:LensReadout, start:number | null) => void;

/** Only one read is in flight. A late reply never overwrites a newer camera or filter. */
export class LiveMeter {
  readonly #columns: readonly ReadoutColumns[];
  readonly #present: Present;
  #worker: Worker | null = null;
  #local: ReturnType<typeof prepareReadout> | undefined;
  #ready = false;
  #pending = false;
  #latest: Reading | null = null;

  constructor(columns:readonly ReadoutColumns[], present:Present) {
    this.#columns = columns;
    this.#present = present;
    const rows = columns.reduce((total,part) => total + part.lang.length, 0);
    if (rows < 32_768) {
      this.#useLocal();
      return;
    }
    try {
      const worker = this.#worker = new Worker(new URL("./meter.worker.ts",import.meta.url), {type:"module"});
      worker.onmessage = ({data}:MessageEvent<MeterReply>) => {
        if (data.type === "ready") {
          this.#ready = true;
        } else {
          this.#pending = false;
          if (data.id === this.#latest?.id) {
            this.#present(data.counts,this.#latest.start);
            return;
          }
        }
        this.#dispatch();
      };
      worker.onerror = worker.onmessageerror = () => this.#useLocal();
      worker.postMessage({type:"prepare", columns} satisfies MeterRequest);
    } catch {
      this.#useLocal();
    }
  }

  #useLocal() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#local = prepareReadout(this.#columns);
    this.#pending = false;
    this.#ready = true;
    this.#dispatch();
  }

  #dispatch() {
    const reading = this.#latest;
    if (!reading || !this.#ready || this.#pending) return;
    if (this.#local) {
      this.#present(this.#local(reading.cap,reading.language), reading.start);
    } else if (this.#worker) {
      this.#pending = true;
      try {
        this.#worker.postMessage({type:"read", id:reading.id, cap:reading.cap, language:reading.language} satisfies MeterRequest);
      } catch {
        this.#useLocal();
      }
    }
  }

  read(camera:CameraSample, language:number | null, start:number | null) {
    const previous = this.#latest;
    if (previous && previous.language === language && previous.camera.latitude === camera.latitude &&
        previous.camera.longitude === camera.longitude && previous.camera.radiusKm === camera.radiusKm) return;
    this.#latest = {camera, language, start, id:(previous?.id ?? 0) + 1,
      cap:createLensCap(camera.longitude,camera.latitude,camera.radiusKm / EARTH_RADIUS_KM)};
    this.#dispatch();
  }

  close() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#latest = null;
    this.#ready = false;
  }
}
