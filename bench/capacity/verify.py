"""Verify committed pointer, both sealed hours, reference lengths and content hashes."""

import hashlib
import json
import os
import re
from datetime import datetime, timedelta
from pathlib import Path

KEY = re.compile(r"live/dt=\d{4}-\d\d-\d\d/[a-z-]+/([a-f0-9]{32})\.(json|arrow)")


def checked(root: Path, key: str, size: int | None = None) -> bytes:
    match = KEY.fullmatch(key)
    if not match:
        raise ValueError("invalid immutable object key")
    data = (root / key).read_bytes()
    if size is not None and len(data) != size:
        raise ValueError("object length disagrees with its reference")
    if hashlib.sha256(data).hexdigest()[:32] != match[1]:
        raise ValueError("object hash disagrees with its key")
    return data


def main() -> None:
    from worker.db import connect

    cdn = Path("/data/store/cdn")
    now = json.loads((cdn / "now.json").read_bytes())
    manifest = json.loads(checked(cdn, now["manifest"]))
    sealed = json.loads(checked(cdn, manifest["hour"]))
    assert now["seq"] == manifest["seq"] and not manifest["open"]
    expected = json.loads(Path("/state/fixture.json").read_bytes())
    second = datetime.fromisoformat(expected["hour"])
    hours = [second - timedelta(hours=1), second]
    assert [h["hour"] for h in sealed["hours"]] == [h.strftime("%Y-%m-%dT%H:%M:%SZ") for h in hours]
    keys = {now["manifest"], manifest["hour"]}
    for at, hour in zip(hours, sealed["hours"], strict=True):
        times = [
            (at + timedelta(minutes=i)).strftime("%Y-%m-%dT%H:%M:%SZ") for i in range(0, 60, 15)
        ]
        assert hour["stamps"] == {"english": times, "translated": times}
        p, t = hour["points"], hour["titles"]
        checked(cdn, p["key"], p["bytes"])
        index = json.loads(checked(cdn, t["key"], t["bytes"]))
        assert index["hour"] == hour["hour"]
        keys.update((p["key"], t["key"]))
        for ref in [*index["cells"].values(), index["country"]]:
            if ref:
                checked(cdn, ref["key"], ref["bytes"])
                keys.add(ref["key"])
    with connect(os.environ["GL_DATABASE_URL"]) as conn:
        key = conn.execute(
            "select manifest_key from ingest.publish_pass where seq=%s and finished_at is not null",
            (now["seq"],),
        ).fetchone()
        assert key == ("cdn/" + now["manifest"],)
        counts = conn.execute(
            "select state::text, count(*) from ingest.interval group by state"
        ).fetchall()
        assert counts == [("published", len(expected["files"]))]
    print(
        json.dumps(
            {
                "seq": now["seq"],
                "published_intervals": counts[0][1],
                "sealed_hours": len(hours),
                "verified_objects": len(keys),
            }
        )
    )


if __name__ == "__main__":
    main()
