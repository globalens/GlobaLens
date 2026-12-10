export function editionKey(url:URL): string | null {
  const key = url.searchParams.get("edition");
  return key && /^[a-f0-9]{32}$/.test(key) ? key : null;
}
export function storyId(url:URL) {
  const match = /^(\d{1,10})\.(\d{1,10})$/.exec(url.searchParams.get("story") ?? "");
  if (!match) return null;
  const iv = Number(match[1]), key = Number(match[2]);
  return iv <= 0xffffffff && key <= 0xffffffff ? {iv,key} : null;
}


export function sharedPass(url:URL): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})\.([a-f0-9]{32})$/.exec(url.searchParams.get("pass") ?? "");
  return match ? "live/dt=" + match[1] + "/manifest/" + match[2] + ".json" : null;
}

export function passKey(manifest:string): string | null {
  const match = /^live\/dt=(\d{4}-\d{2}-\d{2})\/manifest\/([a-f0-9]{32})\.json$/.exec(manifest);
  return match ? match[1] + "." + match[2] : null;
}

export function frozenView(url:URL) {
  return editionKey(url) ?? sharedPass(url);
}

/** Store the visible newspaper and map selection using the public share-link fields. */
export function withReaderState(url:URL, drawer:"peek"|"half"|"full", story:{iv:number;key:number} | null) {
  const fields = {story:story ? story.iv + "." + story.key : null, drawer:drawer === "peek" ? null : drawer};
  for (const [key, value] of Object.entries(fields)) {
    // Avoid re-encoding unrelated parameters of the entry being left.
    if (url.searchParams.get(key) === value) continue;
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
}
