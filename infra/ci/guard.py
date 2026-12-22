"""Say what still leaves a production key open, for the first job of each workflow (ADR-0038).

    python3 -I infra/ci/guard.py main [only-main:<environment>] [asks:<environment>]

Merging is the approval only while `main` takes changes through a checked pull request, and a key
is safe only in an environment that branches cannot reach. Both are GitHub settings, so a workflow
has to ask whether they are there. This prints one line for each thing that is missing, and nothing
when all of it is in place. An answer GitHub does not give counts as missing.

It needs the job's own token, with `actions: read` for the environments, and no key.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any, cast

# docs/runbooks/README.md, step 1, makes these.
RULES = {
    "pull_request": "a pull request for every change",
    "required_status_checks": "the check ci-ok",
    "update": "updates by the owner only",
    "non_fast_forward": "no force push",
    "deletion": "no deletion",
}
RULE_STEP = "docs/runbooks/README.md, step 1"


def ask(path: str) -> Any:
    """GitHub's answer, or None when there is none: missing, not allowed or not reachable."""
    done = subprocess.run(
        ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"],
        capture_output=True,
        text=True,
        check=False,
    )
    try:
        return json.loads(done.stdout) if done.returncode == 0 else None
    except ValueError:
        return None


def main_rule() -> list[str]:
    rules = ask("rules/branches/main?per_page=100")
    if not isinstance(rules, list):
        return [f"GitHub did not say how main is protected ({RULE_STEP})"]
    rules = cast("list[dict[str, Any]]", rules)
    found: set[str] = {rule["type"] for rule in rules}
    checks: set[str] = {
        check["context"]
        for rule in rules
        if rule["type"] == "required_status_checks"
        for check in rule["parameters"]["required_status_checks"]
    }
    if "ci-ok" not in checks:
        found.discard("required_status_checks")
    absent = [text for kind, text in RULES.items() if kind not in found]
    return [f"protect main: {', '.join(absent)} ({RULE_STEP})"] if absent else []


def only_main(name: str) -> list[str]:
    environment: dict[str, Any] = ask(f"environments/{name}") or {}
    policy: dict[str, Any] = environment.get("deployment_branch_policy") or {}
    if policy.get("custom_branch_policies"):
        answer: dict[str, Any] = ask(f"environments/{name}/deployment-branch-policies") or {}
        listed: list[dict[str, str]] = answer.get("branch_policies", [])
        if [(item["name"], item.get("type", "branch")) for item in listed] == [("main", "branch")]:
            return []
    return [f"make the environment {name}, for the branch main only"]


def asks_first(name: str) -> list[str]:
    environment: dict[str, Any] = ask(f"environments/{name}") or {}
    rules: list[dict[str, Any]] = environment.get("protection_rules", [])
    for rule in rules:
        if rule["type"] == "required_reviewers" and rule.get("reviewers"):
            return []
    return [f"make the environment {name}, with the owner as a required reviewer"]


def main(argv: list[str]) -> int:
    if not argv:
        raise SystemExit("name what to check")
    missing: list[str] = []
    for item in argv:
        kind, _, name = item.partition(":")
        if item == "main":
            missing += main_rule()
        elif kind == "only-main" and name:
            missing += only_main(name)
        elif kind == "asks" and name:
            missing += asks_first(name)
        else:
            raise SystemExit(f"unknown check: {item}")
    for line in missing:
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
