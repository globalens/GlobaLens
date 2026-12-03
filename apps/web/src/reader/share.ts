/** The edition builder writes an immutable pointer beside its search index. Legacy
 * feeds still share the camera, hour and source language through the normal live pointer. */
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
