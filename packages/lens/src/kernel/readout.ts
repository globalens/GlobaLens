import type { LensCap } from "./cap";

export interface ReadoutColumns {
  vectors: Float32Array;
  lang: Uint8Array;
  outlet: Uint32Array;
}

export interface LensReadout {
  reports: number;
  outlets: number;
  languages: number;
}

// points/1 stores the first four SHA-256 bytes of the UTF-8 outlet domain.
const EMPTY_DOMAIN = 0xe3b0c442;
const UNKNOWN_LANGUAGE = 255;

/** Register one immutable point window. The returned reader uses the same inclusive rim as containsRow. */
export function prepareReadout(columns: readonly ReadoutColumns[]) {
  const domains = new Map<number, number>();
  const parts = columns.map(({ vectors, lang, outlet }) => {
    if (vectors.length !== 3 * lang.length || outlet.length !== lang.length) {
      throw new RangeError("Unequal readout column lengths");
    }
    // Compact the domain IDs once across all shards. Zero means the domain is absent.
    const slots = new Uint32Array(outlet.length);
    for (let row = 0; row < outlet.length; row++) {
      const hash = outlet[row] as number;
      if (hash === EMPTY_DOMAIN) continue;
      let slot = domains.get(hash);
      if (slot === undefined) {
        slot = domains.size + 1;
        domains.set(hash, slot);
      }
      slots[row] = slot;
    }
    return { vectors, lang, slots };
  });
  const seenOutlets = new Uint8Array(domains.size + 1);
  const seenLanguages = new Uint8Array(256);
  return (cap: LensCap, language: number | null): LensReadout => {
    seenOutlets.fill(0);
    seenLanguages.fill(0);
    seenOutlets[0] = 1;
    seenLanguages[UNKNOWN_LANGUAGE] = 1;
    let reports = 0, outlets = 0, languages = 0;
    const [cx, cy, cz] = cap.center;
    for (const { vectors, lang, slots } of parts) {
      for (let row = 0; row < lang.length; row++) {
        const source = lang[row] as number;
        if (language !== null && source !== language) continue;
        const offset = 3 * row;
        const dx = (vectors[offset] as number) - cx;
        const dy = (vectors[offset + 1] as number) - cy;
        const dz = (vectors[offset + 2] as number) - cz;
        if (!(dx * dx + dy * dy + dz * dz <= cap.chordSquared)) continue;
        reports++;
        const slot = slots[row] as number;
        if (!seenOutlets[slot]) {
          seenOutlets[slot] = 1;
          outlets++;
        }
        if (!seenLanguages[source]) {
          seenLanguages[source] = 1;
          languages++;
        }
      }
    }
    return { reports, outlets, languages };
  };
}
