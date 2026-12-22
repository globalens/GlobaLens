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

const list = (text: string) => new Set(text.split(" "));
// Words that publishers add to their own names.
const mediaWords = list("news newsradio newstalk powertalk radio talk tv fm am media online newspaper newspapers press post tribune " +
  "sun telegram telegraph gazette chronicle journal herald standard times mail echo mirror observer examiner courier dispatch " +
  "independent guardian argus review advertiser star reporter leader voice bulletin democrat record weekly daily today magazine " +
  "agency service network nbc nbc4 nbc5 nbc6 nbc10 abc cbs telemundo pilot noticias diario periódico diário jornal notizie " +
  "giornale quotidiano corriere oggi nouvelles nachrichten zeitung новости газета агентство");
// Section names, in the languages where they often stand behind a headline or in its place.
const sectionWords = list("news national nation world us local state regional politics elections government business economy " +
  "opinion sports sport entertainment lifestyle health international breaking latest top headlines home homepage articles listings " +
  "notizie ultima ora altre cronaca politica esteri mondo economia spettacolo musica arte cultura " +
  "politik ausland inland wirtschaft nachrichten panorama noticias internacional nacional portada inicio negócios " +
  "actualités actualité monde politique accueil новости політика світ суспільство політики мир политика экономика общество " +
  "zprávy domácí zahraničí komentáře správy სიახლეები ειδήσεις πολιτική العالم أخبار سياسة " +
  "國際 国际 政治 財經 财经 產經 社會 社会 生活 地方 科技 兩岸 證券 新聞 新闻 首頁 首页 全國 全国 全国ニュース 国際 経済 뉴스");
const joining = list("the and of in for a il la le lo el los las de del di da der die und et y e");
const divider = /\s*[|｜•·»]+\s*|\s+[-–—]+\s+|\s*::\s*|_+|-(?=\p{sc=Han}{2,8}$)/u;
const compact = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,"");

export interface Published { title: string; outlet: string; url: string | null }
interface Site { whole: string; labels: string[] }

/** The site's own addresses in plain letters. A name in a title is checked against them. */
function sitesOf({outlet, url}: Published): Site[] {
  const own = outlet.trim().toLowerCase().replace(/^www\./,"");
  if (!own) return [];
  const host = url && URL.canParse(url) ? new URL(url).hostname : "";
  return [own, ...(("." + host).endsWith("." + own) && host !== own ? [host.replace(/^www\./,"")] : [])]
    .map(name => ({whole:compact(name), labels:name.split(".").slice(0,-1).map(compact).filter(label => label.length > 2)}));
}

/** Whether a part of a title names the site or one of its sections. Null for anything else. */
function pagePart(part: string, sites: Site[]): "site" | "section" | null {
  const words = headlineWords(part);
  if (!words.length || words.length > 8) return null;
  const whole = compact(part);
  if (/^\p{N}{1,2}[./-][\p{L}\p{N}]{1,9}[./-]\p{N}{4}$/u.test(part.trim())) return "section"; // the day of the page
  // Chinese papers and portals name themselves "… net" or "… paper"; no address can spell that.
  if (/^\p{sc=Han}{2,6}(?:网|網|报|報)$/u.test(part.trim())) return "site";
  if (sites.some(site => site.whole === whole || (words.length === 1 && site.labels.includes(whole)))) return "site";
  if (words.every(word => sectionWords.has(word) || joining.has(word)) && words.some(word => sectionWords.has(word))) return "section";
  // A place can share its name with an address ("North Shore" on northshore.example), so a media
  // word must stand beside it. Every other word has to be in the address. A station also names
  // itself by its frequency and its call sign, which its address may leave out.
  const onAir = words.some(word => /^(?:am|fm|\p{N}+(?:am|fm)|\p{L}*radio|newstalk|powertalk|talk)$/u.test(word));
  if (!onAir && !words.some(word => mediaWords.has(word))) return null;
  const own = words.filter(word => !mediaWords.has(word) && !joining.has(word) && !(onAir && (/^(?:\p{N}+(?:am|fm)?|[kw][a-z]{2,3})$/u.test(word) || sectionWords.has(word))));
  if (!own.length) return onAir && /\p{N}/u.test(part) ? "site" : null;
  const initials = words.slice(0,-1).map(word => word[0]).join("") + (words.at(-1) ?? "");
  return sites.some(site => own.every(word => site.whole.includes(word)) || site.labels.includes(initials) ||
    site.labels.some(label => label.length >= 8 && [1,2].some(more => compact(words.slice(more).join("")) === label))) ? "site" : null;
}

/** The headline without a site or section name around it. Only for comparing: the list shows titles as published. */
export function headlineCore(row: Published): string {
  return headlineParts(row).join(" – ");
}

function headlineParts(row: Published): string[] {
  const kept = row.title.trim().slice(0,768).split(divider).filter(Boolean);
  const sites = kept.length < 2 ? [] : sitesOf(row);
  while (kept.length > 1 && pagePart(kept.at(-1) as string, sites)) kept.pop();
  while (kept.length > 1 && pagePart(kept[0] as string, sites)) kept.shift();
  return kept;
}

/** The long part of a title that a divider sets apart, when it is a whole headline by itself and
 * the short rest can't change it. The rest is mostly a paper whose address does not spell its name.
 * `leads` tells whether it comes first: behind a short headline it can be the site's slogan. */
export function mainPart(row: Published, tag: string): {text: string; leads: boolean} | null {
  const parts = headlineParts(row).map(part => wording(part,tag));
  const [main = [], ...rest] = [...parts].sort((a,b) => b.length - a.length);
  const others = rest.flat();
  return main.length < 8 || others.length > 6 || others.some(qualifies) ? null : {text:main.join(" "), leads:main === parts[0]};
}

/** A page whose title is only its site, a section or a tag has no headline to list. In doubt it has one. */
export function isPageName(row: Published): boolean {
  const title = row.title.trim();
  if (/^(?:tag|tags|category|topic|archives?)\s*:\s*\S+(?:\s+\S+){0,2}$/iu.test(title)) return true;
  const parts = title.split(divider).filter(Boolean);
  if (!parts.length || parts.length > 8) return false;
  const sites = sitesOf(row);
  const kinds = parts.map(part => pagePart(part,sites));
  if (kinds.every(Boolean)) return true;
  // "Example Media - Music Photo Agency & Products - …"
  if (kinds[0] === "site" && /\b(?:photo|picture|news|press) agency\b/i.test(parts[1] ?? "")) return true;
  // "Example Times | News for everyone" above an article: a few words that share none with the
  // article's own headline, which the address still spells out.
  const slogan = headlineWords(parts[1] ?? "");
  if (kinds[0] !== "site" || parts.length !== 2 || slogan.length > 5 || !/^[\p{sc=Latin}\P{L}]+$/u.test(title) ||
      !row.url || !URL.canParse(row.url)) return false;
  const steps = new URL(row.url).pathname.toLowerCase().split("/").map(step => step.split(/[-_]/).filter(word => /^[a-z]{3,}$/.test(word)));
  const slug = steps.findLast(step => step.length >= 4);
  const words = new Set(headlineWords(title.normalize("NFKD").replace(/\p{Mn}/gu,"")));
  return !!slug && !slug.some(word => words.has(word));
}

// Spellings that stand for one word. A group belongs here only if swapping its words can never turn a report around.
const spellings = new Map<string, string>();
for (const line of ["linked related tied connected", "said says", "admin administration", "injured wounded hurt",
  "begin begins start starts", "began started", "probe inquiry investigation", "after following", "nearly almost",
  "1st first", "2nd second", "3rd third", "1 one", "2 two", "3 three", "4 four", "5 five", "6 six", "7 seven", "8 eight", "9 nine", "10 ten"]) {
  const words = line.split(" ");
  for (const word of words) spellings.set(word, words[0] as string);
}
const small = list("the a an and of in on at that is are was were has have had been its his her their");
const unitedStates = "united_states", unitedKingdom = "united_kingdom";
// Written with capitals, because "us" is also an ordinary word.
const countries: Readonly<Record<string, readonly [RegExp, string][]>> = {
  en: [[/\b(?:United States(?: of America)?|USA|US|American)\b/g,unitedStates], [/\b(?:United Kingdom|Great Britain|Britain|British|UK)\b/g,unitedKingdom]],
  es: [[/\b(?:Estados Unidos|EE\.? ?UU)\b/g,unitedStates]],
  pt: [[/\b(?:Estados Unidos|EUA)\b/g,unitedStates]],
  it: [[/\b(?:Stati Uniti|USA|Usa)\b/g,unitedStates]],
  fr: [[/Etats-Unis\b|\bUSA\b/g,unitedStates]],
};
// Words that change what a report says when only one of two titles has them.
const qualifying = list("not no never cannot without denies denied deny may might could allegedly alleged reportedly unlikely formerly former ex if half " +
  "by against tomorrow yesterday jr sr son daughter wife husband father mother brother sister " +
  "sans pas ne nicht kein keine sin non não nunca не нет без contra gegen contre против barat timur utara selatan");
const directions = list("north south east west new");
const qualifies = (word: string) => /[\p{N}$£€¥₹]/u.test(word) || qualifying.has(word);

/** The words that carry a headline's meaning, in order and in one spelling each. */
export function wording(headline: string, tag: string): string[] {
  let text = headline.slice(0,768).normalize("NFKD").replace(/(?<=[\p{sc=Latin}\p{sc=Greek}])\p{Mn}+/gu,"").normalize("NFC")
    .replaceAll("ß","ss").replace(/(?<![\p{L}.])(?:\p{Lu}\.){2,}/gu, found => found.replaceAll(".",""));
  if (tag === "en") text = text.replace(/n['’]t\b/g," not").replace(/['’]s\b/g,"").replace(/\bper cent\b/gi,"%");
  for (const [pattern, name] of countries[tag] ?? []) text = text.replace(pattern,name);
  const words = text.toLowerCase().match(/[$£€¥₹%]|\p{N}+(?:[.,:]\p{N}+)+|[\p{L}\p{M}\p{N}_]+/gu) ?? [];
  return tag === "en" ? words.filter(word => !small.has(word)).map(word => spellings.get(word) ?? word) : words;
}

/** "Speaker: a claim" and "A claim: speaker" are one headline, turned at the colon. */
export function turned(headline: string, tag: string): string[] | null {
  const parts = headline.split(/\s*[:：]\s+|\s+[-–—]\s+/u);
  if (parts.length !== 2) return null;
  const [head = [], tail = []] = parts.map(part => wording(part,tag));
  return Math.min(head.length, tail.length) <= 3 && !(head.length <= 3 ? head : tail).some(qualifies) ? [...tail, ...head] : null;
}

/** One spelling with a single letter more than the other: a slip, or an ending. */
function oneLetterApart(a: string, b: string) {
  const [shorter, longer] = a.length < b.length ? [a,b] : [b,a];
  if (longer.length !== shorter.length + 1 || shorter.length < 5 || a[0] !== b[0] || /\p{N}/u.test(longer)) return false;
  let at = 0;
  while (at < shorter.length && shorter[at] === longer[at]) at++;
  return shorter.slice(at) === longer.slice(at + 1);
}

/** How many words one title adds to the other, if it is otherwise the same title word for word.
 * Null when a word was replaced, moved, or changes the meaning: two different names, numbers or
 * verdicts leave a word over on each side and can never match. */
export function addedWords(a: readonly string[], b: readonly string[]): number | null {
  const [shorter, longer] = a.length <= b.length ? [a,b] : [b,a];
  const added = longer.length - shorter.length;
  // A short title has few words to be sure by, so it may gain less.
  if (shorter.length < 6 || added > (shorter.length < 8 ? 1 : shorter.length < 9 ? 2 : Math.min(5, shorter.length >> 1))) return null;
  let at = 0;
  let slips = shorter.length < 8 ? 0 : 1;
  for (const [i, word] of longer.entries()) {
    const expected = shorter[at];
    if (word === expected) at++;
    else if (expected && slips && oneLetterApart(word,expected)) { at++; slips--; }
    // "South Korea" is not Korea, but a new road is a road: a direction counts only before the word both have.
    else if (qualifies(word) || (directions.has(word) && longer[i+1] === expected)) return null;
  }
  return at === shorter.length ? added : null;
}

// Frequent words that say nothing about an event, in the languages with the most reports.
const everyday = new Set(wording("the and for with from after over says said that this will have has was are not but his her its who how why what when all new one two " +
  "out off can may now get got more than about into first year years week today news live latest update updates amid could would should " +
  "been they your here there during before between while where which most best make makes made take takes back " +
  "que los las del una por con sin más para como esta este tras sobre pero desde hasta entre también dos sus fue ser " +
  "uma dos das não com mais pelo pela são foi após les des une par sur aux dans avec pour plus après sont cette leur qui son " +
  "che per non gli dei nel della delle degli dopo alla sono come anche oltre nella più dal " +
  "der die das den dem und von mit für auf ist nach über einer eine einen beim wird sind auch nicht mehr aus bei zum zur " +
  "pentru după este sunt care peste din mai nie dla się przez jest oraz что как для под при его это после через может более від про " +
  "της την τον των στο στη στην στις για που και από με bir için olan daha ile yang dengan untuk dari pada akan dalam " +
  "được trong những người của với không các", "und"));
const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

/** Cut so that "arrest" and "arrested", "Russia" and "Russian" agree. */
export const eventStem = (word: string) => word.replace(/^ال/,"").slice(0,5);

/** One word gives several pairs of characters, so a pair counts half. */
export const markWeight = (mark: string) => unspaced.test(mark) ? .5 : 1;

/** What can tell an event: its longer words, a short word with its neighbour ("Web
 * Summit"), and pairs of characters where a language writes no spaces. The place's own names tell
 * nothing: every report in its list can have them. */
export function eventMarks(words: readonly string[], placeNames: ReadonlySet<string>): string[] {
  const marks = new Set<string>();
  let before = "";
  for (const word of words) {
    if (unspaced.test(word)) for (let at = 0; at < word.length - 1; at++) marks.add(word.slice(at,at + 2));
    // Numbers and the countries that `wording` has found are in too many reports.
    if (word.length < 3 || /^\p{N}|_/u.test(word) || unspaced.test(word) || everyday.has(word)) continue;
    const stem = eventStem(word);
    if (placeNames.has(stem)) continue;
    if (stem.length > 3) marks.add(stem);
    if (before && Math.min(stem.length,before.length) === 3 && stem.length !== before.length) marks.add(before + " " + stem);
    before = stem;
  }
  return [...marks];
}

/** Whether two headlines share enough marks to tell one event. `fewer` counts those of the one with fewer. */
export const sameEvent = (shared: number, fewer: number) => shared >= (fewer <= 4 ? 2 : Math.max(3, fewer / 4));
