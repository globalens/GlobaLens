import {prepareReadout} from "@globalens/lens/readout";
import type {MeterRequest, MeterReply} from "./meter-protocol";

let read: ReturnType<typeof prepareReadout>;
self.onmessage = ({data}: MessageEvent<MeterRequest>) => {
  if (data.type === "prepare") {
    read = prepareReadout(data.columns);
    self.postMessage({type:"ready"} satisfies MeterReply);
  } else {
    self.postMessage({type:"result", id:data.id, counts:read(data.cap,data.language)} satisfies MeterReply);
  }
};
