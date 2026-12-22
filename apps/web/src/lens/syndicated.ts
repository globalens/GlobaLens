export function articleUrl(url: URL | null): string | null {
  if (!url || url.pathname === "/") return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

export function headlineWords(text: string) {
  return text.slice(0, 768).normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Match masthead suffixes only when the outlet hostname and article slug verify them. */
export function syndicatedKey(row: {title:string;outlet:string;lang:number;t?:number}, url:URL | null) {
  if (!url || row.title.length > 768) return null;
  const parts = /^(.+) [-–—|] ([A-Za-z]+(?:[ -][A-Za-z]+){1,5})$/u.exec(row.title);
  if (!parts) return null;
  const host = url.hostname.replace(/^www\./,"");
  if (row.outlet.toLowerCase().replace(/^www\./,"") !== host) return null;
  const label = host.split(".")[0]?.replaceAll("-","");
  const masthead = (parts[2] as string).toLowerCase().split(/[ -]/);
  // The worldwide index has no publication minute, so require a dated path in its place.
  const knownEdition = row.t === undefined ? /^\/\d{4}\/\d{2}\/\d{2}\//.test(url.pathname)
    : masthead.some(word => /^(news|daily|weekly|press|post|tribune|sun|telegram|gazette|chronicle|journal|herald)$/.test(word));
  if (!knownEdition) return null;
  const last = masthead.at(-1) ?? "";
  // Masthead in full, or its leading initials followed by a whole word.
  if (last.length < 3 || (label !== masthead.join("") &&
      label !== masthead.slice(0,-1).map(word => word[0]).join("") + last)) return null;
  const headline = parts[1] as string;
  const words = headlineWords(headline);
  const slug = url.pathname.replace(/\/$/,"").split("/").at(-1) ?? "";
  if (words.length < 7 || slug !== words.join("-")) return null;
  return "syndicated:" + JSON.stringify([row.lang,row.t,url.pathname,url.search,headline]);
}
