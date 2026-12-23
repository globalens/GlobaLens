# ADR-0047: The lease protocol is modelled in TLA+ and checked by TLC on every pull request
Status: proposed · 2026-12-22 · Phase 2, started early · Spine: the fenced ledger

## Context
The ledger promises that no news file is lost or published twice, whatever crashes. The tests run the real code through histories picked at random (ADR-0009). They cannot say that no bad order of events is left, and they have one database, so they say nothing about a promoted standby. The master plan asks for a model, and names TLA+. This record picks the checker, because CI has to fetch it. No measurement forces the choice.

The checker has to do four things: try every order within the bounds, check "every file ends" under fair scheduling and not only "nothing bad happens", show the steps that lead to a violation, and run from a pinned file in a few minutes.

## Prior
None was written down before the first run, so there is nothing to compare the result with. This is a choice of tool, not a bake-off: no other checker was tried on this model.

## Options considered
Looked up on 22 December 2026. All are free and open source.

| Option | For | Against | What would change the answer |
|---|---|---|---|
| 1. TLA+ with TLC 1.7.4 | Tries every state; checks fairness itself; one 2.3 MB jar and the runner's own Java | The notation is unfamiliar, and this release is from August 2024 | |
| 2. Quint 0.35 | Reads like a programming language, with types | Checking "every file ends" goes through Apalache's translation and then TLC: three tools to pin instead of one | It checks fairness by itself |
| 3. Apalache 0.63 | Can handle ranges too large to list | Looks only as far as a set number of steps, and its manual lists fairness as unsupported | A bound that TLC cannot finish |
| 4. P | Close to code: machines that send messages | Its usual check samples schedules, which our property tests already do | We model messages between many services |
| 5. Alloy 6.2 | Good at finding odd shapes of data | Made for structure more than for long runs with fairness | A question about the schema |
| 6. FizzBee 0.6 | Reads like Python | Young, and changing fast | A stable release with a longer record |
| 7. Stateright 0.30 | The model is ordinary code | That code is Rust, which nothing in the ledger is | The ledger is written in Rust |

## Decision
Option 1, version 1.7.4, pinned by its SHA-256 in `.github/workflows/ci.yml`.

- **Not 1.8.0.** Its release was still being rebuilt: upstream's workflow replaces the files of that release on every change to its main branch. A checksum would stop matching without warning. The files of 1.7.4 have not changed since August 2024.
- **Updates are by hand.** A bot could raise the version but not the checksum, so the pin has no `renovate` line.
- **Only GitHub's machines fetch it.** Nobody needs it to work on the ledger. The checksum is the one that nixpkgs also pins; GitHub shows none for a file of that age.
- The job has no path filter and is part of `ci-ok`.

## Evidence
- The runs and what each one found: the job `lease-model` of the pull request that adds this record. `spec/check.py` prints the states and the time of each run.
- Nine variants, each without one rule, fail at the property that the rule is for. The job goes red if one of them passes, or fails at another property.

## Consequences
- Easier: a change to the protocol can be tried in the model first. Phase 2's promotion already has one, and it shows that today's code must not be promoted before the ledger epoch is in its commits and in the comparison of `now.json`.
- Harder: a change to a ledger function may also need a change to the model. A unit test ties each action to its function by name. Whether the two still mean the same is for the reviewer to judge.
- The model is small and is not the code. `spec/lease.tla` starts with what it cannot show and what it takes for granted.
- A unit test names the bounds, the rules and the properties of every run, so that none can be emptied unseen.
- Rollback: remove the job, its entry in `ci-ok` and the folder `spec/`. No code depends on them.
- Next: when Phase 2 adds the epoch, its functions replace "not built" in the walkthrough's table.
