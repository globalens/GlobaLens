"""Say which commit the site is built from, for .github/workflows/site.yml (ADR-0038).

    python3 -I infra/ci/site_release.py globalens.<account>.workers.dev

deploy/prod.lock names it (deploy/README.md): `[release].source`. This writes `source=<commit>` to
the job's output when that commit can be deployed at that address, and otherwise a notice with what
is missing. It needs the repository's history and no key.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path


def git(*args: str) -> str | None:
    result = subprocess.run(["git", *args], capture_output=True, text=True, check=False)
    return result.stdout if result.returncode == 0 else None


def missing(lock: str, host: str) -> tuple[str | None, str]:
    """The release's commit, or None and the reason there is nothing to deploy."""
    release = tomllib.loads(lock).get("release")
    if release is None:
        return None, "deploy/prod.lock names no release yet"
    source = str(release.get("source", ""))
    if not re.fullmatch(r"[0-9a-f]{40}", source):
        raise SystemExit("::error title=site::deploy/prod.lock: [release].source is not a commit")
    # The lock approves a commit that was reviewed, and only main holds those.
    if git("merge-base", "--is-ancestor", source, "HEAD") is None:
        raise SystemExit(f"::error title=site::{source} is not a commit of main")
    if git("cat-file", "-e", f"{source}:apps/web/scripts/smoke.ts") is None:
        return None, f"{source} is older than the checks a deploy must pass"
    production = json.loads(git("show", f"{source}:apps/web/site.config.json") or "{}")[
        "production"
    ]
    if production["site"] != host or not production["dataPlane"]:
        return None, f"apps/web/site.config.json does not name {host} and its data at {source}"
    return source, ""


def main(argv: list[str]) -> int:
    source, reason = missing(Path("deploy/prod.lock").read_text(encoding="utf-8"), argv[0])
    if source is None:
        print(f"::notice title=site::Skipped: {reason} (docs/runbooks/site.md).")
        return 0
    print(f"The release is {source}.")
    if path := os.environ.get("GITHUB_OUTPUT"):
        with Path(path).open("a", encoding="utf-8") as file:
            file.write(f"source={source}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
