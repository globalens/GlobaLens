# Frozen-reader translation trial

Use the existing compressed title shards on a separate local replay. Retain the original title, link, outlet, language and row identity. Try released Mozilla English-target models through Bergamot on the Mac's CPU. This machine can test whether readers receive useful English lines before a free-node benchmark. Record runtime, language, model revision, model input count, rejected outputs and private review decisions.

A language needs the master plan's per-model adequacy study before general release. Judge whether the English preserves who did what, where, without a misleading substitution, invented detail or reversed meaning. Missing outputs count as misses. Reviewers should draw a reproducible sample from eligible distinct titles before reading the translations. The floor is 70% adequate across 200 examples, with a rough mark below 90%. The model-assisted labels require a human spot-check. Record the number checked and agreement with the draft. Test the two-thread throughput and memory ceiling on the intended node before promoting a model.

For a private walkthrough, an individual model output can be reviewed against its source and admitted for that exact input, output and model only. That permits testing the real reading experience while the language-wide evaluation is open. Never silently treat this as a language-level approval. Reserve the original on any uncertain example. Outlet reservations or a missing or stale policy check always take precedence. Keep all review text and publisher policy snapshots outside Git.

## Scale trial · registered 21 December 2026, before any output of this trial was read

**Question.** Which languages can carry an unattended English line, from which model, and which automatic checks make that safe?

**Prior.** Mozilla's models will pass the 70% floor in most of the 20 languages and the 90% bar in few. Hy-MT3 1.8B (Apache-2.0, released November 2026) will be better per line and too slow on two cores for the whole feed. Agreement between the two will be the most useful check.

**Languages.** The 20 with the most distinct foreign titles in the private fixture week (9–15 November 2026).

**Sample.** Distinct titles, in the order of SHA-256 of `p2-mt-scale-v1|<language>|<title>`. The first 50 per language are labelled for both systems. A language goes on to 100, and then to 200, only while its 90% Wilson interval still contains 70% and more labels could change the decision. No title is dropped for being hard, cut short, or in the wrong language.

**Systems.** (A) the best released Mozilla into-English model, through Bergamot 0.4.9. (B) `tencent/Hy-MT3-1.8B`, Q4_K_M, through llama.cpp, greedy, with the model card's default prompt.

**Labels.** Claude Opus 5.6 drafts every label from the original and the two outputs, shown in a random order without system names. These are model-drafted labels, not human ones. Each output is one of:

- *good*: says who did what, and where, and reads as English;
- *rough*: the same facts, in clumsy or partly untranslated English that does not mislead;
- *miss*: a wrong actor, action, sense, place, number, negation or speaker, an invented or lost key fact, or English that cannot be understood. A missing output is a miss.

*Adequate* is good plus rough, which is the master plan's definition (section 8). The 3 December checks also failed clumsy English, so their rates are closer to *good* alone. Both rates are reported. Each miss gets one cause: name, sense, role, negation, quote, number, lost or invented fact, unreadable, or source.

**Checks on the output.** Judged by two numbers over the pooled labels: the share of adequate lines they hold back, and the adequacy of what they let through. Candidates, fixed now: the current surface filter; agreement between the two systems (chrF); and names, numbers and negation carried across. Thresholds are chosen on the odd-numbered sample rows and reported on the even-numbered rows.

**Decision rule.** Under 70% adequate, a language is not covered. From 70% to 90% it is covered and marked "rough translation". At 90% or more the mark is dropped. A language's result is provisional until the owner's spot-check. Speed and memory are measured with two threads and count only when taken on a quiet machine.
