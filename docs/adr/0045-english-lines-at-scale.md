# ADR-0045: Give foreign headlines an unattended English line, gated by language and by outlet opt-out

Status: proposed · 21 December 2026 · Phase 2 · Spine: multilingual ML

Amends [ADR-0034](0034-offline-reader-translation.md): the exact-host reviewed policy record and the per-line approval no longer apply to the live feed. ADR-0034 still governs private replays.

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

1. **The outlet has not reserved AI use.** A weekly job reads `robots.txt` for the 2,000 busiest outlets, by outlet and not by exact host. The outlet is *reserved* if the file contains `ai-input=no`; `Content-Usage` with `ai-use=n`; `tdm-reservation: 1`; an RSL `License:` line; a written reservation of text and data mining or AI use; or `Disallow: /` for every crawler. `tdm-reservation: 0`, `ai-train=no` alone and blocks on named AI crawlers are not reservations. A 404 or 410 means no reservation. Any other failure is *unknown*: the last good reading stands for up to 30 days, and without one the outlet waits. An outlet not yet checked waits.
2. **The language is on.** It scored at least 70% adequate for this exact model revision. It carries "rough translation" until 200 labels, a fifth of them checked by a person, reach 90%. On at launch: Spanish, German, Simplified Chinese, Italian, Russian, Turkish, Greek, French, Portuguese, Arabic, Vietnamese, Romanian, Ukrainian, Serbian, Indonesian, Albanian, Croatian, Hindi and Polish. Off: Korean, and Chinese in Traditional characters, which the job detects by script.
3. **The line passes the cheap checks**: script, length, repetition, markup, and no number that the headline lacks.
4. **Nothing has withdrawn it.** A short off-list (a line, an outlet, a language or a model revision) is published with the head pointer, and the reader obeys it at once. The next compaction removes the text itself.

A weekly random sample of published lines goes to a private sheet. A language whose sample falls under 70% is switched off, with no release needed.

The translator is one process with one language loaded, one thread and an 800 MB limit (Spanish peaked at 596 MB in a Linux container; research). It starts on the paid server and moves to the free one when that opens. Hy-MT3 is the second step, on the free server only, for Korean and Traditional Chinese, once each passes the floor.

## Evidence

[Report](../../lab/p2-mt/report.md). As expected, Mozilla passed the floor almost everywhere. Against the prior, automatic checks proved weak: in the launch languages the cheap ones caught 1 wrong line of 46 (research). That is why the mark and the language gate carry the weight, and why this record does not claim that the checks make a line trustworthy. Labels are model-drafted and await a person's spot-check.

## Consequences

- About 58% of foreign headlines would carry an English line (research). The rest keep the original and the on-device "Translate" link.
- Some published lines will be wrong. The original stays above every line, and the mark names the machine.
- Reservations in a page's own markup, or in `/.well-known/tdmrep.json`, are not seen by a job that reads only `robots.txt`.
- Rollback: switch every language off in the off-list. Originals are untouched.
- Next to measure: speed and memory on the real server before the timer is enabled, then 200 labels a language, then Hy-MT3 on the free server.

**The owner decides** before this is accepted. These are policy choices, not legal advice.

1. Is a block on named AI crawlers a "no" to translating a headline? Recommended: no. Yes costs about 18 points of headlines (research).
2. Should the job also read `/.well-known/tdmrep.json`, one more small request per outlet a week? Recommended: yes.
3. May a language that nobody on the project reads go live on model-drafted labels, always marked "rough translation"? Recommended: yes.
4. Should the job cover 3,000 outlets instead of 2,000? Recommended: after the first clean month.
5. May the translator run on the paid server until the free one opens? Recommended: yes, within the limits above.
