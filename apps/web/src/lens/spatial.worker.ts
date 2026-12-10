import { selectPointRows, type SpatialColumns } from "@globalens/lens/selection";
import type { WorkerRequest, WorkerReply } from "./spatial-protocol";

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(reply: WorkerReply, transfers?: Transferable[]): void;
};
let version = 0;
let columns: readonly SpatialColumns[] = [];

worker.onmessage = ({ data }) => {
  if (data.type === "window") {
    version = data.version;
    columns = data.columns;
    worker.postMessage({ type:"ready", version });
    return;
  }
  if (data.version !== version) throw new Error("Lens window version mismatch");
  const selections = columns.map(part => selectPointRows(part, data.cap, data.language));
  const transfers = selections.flatMap(({ bands, cells }) => [bands.buffer as ArrayBuffer, cells.buffer as ArrayBuffer]);
  worker.postMessage({ type:"selection", id:data.id, selections }, transfers);
};
