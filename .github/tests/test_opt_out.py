"""The one way out for a news outlet: a public form on GitHub, linked from /attributions."""

import re
from pathlib import Path
from typing import cast

import yaml

ROOT = Path(__file__).resolve().parents[2]
STRINGS = ROOT / "packages" / "ui" / "src" / "strings.ts"


def test_the_link_on_the_site_opens_a_form_that_exists_and_keeps_its_promises() -> None:
    link = re.search(r'optOutUrl: "(?P<url>[^"]+)"', STRINGS.read_text(encoding="utf-8"))
    assert link is not None
    url, _, template = link["url"].partition("?template=")
    assert url == "https://github.com/globalens/GlobaLens/issues/new"
    text = (ROOT / ".github" / "ISSUE_TEMPLATE" / template).read_text(encoding="utf-8")
    form = cast("dict[str, object]", yaml.safe_load(text))
    # What GitHub needs before it shows a file as a form.
    assert {"name", "description", "body"} <= set(form)
    body = cast("list[dict[str, object]]", form["body"])
    assert "site" in {field.get("id") for field in body}
    # Anyone can read an issue, so the form says so, and it asks for and shows no address.
    assert "public" in text.lower() and "72 hours" in text
    assert not re.search(r"[\w.+-]+@[\w-]+\.\w+", text)
