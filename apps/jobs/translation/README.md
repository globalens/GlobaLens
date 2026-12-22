# Offline English lines for a local replay

Run from the repository root after installing the ordinary Python workspace and Node toolchain. Keep real data, model files, draft outputs, policy checks and reviews in a private directory outside Git.

1. Install the language models needed for this replay.

   ```sh
   python -m apps.jobs.translation.install "$PRIVATE/models" es de fr it pt
   ```

2. Read a publisher's `robots.txt` using the GlobaLensBot user agent and inspect its current policy. Store the exact robots response privately, along with a dated policy entry for that precise article hostname. Preserve the HTTP status and policy headers in their own file. Keep only status, content type, Content-Signal, TDM, RSL and Link headers. For a declined, unclear, inaccessible or unreviewed publisher, omit the entry or mark it reserved. Check the robots file for publisher-specific restrictions in addition to the machine-readable signals. An illustrative entry follows.

   ```json
   {
     "paper.example": {
       "reserved": false,
       "checked_on": "2026-12-03",
       "robots": "snapshots/paper.example.txt",
       "sha256": "<sha256 of the reviewed response bytes>",
       "headers": "snapshots/paper.example.headers",
       "headers_sha256": "<sha256 of the reviewed status and policy headers>"
     }
   }
   ```

3. Draft a private sample. Remove `--limit` to translate all eligible distinct titles. Stable ordering by input digest gives the same sample on the same snapshot.

   ```sh
   python -m apps.jobs.translation --source "$SOURCE_CDN" --policies "$PRIVATE/policies.json" draft \
     --models "$PRIVATE/models" --language es --limit 200 --out "$PRIVATE/es.jsonl"
   ```

4. Compare originals and outputs privately. Each draft includes a validation result and a `key`. For an individual review, write the exact keys that passed into `{"reviewed_outputs": [], "assessments": {}, "judgments": []}`. An approved language study can supply `assessments[language]` with the exact model revision, `total`, `adequate` and `human_checked` counts. Keep the actual sample, reviewer evidence, dates and human agreement with that study. A missing study grants no general language coverage. Keep the worksheet's `judgments` in the same file: a line judged `misleading` or `unsure` stays in its original language, whatever the study or `reviewed_outputs` says. So does its headline under any other wording, until a reviewer passes that wording by its exact key in `reviewed_outputs`. A file with a study must have `judgments`. If a judgment cannot be read, or the file holds a list under any other name, nothing is published and the command says why.

5. Write a new self-contained CDN directory. Point the local preview server at it and keep serving the existing basemap. Each title, index and manifest gets a content key. The head pointer is installed last. Rerunning the command rechecks the policy and review gates. Removing a previously served immutable object from an external CDN or backup is a separate publisher-redaction operation.

   ```sh
   python -m apps.jobs.translation --source "$SOURCE_CDN" --policies "$PRIVATE/policies.json" publish \
     --drafts "$PRIVATE/es.jsonl" --review "$PRIVATE/review.json" --destination "$PRIVATE/cdn"
   ```

## Preparing a normal publishing pass

A loaded interval's paired facts and display files can be read before the publisher's first pass. Replace `--source "$SOURCE_CDN"` with one or more `--interval "$FACTS_FILE"` options during drafting and catalogue creation. The job verifies both files against the interval's content key. Supply every interval that the resulting catalogue should cover.

```sh
python -m apps.jobs.translation --interval "$FACTS_FILE" --policies "$PRIVATE/policies.json" catalogue \
  --drafts "$PRIVATE/es.jsonl" --review "$PRIVATE/review.json" --out "$PRIVATE/catalogue.json"
```

The ordinary guarded `python -m worker publish` process can read this file through the optional `GL_TRANSLATION_CATALOGUE` environment variable. It joins by language, original and exact article URL, validates the outlet and policy date, and emits approved text in the city and country title shards. A replaced catalogue takes effect on the next publishing pass. Removal, corruption, an expired policy or a missing outlet reverts affected titles to their originals. The same binary runs on hosts without model weights. No service or production configuration is activated by this change. Distributed job leasing, automated weekly policy collection and the free-node comparison remain separate Phase 2 work.

## Human review

Generate a private offline worksheet with `python -m apps.jobs.translation.review --drafts "$PRIVATE/es.jsonl" --out "$PRIVATE/review.html"`. It samples each language by a deterministic digest of the input without filtering by output quality. Open the file locally, enter individual judgments and export them before closing. The JSON export contains hashes and decisions only. Publication still checks the exact current output, its surface validation and the publisher policy.

## Repeating local preparation

An existing local job runner can use one invocation per new loaded cut. Give it the complete set of immutable facts files to cover, the desired models, the current reviewed policies, the review decisions and a private state directory. The catalogue is written to `$PRIVATE/state/catalogue.json`.

```sh
python -m apps.jobs.translation --interval "$FACTS_FILE" --policies "$PRIVATE/policies.json" prepare \
  --models "$PRIVATE/models" --languages es fr --state "$PRIVATE/state" --review "$PRIVATE/review.json"
```

The job serializes concurrent runs for one state directory. It keeps only eligible original/output pairs for the selected cut and current model revisions. Unchanged titles reuse stored work. Revoking an outlet or removing a review updates the catalogue before any new model inference begins. A retry can reuse the retained drafts. Missing or unreadable policy documents withhold all translations. A corrupt or missing individual publisher snapshot withholds that publisher. The command also accepts the current `--source` replay. It installs no timer.
