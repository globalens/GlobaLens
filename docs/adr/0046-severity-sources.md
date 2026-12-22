# ADR-0046: Severity is shown one harm at a time, from UCDP, IPC, UNHCR and GDACS
Status: proposed · 2026-12-21 · Phase 3 · Spine: Exposure (Press E)

## Context
Press E divides news attention by severity. The plan names GDACS, UCDP and Kontur for Phase 3, leaves hunger and displacement to a spike on HDX HAPI, and compares three measures in gate G2. A data check scored the 27 crises on the newest ECHO and CARE lists against rules fixed beforehand ([`prereg.md`](../../lab/p3-severity/prereg.md), [`report.md`](../../lab/p3-severity/report.md)). All numbers here are *(research)*.

## Prior
Written before the data was opened: 35% of listed crises scorable, 70% of sudden and conflict crises, 10% of chronic ones, 5% with sensors only.

## Options considered
| Option | Scorable | Cost | Risk | Upkeep | What would change the answer |
|---|---|---|---|---|---|
| 1. The plan as written: GDACS, UCDP, Kontur | 10 of 27 (37%) | $0 | Conflict deaths stand in for every harm; no chronic crisis is covered | Two connectors | |
| 2. Option 1 plus IPC and UNHCR, harms kept apart | 19 of 27 (70%); 15 (56%) if IPC says no | $0 | IPC's terms are unconfirmed; some figures are projections | Four connectors | IPC or UNHCR refuses |
| 3. Option 2 summed into one severity number | The same | $0 | Adds deaths over 90 days to people hungry today; the total means nothing | The same | |
| 4. Sensors only | 0 of 27 | $0 | Press E would say nothing about any listed crisis | One or two connectors | A listed crisis caused by an earthquake or cyclone in the window |
| 5. HDX HAPI as the one feed | Not scored | $0 | Mixes licences; includes ACLED and IOM tables we may not use; needs figures are national | One connector, many exceptions | HAPI separates tables by licence |

## Decision
Option 2.

- Four measures, never added: people killed (UCDP), people in food crisis (IPC), refugees (UNHCR), people inside a hazard's footprint (GDACS over Kontur).
- UCDP deaths count only with location precision 1 to 4, and are always marked as coded from reports.
- GDACS floods and droughts do not feed severity. Earthquakes, cyclones and volcanoes do.
- IPC stays switched off in public until its licence is confirmed in writing. GDACS footprints and counts stay out of open-data drops until GDACS agrees.
- INFORM Severity is used to check results, not shown as a count.
- ACLED, IOM DTM and WHO data stay out. IDMC waits for a written licence.
- A crisis with no passing figure is marked "not measurable".

G2 as written has no crisis to compare, because none can be scored by all three measures. The gate's own pre-registration has to restate it before anyone looks at attention.

## Evidence
- Shares: `python3 lab/p3-severity/score.py`, from `lab/p3-severity/crises.csv`.
- Footprints: our counts came within 12% of GDACS for a cyclone and within 4% for a volcano, and about half its count for a small earthquake footprint.
- Prior against result: 35% against 70% overall; 70% against 80%; 10% against 43%; 5% against 0%.

## Consequences
- Easier: chronic crises get a measure, and each number says what it counts.
- Harder: two more connectors in Phase 3, and Press E needs a way to choose the harm.
- Attention may only be compared with severity inside one harm.
- Rollback: each source has its own switch and table. Turning IPC off leaves 15 of 27; turning UNHCR off as well leaves 10.
- Next to measure: the same shares over another 90 days, and agreement between the measures over the comparison set the gate chooses.
