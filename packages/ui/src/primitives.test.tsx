import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { Badge, Chip, EnglishLine, ListRow, Panel, Readout, Time } from "./index";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const t = Date.parse("2026-11-25T14:02:09Z");

describe("Panel", () => {
  test("is a labelled region", () => {
    const out = html(<Panel label="News from this area">body</Panel>);
    expect(out).toMatch(/^<aside[^>]* aria-label="News from this area"/);
    expect(out).toContain("body");
  });
});

describe("Chip", () => {
  test("is a toggle button with its key shown and its state exposed", () => {
    const out = html(<Chip pressed keyHint="2" onPress={() => {}}>AR</Chip>);
    expect(out).toMatch(/^<button[^>]* type="button"/);
    expect(out).toContain('aria-pressed="true"');
    expect(out).toMatch(/<kbd[^>]*>2<\/kbd>/);
    expect(out).toContain("AR");
  });
});

describe("Badge", () => {
  test("a warning always carries an icon and words, never colour alone", () => {
    const out = html(<Badge tone="warning">GDELT hasn’t published</Badge>);
    expect(out).toContain('data-tone="warning"');
    expect(out).toMatch(/<span[^>]* aria-hidden="true"[^>]*>/);
    expect(out).toContain("GDELT hasn’t published");
  });
});

describe("Readout", () => {
  test("a number with its unit label", () => {
    const out = html(<Readout value="214" label="articles" />);
    expect(out).toContain("214");
    expect(out).toContain("articles");
  });
});

describe("Time: the viewer's zone, UTC on hover", () => {
  test("a <time> with a machine-readable datetime and the UTC time as its title", () => {
    const out = html(<Time at={t} now={t} timeZone="Europe/Kyiv" />);
    expect(out).toBe('<time dateTime="2026-11-25T14:02:09.000Z" title="2026-11-25 14:02 UTC">16:02</time>');
  });
});

describe("EnglishLine: what stands under a headline that is not in English", () => {
  test("a published line is English text with its mark, never markup", () => {
    const out = html(<EnglishLine title="مثال" lang="ar" gloss={{ text: "<em>Example</em>", rough: true }} />);
    expect(out).toMatch(/^<p[^>]* lang="en" dir="ltr">&lt;em&gt;Example&lt;\/em&gt; <small>/);
  });

  test("a rough translation says it is rough, and another does not", () => {
    const mark = (rough: boolean) => html(<EnglishLine title="مثال" lang="ar" gloss={{ text: "Example", rough }} />);
    expect(mark(true)).toContain("<small>Rough machine translation</small>");
    expect(mark(false)).toContain("<small>Machine translation</small>");
  });

  test("an English title gets nothing; an unconfirmed one says why only when its script is not Latin", () => {
    expect(html(<EnglishLine title="Library opens" lang="en" />)).toBe("");
    expect(html(<EnglishLine title="Library opens" lang="und" />)).toBe("");
    expect(html(<EnglishLine title="افتتاح مكتبة" lang="und-Arab" />)).toContain("The language of this title isn’t confirmed.");
    expect(html(<EnglishLine title="افتتاح مكتبة" lang="und-Arab" quiet />)).toBe("");
  });
});

describe("ListRow: a headline in its own script and direction", () => {
  const row = (lang: string) =>
    html(
      <ListRow
        title="مجلس المدينة يقر خطة جديدة لإمدادات المياه"
        lang={lang}
        href="https://akhbar-alnil.example/a/1"
        outlet="akhbar-alnil.example"
        at={t}
        now={t}
        timeZone="UTC"
        copies={{ copies: 11, outlets: 4 }}
      />,
    );

  test("the title is the link out, with lang and dir from the language", () => {
    const out = row("ar");
    expect(out).toMatch(/<a[^>]* lang="ar"[^>]* dir="rtl"[^>]* href="https:\/\/akhbar-alnil\.example\/a\/1"/);
    expect(out).toContain("rel=\"noopener noreferrer\"");
  });

  test("unknown-language title text is isolated inside either a link or a plain title", () => {
    const title = "Synthetic تقرير";
    for (const href of ["https://source.example/story", ""]) {
      const out = html(<ListRow title={title} lang="und" href={href} outlet="source.example" at={t} now={t} />);
      expect(out).toContain(`<bdi>${title}</bdi>${href ? "</a>" : "</span>"}`);
      expect(out).toContain('lang="und" dir="auto"');
    }
  });

  test("a title whose script contradicts its feed shows the script and says the language is unconfirmed", () => {
    const shown = (lang: string) => html(<ListRow title="افتتاح مكتبة جديدة" lang={lang} href="https://source.example/a"
      outlet="source.example" at={t} now={t} />);
    const out = shown("und-Arab");
    expect(out).toMatch(/<a[^>]* lang="und-Arab" dir="rtl"/);
    expect(out).toContain("<bdi>افتتاح مكتبة جديدة</bdi>");
    expect(out).toContain('title="The title shows this script. Its language is unconfirmed."');
    expect(out).toContain(">Arabic script</span>");
    expect(shown("ar")).not.toContain("script</span>");
  });

  test("a mapped mention is labelled as one, and no other row carries a label", () => {
    const shown = (props: Partial<React.ComponentProps<typeof ListRow>>) => html(<ListRow title="Synthetic headline" lang="en"
      href="" outlet="first.example" at={t} now={t} {...props} />);
    expect(shown({mentionLabel: true})).toContain("Stories that mention this area");
    expect(shown({lead: true})).not.toContain("Stories that mention this area");
    expect(shown({})).not.toContain("Stories that mention this area");
  });

  test("a row names its place and its language only when it is told to", () => {
    const shown = (props: Partial<React.ComponentProps<typeof ListRow>>) => html(<ListRow title="Synthetic headline" lang="de"
      href="" outlet="first.example" at={t} now={t} {...props} />);
    expect(shown({place: "Lyon"})).toContain("mentions Lyon");
    expect(shown({})).not.toContain("mentions");
    expect(shown({readerLanguages: ["en"]})).toContain(">German</span>");
    expect(shown({readerLanguages: ["en", "de"]})).not.toContain("German");
  });

  test("only a mapped mention more than 150 km away loses the front-page treatment", () => {
    const shown = (props: Partial<React.ComponentProps<typeof ListRow>>) => html(<ListRow title="Synthetic headline" lang="en"
      href="" outlet="first.example" at={t} now={t} {...props} />);
    expect(shown({mentionLabel: true, distanceKm: 151})).toContain("data-remote-mention");
    expect(shown({mentionLabel: true, distanceKm: 150})).not.toContain("data-remote-mention");
    expect(shown({mentionLabel: true})).not.toContain("data-remote-mention");
    expect(shown({lead: true, distanceKm: 900})).not.toContain("data-remote-mention");
  });

  test("outlet and time sit in <bdi> so they never reorder", () => {
    const out = row("ar");
    expect(out).toContain("<bdi>akhbar-alnil.example</bdi>");
    expect(out).toMatch(/<bdi><time [^>]*>14:02<\/time><\/bdi>/);
  });

  test("a time that is not the outlet's own says that it is the collecting time", () => {
    const out = html(<ListRow title="Synthetic headline" lang="en" href="" outlet="first.example" at={t} now={t} timeZone="UTC" collected
      copies={{copies:4,outlets:4,byOutlet:[{outlet:"first.example",count:1,firstAt:t,collected:true}, {outlet:"second.example",count:2,firstAt:t,collected:true},
        {outlet:"third.example",count:1,firstAt:t}]}} />);
    expect(out).toMatch(/<bdi>collected <time [^>]*>14:02<\/time><\/bdi>/);
    expect(out).toContain("<dd>collected <bdi>");
    expect(out).toContain("ran it 2 times · first collected <bdi>");
    expect(out).toContain("<dd>at <bdi>");
    expect(row("ar")).not.toContain("collected");
  });

  test("a story says how many outlets ran it", () => {
    expect(row("ar")).toContain(">4 outlets<");
  });

  test("a missing source name is shown separately from distinct named outlets", () => {
    const out = html(<ListRow title="مثال" lang="ar" href="" outlet="أخبار.example" at={t} now={t}
      copies={{copies:2,outlets:1,byOutlet:[
        {outlet:"أخبار.example",count:2,firstAt:t-60_000}, {outlet:"",count:1,firstAt:t},
      ]}} />);
    expect(out).toContain(">1 named outlet</button>");
    expect(out).toContain("<dt><bdi>أخبار.example</bdi></dt>");
    expect(out).toContain("<dt>Outlet not reported</dt>");
    expect(out).toContain("Among the headlines loaded so far");
    expect(out).toContain("ran it 2 times · first at");
    expect(out).toContain("<dd>at ");
  });

  test("the map button is named after its headline, so a list of them can be told apart", () => {
    const out = html(<ListRow title="Synthetic headline" lang="en" href="https://first.example/1" outlet="first.example" at={t} now={t} onMap={() => {}} />);
    const [, pin, title] = /<button id="([^"]+)" aria-labelledby="\1 ([^"]+)"/.exec(out) ?? [];
    expect(pin).toBeTruthy();
    expect(out).toContain('aria-label="Show on map"');
    expect(out).toMatch(new RegExp(`<a id="${title}"[^>]*>Synthetic headline`));
  });

  test("expanded sources link to their own original with direction and fall back to the outlet label", () => {
    const out = html(<ListRow title="Synthetic headline" lang="en" href="" outlet="first.example" at={t} now={t}
      copies={{copies:2,outlets:3,byOutlet:[
        {outlet:"أخبار.example",count:1,firstAt:t,original:{href:"https://source.example/arabic",title:"عنوان تجريبي",lang:"ar"}},
        {outlet:"second.example",count:1,firstAt:t,original:{href:"https://source.example/other",title:"Synthetic أصل",lang:"und"}},
        {outlet:"third.example",count:1,firstAt:t,original:{href:"javascript:alert(1)",title:"Unsafe",lang:"en"}},
      ]}} />);
    expect(out).toContain('href="https://source.example/arabic" lang="ar" dir="rtl" target="_blank" rel="noopener noreferrer">عنوان تجريبي');
    expect(out).toContain('lang="und" dir="auto" target="_blank" rel="noopener noreferrer"><bdi>Synthetic أصل</bdi>');
    expect(out).toContain('<dt><bdi>third.example</bdi></dt>');
    expect(out).not.toContain("javascript:");
  });

  test("an unknown language falls back to dir=auto", () => {
    expect(row("und")).toMatch(/<a[^>]* lang="und"[^>]* dir="auto"/);
  });

  test("a title with markup in it renders as text", () => {
    const out = html(
      <ListRow title={'<img src=x onerror="alert(1)">'} lang="en" href="https://x.example/" outlet="x.example" at={t} now={t} />,
    );
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  test("a link that is not http(s) is not rendered as a link", () => {
    const out = html(
      <ListRow title="x" lang="en" href={"javascript:alert(1)"} outlet="x.example" at={t} now={t} />,
    );
    expect(out).not.toContain("javascript:");
    expect(out).not.toMatch(/<a /);
  });
});
