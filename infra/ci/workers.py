"""Delete Workers, for the workflows that take a page down (ADR-0037, ADR-0038).

    python3 -I infra/ci/workers.py delete globalens-preview
    python3 -I infra/ci/workers.py sweep

`delete` removes one Worker with every file in it. `sweep` removes the page of every pull request
that is no longer open. Both speak to Cloudflare's API with nothing but Python: taking something
down should not wait for an install. Only the names below can be deleted, so this can never remove
the site. CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID come from the environment.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from typing import Any

API = "https://api.cloudflare.com/client/v4"
PREVIEW = "globalens-preview"
PAGE = re.compile(r"globalens-pr-([1-9]\d*)")
# "This Worker does not exist on your account": the two codes Wrangler takes for it.
NOT_FOUND = {10007, 10090}


class Failed(Exception):
    pass


def call(method: str, path: str) -> tuple[Any, set[int]]:
    """Cloudflare's result, and the error codes it gave."""
    request = urllib.request.Request(
        f"{os.environ.get('CLOUDFLARE_API', API)}/accounts/"
        f"{os.environ['CLOUDFLARE_ACCOUNT_ID']}/workers/scripts{path}",
        method=method,
        headers={"Authorization": f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            if not body:
                return None, set()
    except urllib.error.HTTPError as error:
        body = error.read()
        status = error.code
    except OSError as error:
        raise Failed(f"Cloudflare could not be reached: {error}") from None
    else:
        status = 200
    try:
        answer = json.loads(body)
        if status == 200 and answer["success"]:
            return answer.get("result"), set()
        errors = [(error["code"], error["message"]) for error in answer["errors"]]
    except (ValueError, KeyError, TypeError):
        raise Failed(f"Cloudflare answered {status} with something unreadable") from None
    codes = {code for code, _ in errors}
    if codes and codes <= NOT_FOUND:
        return None, codes
    raise Failed(f"Cloudflare answered {status}: {errors}")


def delete(name: str) -> None:
    if name != PREVIEW and not PAGE.fullmatch(name):
        raise Failed(f"{name} is not a preview, so it is not deleted from here")
    _, codes = call("DELETE", f"/{name}?force=true")
    print(f"There was no {name}." if codes else f"Deleted {name}.")


def is_closed(number: str) -> bool:
    """True only when GitHub says so: a page is never deleted on a missing answer."""
    done = subprocess.run(
        ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/pulls/{number}", "--jq", ".state"],
        capture_output=True,
        text=True,
        check=False,
    )
    state = done.stdout.strip()
    if done.returncode != 0 or state not in ("open", "closed"):
        raise Failed(f"GitHub did not say whether pull request {number} is open")
    return state == "closed"


def sweep() -> None:
    answer, _ = call("GET", "")
    scripts: list[dict[str, str]] = answer or []
    pages = [match for script in scripts if (match := PAGE.fullmatch(script["id"]))]
    trouble: list[str] = []
    for page in pages:
        try:
            if is_closed(page[1]):
                delete(page[0])
            else:
                print(f"{page[0]} stays: its pull request is open.")
        except Failed as failure:
            trouble.append(str(failure))
    if trouble:
        raise Failed("; ".join(trouble))


def main(argv: list[str]) -> int:
    try:
        if len(argv) == 2 and argv[0] == "delete":
            delete(argv[1])
        elif argv == ["sweep"]:
            sweep()
        else:
            raise SystemExit(__doc__)
    except Failed as failure:
        print(f"::error title=workers::{failure}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
