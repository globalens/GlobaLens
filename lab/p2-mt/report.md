# English at scale: what to build

21 December 2026. Every number here is **(research)**: measured on one private fixture week (9–15 November 2026, 1,382,104 foreign headlines) or read at the source named. Quality labels were **drafted by a model** (Claude Opus 5.6, blind to which system wrote each line, except as noted under Limits) and no person has checked them yet. All example headlines are invented. Protocol: [prereg.md](prereg.md). Decision: [ADR-0045](../../docs/adr/0045-english-lines-at-scale.md).

## Recommendation

1. **Permission: replace "reviewed record per host" with an opt-out rule per outlet.** A weekly job reads `robots.txt` for the 2,000 busiest outlets. An outlet is left out if the file reserves AI use in a signal or in words, or shuts out every crawler. An outlet whose file could not be read waits. Nobody approves outlets by hand.
2. **Model: Mozilla's Firefox models for the whole feed**, in 19 of the 20 busiest languages. Korean, and Chinese in Traditional characters, fail the 70% floor and stay off.
3. **Gate languages, not lines.** A language is on or off by its measured score. Cheap automatic checks remove garbage. They do **not** catch a fluent wrong translation, so every line says it is a machine translation, and "rough translation" until 200 labels with a human check reach 90%. Every live language is sampled every week.
4. **Second step, when the free server exists: Tencent's Hy-MT3 1.8B** (Apache-2.0) for Korean and Traditional Chinese only, about 7,000 headlines a day. It scored 76% and 75% there, not yet clear of the floor.
5. **Cost: no rise in the budget.** Translating is free. The weekly check by Claude Haiku 5.5 costs about $0.10 a month (estimate), capped at $0.30 and taken from the polish line. Claude polish stays an option with the rest of that line, about $2.13 a month for some 8,000 headlines a day.

**What a visitor would see:** an English line under about **58%** of all foreign headlines, likely between 50% and 65%, against 25 of 429 (6%) in the 21 December check. Reading 3,000 outlets makes it about 64%. Korean and Traditional Chinese would add about 3 points, and the next 15 languages up to 7, if they pass. About 9 in 10 lines would carry the right facts; about half would read well.

## By language

*Share* is the language's part of all foreign headlines. *Gets a line* is the part of that language's headlines that would carry one (top 2,000 outlets, less reserved and unreadable ones). *Adequate* means the right facts, even if clumsy; the range is the 90% interval, on 50 headlines a language (100 for Korean, 68 Simplified and 63 Traditional Chinese). *Good* also reads as English.

| Language | Share | Gets a line | Adequate, Mozilla | Good, Mozilla | Adequate, Hy-MT3 | At launch |
|---|---:|---:|---:|---:|---:|---|
| Spanish | 16.6% | 75% | 82% (71–89) | 50% | 92% | on |
| German | 8.8% | 39% | 98% (92–100) | 84% | 96% | on |
| Chinese, Simplified | 5.4% | 80% | 88% (80–93) | 24% | 94% | on |
| Italian | 7.5% | 68% | 96% (89–99) | 56% | 90% | on |
| Russian | 7.2% | 74% | 86% (76–92) | 58% | 96% | on |
| Turkish | 5.1% | 81% | 82% (71–89) | 54% | 96% | on |
| Greek | 4.7% | 80% | 92% (83–96) | 60% | 86% | on |
| French | 4.7% | 64% | 98% (92–100) | 76% | 96% | on |
| Portuguese | 4.5% | 74% | 96% (89–99) | 74% | 96% | on |
| Arabic | 2.9% | 75% | 88% (78–94) | 54% | 88% | on |
| Vietnamese | 2.5% | 82% | 94% (86–98) | 48% | 98% | on |
| Chinese, Traditional | 2.5% | – | 67% (56–76) | 8% | 75% | **off** |
| Romanian | 2.4% | 69% | 98% (92–100) | 84% | 94% | on |
| Ukrainian | 2.1% | 72% | 94% (86–98) | 60% | 100% | on |
| Serbian | 1.8% | 82% | 94% (86–98) | 60% | 82% | on |
| Korean | 1.7% | – | 48% (40–56) | 22% | 76% | **off** |
| Indonesian | 1.7% | 83% | 88% (78–94) | 36% | 96% | on |
| Albanian | 1.3% | 65% | 96% (89–99) | 76% | 82% | on |
| Croatian | 1.3% | 80% | 96% (89–99) | 78% | 90% | on |
| Hindi | 1.3% | 81% | 88% (78–94) | 52% | 98% | on |
| Polish | 1.2% | 55% | 94% (86–98) | 66% | 98% | on |
| **All languages at launch** | **83%** | **58.5% of all foreign headlines** | **90%, weighted** | **57%** | **93%** | |

"Gets a line" uses one reservation rate for German (57% of headlines, 21 outlets sampled) and one for all other languages (15%, 179 outlets).

## Evidence

**Permission.** The busiest 500, 1,000, 2,000 and 3,000 outlets carry 53%, 70%, 87% and 95% of foreign headlines. In a random 200 of the top 2,000, fetched once with a generic bot name:

| `robots.txt` says | Outlets (95% interval) | Their headlines |
|---|---:|---:|
| A machine-readable reservation (`ai-input=no`, `tdm-reservation: 1`, AIPREF, RSL) | 2.0% (1–5) | 1.5% |
| … or a written one ("text and data mining is reserved") | 11.5% (8–17) | 9.3% |
| … or no crawler at all (**recommended rule**) | 12.0% (8–17) | 10.1% |
| … or blocks any named AI crawler (GPTBot and others) | 33.0% (27–40) | 28.2% |
| Could not be read (403, 429, error) | 9.0% (6–14) | 9.6% |

Written reservations are a mostly German-language habit (14 of 21 such outlets sampled). No RSL licence turned up. A block on GPTBot speaks to that company's crawler; we fetch no article and train nothing, so the recommended rule doesn't read it as a no. That is a judgement, and the owner's to make. The table's shares are of the sampled outlets' headlines. On the scale of all foreign headlines, the cautious reading costs about 12 points (7 to 20), from 58% to about 46%. Today's code also demands that the article's host equal the outlet name, which loses 7.7% of headlines.

**Models and licences, checked at the source.** Usable: Mozilla Firefox Translations (MPL-2.0; 60 languages into English), Hy-MT3 1.8B (Apache-2.0, released November 2026, after the plan), Hy-MT2, MADLAD-400 3B and SalamandraTA 2B (Apache-2.0), and OPUS-MT (Apache-2.0 or CC BY 4.0). Ruled out: NLLB (non-commercial). Set aside: TranslateGemma and MiLMMT, whose Gemma terms restrict use. Only the first two were run.

**What goes wrong.** Of 78 wrong lines in the launch languages, 26 had a wrong sense, 18 a wrong role (who did what), 14 were unreadable, 8 broke a name, 8 lost or invented a fact, 3 a number and 1 a negation. With invented headlines: *"The minister grilled the banks"* for "criticised"; *"Lima beats Santos"* when Santos won; a surname such as *Prado* printed as "Meadow". About half the failures in the 3 December Spanish and French checks were clumsy but correct English, which the plan's definition accepts; the rest were these same three kinds.

- **Better input fixes one case.** About a third of Chinese headlines are in Traditional characters. The Simplified model turns them into noise (1 of 19 adequate). Mozilla has a separate model for them, which reaches 67%: better, still under the floor. So the job must tell the two scripts apart.
- **A better model helps style more than facts.** Hy-MT3 got 66 of Mozilla's 78 misses right and made 55 of its own elsewhere. More of its lines read well (73% against 57%), but only about 3 points more carry the right facts.
- **An output check fixes little.** Launch languages, thresholds set on odd rows, results on the 486 even rows:

| Rule | Lines held or rewritten | Wrong lines caught | Adequate, of those shown |
|---|---:|---:|---:|
| Show everything | 0% | 0 of 46 | 90.5% |
| Hold on script, length, repetition or a new number | 0.8% | 1 of 46 | 90.7% |
| … and hold the tenth that differ most from Hy-MT3 | 10.9% | 11 of 46 | 91.9% |
| Show Hy-MT3's line for the quarter that differ most | 24% rewritten | – | 92.0% |

  The cheap checks earn their place on garbage: across all 20 languages, before Chinese was routed by script, they caught 9 of 63 wrong lines, every one Chinese or Korean. A fluent mistake passes all of them.

**Speed and memory. Speed was not measured.** The Mac was never quiet enough (load average 50 to 270, against a limit of 11). What the logs do support: in an arm64 Linux container the Spanish process peaked at 596 MB, and the Traditional Chinese one was killed at a 640 MB limit. The other launch languages were measured only on macOS, at 234 to 489 MB (Spanish: 438). A headline used 0.04 to 0.15 seconds of processor time on that crowded machine. Keeping up needs 0.49 seconds or less on average, and 0.22 in the busiest quarter-hour, on one thread. French and Portuguese used more than Spanish on macOS, and Korean read 435 MB in one run and 682 MB in another, so Spanish is not the maximum. The processor time leaves room, but this Mac can't say how fast the servers' processors are, how other services slow them, or what Hy-MT3 does on two cores. The build must measure on the real server before it turns the timer on.

**Where it can run.** The feed brings about 175,000 distinct titles a day: 2 a second on average, 4,145 rows in the busiest quarter-hour. One process with one language loaded should fit the paid 4 GB server today, whose containers are capped at about 2.1 GB, but not the 0.35 GB the plan leaves free once every service runs. So start there, capped at one thread and a memory limit set once all 19 languages are measured on Linux (plan for 800 MB or more), and move to the free server when it opens. Hy-MT3 needs the free server: its file alone is 1.35 GB. Its memory on Linux was not measured, because the test container lacked a library it needs. GitHub's runners are free for a public repository, but their terms limit them to building and testing the project, and their schedules slip.

**Claude.** Haiku 5.5 on Batch costs $0.05 in and $0.25 out per million tokens. All 175,000 titles would be about $46 a month, over the whole budget. Quality was not measured: no API key.

## Limits

One week, one labeller, mostly 50 headlines a language. 50 of the 63 Traditional Chinese labels were not blind, and routing Chinese by script was decided after seeing the first outputs. A model wrote the labels, and it may miss the same subtle errors another model makes. A second blind labelling of 228 of these lines, by the same model, found 89% right against 91%, and 48% good against 57%: consistent on facts, softer on style. The 90% intervals of most languages straddle the 90% bar, so none should lose the "rough" mark yet. The private sheet for the owner's spot-check is ready.
