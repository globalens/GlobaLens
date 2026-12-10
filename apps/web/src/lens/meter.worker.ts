import {indexReadoutOutlets} from "@globalens/lens/readout";

// The map retains its position and language buffers. Only outlet IDs go to the worker.
self.onmessage = ({data}: MessageEvent<Uint32Array[]>) => {
  const index = indexReadoutOutlets(data);
  const worker = self as unknown as {postMessage(value:typeof index, transfers:ArrayBuffer[]):void};
  worker.postMessage(index, index.slots.map(part => part.buffer as ArrayBuffer));
};
