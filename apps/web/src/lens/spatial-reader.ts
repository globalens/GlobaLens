import type { LensCap } from "@globalens/lens/cap";
import { selectPointRows, type SpatialColumns, type SpatialSelection } from "@globalens/lens/selection";
import type { WorkerReply, WorkerRequest } from "./spatial-protocol";

interface Pending {
  resolve(value: SpatialSelection[]): void;
  reject(reason: unknown): void;
}

const MIN_WORKER_ROWS = 32_768;

/** Cold selections proceed locally while a mounted reader prepares its worker copy. */
export class SpatialReader {
  readonly #open: () => Worker;
  readonly #pending = new Map<number, Pending>();
  #worker: Worker | null = null;
  #columns: readonly SpatialColumns[] = [];
  #version = 0;
  #ready = 0;
  #nextId = 0;
  #disabled = false;
  #registration: ReturnType<typeof setTimeout> | undefined;

  constructor(open = () => new Worker(new URL("./spatial.worker.ts", import.meta.url), { type: "module" })) {
    this.#open = open;
  }

  close() {
    clearTimeout(this.#registration);
    this.#worker?.terminate();
    this.#worker = null;
    this.#columns = [];
    this.#ready = 0;
    for (const request of this.#pending.values()) request.reject(new Error("Lens worker closed"));
    this.#pending.clear();
  }

  #failed = () => {
    this.#disabled = true;
    this.close();
  };

  #register(columns: readonly SpatialColumns[]) {
    clearTimeout(this.#registration);
    this.#columns = columns;
    this.#ready = 0;
    const version = ++this.#version;
    this.#registration = setTimeout(() => {
      try {
        const worker = this.#worker ??= this.#open();
        worker.onerror = this.#failed;
        worker.onmessageerror = this.#failed;
        worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
          if (data.type === "ready") {
            if (data.version === this.#version) this.#ready = data.version;
          } else {
            this.#pending.get(data.id)?.resolve(data.selections);
          }
        };
        worker.postMessage({ type:"window", version, columns } satisfies WorkerRequest);
      } catch {
        this.#failed();
      }
    }, 0);
  }

  async select(columns: readonly SpatialColumns[], cap: LensCap, language: number | null, signal: AbortSignal) {
    signal.throwIfAborted();
    const local = () => columns.map(part => selectPointRows(part, cap, language));
    const rows = columns.reduce((sum, part) => sum + part.iv.length, 0);
    if (this.#disabled) return local();
    if (rows < MIN_WORKER_ROWS) {
      if (this.#columns.length) this.close();
      return local();
    }
    const changed = columns.length !== this.#columns.length || columns.some((part, i) => {
      const prior = this.#columns[i];
      return !prior || part.vectors !== prior.vectors || part.iv !== prior.iv
        || part.lang !== prior.lang || part.cell !== prior.cell;
    });
    if (changed) this.#register(columns);
    if (!this.#worker || this.#ready !== this.#version) return local();

    const worker = this.#worker;
    const id = ++this.#nextId;
    try {
      return await new Promise<SpatialSelection[]>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(deadline);
          signal.removeEventListener("abort", abort);
          this.#pending.delete(id);
        };
        const abort = () => { cleanup(); reject(signal.reason); };
        const deadline = setTimeout(this.#failed, 1000);
        this.#pending.set(id, {
          resolve(value) { cleanup(); resolve(value); },
          reject(reason) { cleanup(); reject(reason); },
        });
        signal.addEventListener("abort", abort, { once: true });
        try {
          worker.postMessage({ type:"select", version:this.#version, id, cap, language } satisfies WorkerRequest);
        } catch {
          this.#failed();
        }
      });
    } catch {
      signal.throwIfAborted();
      return local();
    }
  }
}
