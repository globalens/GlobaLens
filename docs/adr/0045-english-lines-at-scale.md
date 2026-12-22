# ADR-0045: Give foreign headlines an unattended English line, gated by language and by outlet opt-out

Status: proposed · 21 December 2026 · Phase 2 · Spine: multilingual ML

Amends [ADR-0034](0034-offline-reader-translation.md): the exact-host reviewed policy record and the per-line approval no longer apply to the live feed. ADR-0034 still governs private replays.

Amends the [master plan](../3.0/master-plan.md) in five places:

- **Fewer labels at launch (§8).** The plan calls a language covered after 200 labelled titles. This record switches one on after about 50, always marked "rough translation"; 200 are still needed to lose the mark.
- **A second file from publishers (§7).** The plan makes a weekly `robots.txt` the only request to publishers. This record adds `/.well-known/tdmrep.json`, if the owner says yes to question 2.
- **More opt-outs count (§7).** The plan reads machine signals. This record also honours written reservations and files that shut out every crawler.
- **The publisher page and opt-out come forward** from Phase 5 to before the first unattended line.
- **The translator may start on the paid server.** The plan puts it on the free one.

## Context: the requirement or measurement that forces a decision

The plan promises an English line under every non-English headline in a covered language. On 21 December 2026 a check over 12 cities found one on 25 of 429 (research). The code asks for a person's reviewed record per exact hostname and a person's approval per line, and neither scales to about 175,000 new titles a day (research). The plan's own rule is opt-out per outlet, read weekly by a job. RSL and TDM reservations were left "pending interpretation".

## Prior: what you expect each option to measure, before measuring

Registered in [prereg.md](../../lab/p2-mt/prereg.md) before any output was read: Mozilla's models pass the 70% floor in most of the 20 busiest languages and the 90% bar in few; Hy-MT3 1.8B is better per line and too slow for the whole feed on two cores; agreement between the two is the most useful check.

## Options considered

| Option | Cost | Risk and burden | What would change the answer |
|---|---|---|---|
| **Mozilla models, language gate, outlet opt-out** | $0 a month | About 1 line in 10 is wrong, and every line is marked | A language's spot-check falls under 70% |
| Hy-MT3 1.8B for the whole feed | $0, needs the free server | Better lines; two-core speed not shown to be enough | Measured speed keeps up with the busiest quarter-hour |
| Claude Haiku 5.5 on Batch for the whole feed | About $46 a month (research) | Breaks the $20 ceiling; quality unmeasured | A price about five times lower |
| Keep approval by line | $0, hours of reading a day | About 6% coverage | Nothing |
| On-device translation only (track 1E) | $0 | Desktop Chrome only, after a click and a download | It stays as the fallback where there is no line |

NLLB is excluded by its non-commercial licence.

## Decision

Publish Mozilla's machine translation, unattended, for a headline when **all four** hold.

1. **The outlet has not reserved AI use.** A weekly job reads `robots.txt` for the 2,000 busiest outlets, by outlet and not by exact host. The outlet is *reserved* if the file contains `ai-input=no`; `Content-Usage` with `ai-use=n`; `tdm-reservation: 1`; an RSL `License:` line; a written reservation of text and data mining or AI use, including one that names only AI training; or `Disallow: /` for every crawler. `tdm-reservation: 0`, `ai-train=no` alone and blocks on named AI crawlers are not reservations. A 404 or 410 means no reservation. Any other failure is *unknown*: the last good reading stands for up to 30 days, or 14 when the outlet refuses us (401 or 403), and without one the outlet waits. An outlet not yet checked waits.
2. **The language is on.** It scored at least 70% adequate for this exact model revision, on about 50 labels to start. A person's check of 25 judged lines or more overrides drafted labels. The language carries "rough translation" until 200 labels, a fifth of them checked by a person, reach 90%. On at launch: Spanish, German, Simplified Chinese, Italian, Russian, Turkish, Greek, French, Portuguese, Arabic, Vietnamese, Romanian, Ukrainian, Serbian, Indonesian, Albanian, Croatian, Hindi and Polish. Off: Korean, and Chinese in Traditional characters, which the job detects by script.
3. **The line passes the cheap checks**: script, length, repetition, markup, no number that the headline lacks, and no changed currency. A number the line lost is logged.
4. **Nothing has withdrawn it.** A short off-list (a line, an outlet, a language or a model revision) is published with the head pointer, and the reader obeys it at once. The files that held the text are then rebuilt, deleted from storage and purged from the cache, within 72 hours at most.

**Every live language is sampled every week**: 50 random published lines. A person labels the languages somebody on the project reads. Claude Haiku 5.5 on Batch labels the others through `glcore.llm`, and the record says "model-labelled". A language under 70% over its last 100 labels is switched off, with no release needed. So is one with no check for four weeks.

- *Cost:* about $0.10 a month (estimate: 19 languages, 50 lines a week, 300 tokens in and 30 out a line).
- *Governor:* a new line, "gloss check", capped at $0.01 a day (about $0.30 a month). It comes out of the gloss-polish line ($0.08 to $0.07 a day on configuration S, $0.06 to $0.05 on M), so no total rises.
- *Before it counts:* Haiku must label this trial's lines, flag at least 70% of the known wrong ones and pass at least 90% of the right ones. The switch-off point for model-labelled languages is then set from that test, so that a language truly at 70% trips it. Haiku has not been tested as a labeller. If it fails, choosing a dearer model is a new decision.
- *Until the project has an API key:* these samples are labelled by hand in a Claude Code session, as this trial's were.

**Anyone can object from the first line.** A public `/publishers` page, which the `GlobaLensBot` name links to, says what is read and how to say no: put a signal in `robots.txt`, honoured at the next weekly read, or open a "Publisher opt-out" issue form on GitHub, honoured within 72 hours. Neither shows a personal address. Each English line also has a "Report this translation" link, which opens a form that names the line by its hash, not its text.

The translator is one process with one language loaded, one thread and a memory limit set after all 19 languages are measured on Linux. Plan for 800 MB or more: Spanish peaked at 596 MB there, and French and Portuguese used more than Spanish on macOS (research). It starts on the paid server and moves to the free one when that opens. Hy-MT3 is the second step, on the free server only, for Korean and Traditional Chinese, once each passes the floor.

## Evidence

[Report](../../lab/p2-mt/report.md). As expected, Mozilla passed the floor almost everywhere. Against the prior, automatic checks proved weak: in the launch languages the cheap ones caught 1 wrong line of 46 (research). That is why the mark and the language gate carry the weight, and why this record does not claim that the checks make a line trustworthy. Labels are model-drafted and await a person's spot-check. A second blind labelling of 228 lines by the same model found 89% right against 91%, which shows the labels are consistent, not that they are true.

## Consequences

- About 58% of foreign headlines would carry an English line, likely between 50% and 65% (research). That is a ceiling: lines that arrive late, are held or are withdrawn come off it. The rest keep the original and the on-device "Translate" link.
- Some published lines will be wrong. The original stays above every line, and the mark names the machine.
- Reservations in a page's own markup are not seen: the job never fetches a page.
- The GitHub form is public and needs a free GitHub account. `robots.txt` needs neither.
- Rollback: switch every language off in the off-list. Originals are untouched.
- Next to measure: speed and memory on the real server before the timer is enabled, then 200 labels a language, then Hy-MT3 on the free server.

**The owner decides** before this is accepted. These are policy choices, not legal advice.

1. Is a block on named AI crawlers a "no" to translating a headline? Recommended: no. Yes costs about 12 points (7 to 20), from 58% of foreign headlines to about 46% (research).
2. Should the job also read `/.well-known/tdmrep.json`, one more small request per outlet a week, where the plan allows only `robots.txt`? Recommended: yes.
3. May a language that nobody on the project reads go live on about 50 model-drafted labels, not the plan's 200? Recommended: yes, if it is always marked "rough translation" and a model checks it every week, for at most $0.30 a month from the existing budget.
4. Should the job cover 3,000 outlets instead of 2,000? Recommended: after the first clean month.
5. May the translator run on the paid server until the free one opens? Recommended: yes, once its memory and its effect on publishing are measured there.
6. Is a public GitHub issue form, beside `robots.txt`, the way for an outlet to say no at launch? Recommended: yes. A private mailbox can follow when the project has a domain.
