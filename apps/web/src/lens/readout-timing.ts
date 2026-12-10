/** Nearest-rank p95 of recent changed camera samples. Idle map frames never enter it. */
export class ReadoutTiming {
  readonly #samples: number[] = [];
  add(milliseconds: number) {
    if (this.#samples.length === 120) this.#samples.shift();
    this.#samples.push(milliseconds);
  }
  stats() {
    if (!this.#samples.length) return null;
    const sorted = [...this.#samples].sort((a,b) => a - b);
    return {count:sorted.length, p95:sorted[Math.ceil(sorted.length * .95) - 1] as number, last:this.#samples.at(-1) as number};
  }
}
