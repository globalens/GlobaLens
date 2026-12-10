import type {LensCap} from "@globalens/lens/cap";
import type {LensReadout, ReadoutColumns} from "@globalens/lens/readout";

export type MeterRequest =
  | {type:"prepare"; columns:readonly ReadoutColumns[]}
  | {type:"read"; cap:LensCap; language:number | null; id:number};
export type MeterReply = {type:"ready"} | {type:"result"; id:number; counts:LensReadout};
