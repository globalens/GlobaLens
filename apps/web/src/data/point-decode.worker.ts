import {decodePointShard} from "@globalens/lens/point-shard";
import {decodeUnitVectors} from "@globalens/lens/cap";
import type {DecodeReply} from "./point-decoder";

type Request = Parameters<typeof decodePointShard>;
const worker = self as unknown as {
  onmessage: ((event:MessageEvent<Request>) => void) | null;
  postMessage(result:DecodeReply, transfer:ArrayBuffer[]): void;
};
worker.onmessage = ({data:[bytes,ref]}) => {
  try {
    const data = decodePointShard(bytes,ref);
    const vectors = decodeUnitVectors(data.points.x,data.points.y,data.points.z);
    const buffers = new Set<ArrayBuffer>();
    for (const column of [...Object.values(data.points),...Object.values(data.areas),vectors]) {
      if (ArrayBuffer.isView(column) && column.buffer instanceof ArrayBuffer) buffers.add(column.buffer);
    }
    worker.postMessage({data,vectors},[...buffers]);
  } catch {
    worker.postMessage({error:true},[]);
  }
};
