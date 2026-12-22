"""Plan every stack, and apply one, for .github/workflows/infrastructure.yml (ADR-0038).

    python3 -I infra/ci/stacks.py plan
    python3 -I infra/ci/stacks.py apply storage --digest <the digest the plan printed>

`plan` changes nothing. It plans each stack in order, puts every plan through infra/policy, and
writes the plans to the run's summary. The stacks with changes, each with a digest of exactly what
would change, go to the job's output.

`apply` runs only in the protected production environment. It plans the stack again and stops
unless the digest is the one that was shown, so the plan in the run is what happens. A saved
plan is not handed from one job to the next: build artifacts are public here.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
LIVE = "infra/live"
# The order they are applied in. node-paid is not here: the server's rebuild has its own path.
STACKS = ("bootstrap", "storage", "edge", "web")
NEEDS = (
    "CLOUDFLARE_API_TOKEN",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "TF_VAR_cloudflare_account_id",
    "TF_VAR_state_passphrase",
)
# A run's summary holds 1 MiB, and all the plans share it.
SUMMARY_CHARS = 200_000


class Refused(Exception):
    pass


def tofu(stack: str, *args: str, ok: tuple[int, ...] = (0,)) -> subprocess.CompletedProcess[str]:
    command = ["tofu", f"-chdir={LIVE}/{stack}", *args]
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
    if result.returncode not in ok:
        raise Refused(f"tofu {args[0]} failed for {stack}\n{result.stdout}\n{result.stderr}")
    return result


def ready(stack: str) -> bool:
    """A stack that is still a stub has no backend, so there is nothing to plan."""
    files = sorted((ROOT / LIVE / stack).glob("*.tf"))
    return any('backend "s3"' in file.read_text(encoding="utf-8") for file in files)


def digest(plan: dict[str, Any]) -> str:
    """What would change, and nothing that differs between two plans of the same change."""
    changes = [
        {"address": item["address"], "change": item["change"]}
        for item in plan.get("resource_changes", [])
        if item["change"]["actions"] not in (["no-op"], ["read"])
    ]
    outputs = {
        name: change
        for name, change in plan.get("output_changes", {}).items()
        if change["actions"] != ["no-op"]
    }
    body = json.dumps({"resources": changes, "outputs": outputs}, sort_keys=True)
    return hashlib.sha256(body.encode()).hexdigest()


def make_plan(stack: str, saved: Path, *, lock: bool) -> tuple[str, str | None]:
    """The plan as text, and its digest: None when nothing would change."""
    tofu(stack, "init", "-input=false", "-no-color", "-lockfile=readonly")
    arguments = ["-input=false", "-no-color", "-detailed-exitcode", f"-out={saved}"]
    if not lock:
        # A read-only key cannot write the lock.
        arguments.append("-lock=false")
    # With -detailed-exitcode, 0 is "no changes" and 2 is "changes".
    changed = tofu(stack, "plan", *arguments, ok=(0, 2)).returncode == 2
    text = tofu(stack, "show", "-no-color", str(saved)).stdout.strip()
    as_json = tofu(stack, "show", "-json", str(saved)).stdout
    check = subprocess.run(
        ["sh", "infra/policy/check-plan.sh", f"{LIVE}/{stack}"],
        cwd=ROOT,
        input=as_json,
        capture_output=True,
        text=True,
        check=False,
    )
    if check.returncode != 0:
        raise Refused(f"infra/policy refuses the plan for {stack}\n{check.stdout}{check.stderr}")
    return text, digest(json.loads(as_json)) if changed else None


def summarize(text: str) -> None:
    print(text, flush=True)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as file:
            file.write(text + "\n")


def plan_all() -> int:
    changed: list[dict[str, str]] = []
    failed = False
    with tempfile.TemporaryDirectory() as folder:
        for stack in STACKS:
            if not ready(stack):
                summarize(f"### {stack}: nothing to plan yet\n")
                continue
            try:
                text, sha = make_plan(stack, Path(folder) / stack, lock=False)
            except Refused as refusal:
                failed = True
                summarize(f"### {stack}: failed\n\n```text\n{str(refusal)[:SUMMARY_CHARS]}\n```\n")
                continue
            if sha is None:
                summarize(f"### {stack}: no changes\n")
                continue
            changed.append({"stack": stack, "digest": sha})
            cut = "" if len(text) <= SUMMARY_CHARS else "\n(cut short: the rest is in no log)"
            summarize(f"### {stack}: changes\n\n```text\n{text[:SUMMARY_CHARS]}{cut}\n```\n")
            # What cannot be read in full cannot be approved.
            failed = failed or bool(cut)
    if failed:
        return 1
    if path := os.environ.get("GITHUB_OUTPUT"):
        with Path(path).open("a", encoding="utf-8") as file:
            file.write(f"changed={json.dumps(changed)}\n")
    return 0


def apply_one(stack: str, approved: str) -> int:
    with tempfile.TemporaryDirectory() as folder:
        saved = Path(folder) / "plan"
        try:
            text, sha = make_plan(stack, saved, lock=True)
            if sha is None:
                summarize(f"### {stack}: already as planned, nothing to do\n")
                return 0
            if sha != approved:
                raise Refused(
                    f"the plan for {stack} is no longer the one that was shown, so nothing was"
                    f" changed. Run the workflow again and read the new plan.\n{text}"
                )
            done = tofu(stack, "apply", "-input=false", "-no-color", str(saved))
        except Refused as refusal:
            summarize(f"### {stack}: failed\n\n```text\n{str(refusal)[:SUMMARY_CHARS]}\n```\n")
            return 1
    summarize(f"### {stack}: applied\n\n```text\n{done.stdout[-SUMMARY_CHARS:].strip()}\n```\n")
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("plan")
    one = commands.add_parser("apply")
    one.add_argument("stack", choices=STACKS)
    one.add_argument("--digest", required=True)
    args = parser.parse_args(argv)
    if missing := [name for name in NEEDS if not os.environ.get(name)]:
        print(
            f"::error title=infrastructure::Missing {', '.join(missing)}"
            " (docs/runbooks/infrastructure.md)."
        )
        return 1
    return plan_all() if args.command == "plan" else apply_one(args.stack, args.digest)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
