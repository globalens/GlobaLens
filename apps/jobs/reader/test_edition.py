"""A saved day for the free preview: what goes in the bundle, and what stays out (ADR-0037)."""

# PyArrow does not provide stubs for extension types.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

import hashlib
import json
import subprocess
import tarfile
from datetime import UTC, date, datetime
from pathlib import Path

import pyarrow as pa
import pytest
from gdelt import Stream
from gdelt.lang import from_srclc
from gdelt.title import title_hash
from worker import manifest
from worker.dataplane import object_key
from worker.shards import Article, point_shard, read_titles, title_shards
from worker.translation import Catalogue, Gloss, row_key

from apps.jobs.reader.edition import Selection, build_bundle, hosts_file

DAY = date(2026, 11, 14)
HOUR = datetime(2026, 11, 14, 10, tzinfo=UTC)
MAPS = {"basemap": b"PMTiles\x03 base", "geo": b"PMTiles\x03 geography"}
ROWS = [
    ("kept.example", "Synthetic harbour opens", "https://kept.example/a"),
    ("dropped.example", "Synthetic bridge closes", "https://www.dropped.example/b"),
    ("kept.example", "Synthetic market returns", "https://news.kept.example/c"),
]


def store(root: Path, kind: str, data: bytes, suffix: str, rows: int = 0) -> manifest.Ref:
    key = object_key(kind, HOUR, data, suffix).removeprefix("cdn/")
    (root / key).parent.mkdir(parents=True, exist_ok=True)
    (root / key).write_bytes(data)
    return manifest.Ref(key, len(data), rows)


def article(number: int, outlet: str, title: str, url: str, *, kind: int = 4) -> Article:
    spanish = from_srclc("spa")
    assert spanish is not None
    return Article(
        iv=120, key=number, lang=spanish.index, t=200, outlet=outlet, kind=kind, code="ES",
        lat=30 if kind == 4 else None, lon=40 if kind == 4 else None,
        title=title, url=url, title_hash=title_hash(title),
    )  # fmt: skip


@pytest.fixture
def plane(tmp_path: Path) -> Path:
    """One published pass with a city shard, a country shard and one English line."""
    root = tmp_path / "plane"
    articles = [article(n, *row) for n, row in enumerate(ROWS, 1)]
    only = article(
        9, "dropped.example", "Synthetic national note", "https://dropped.example/n", kind=1
    )
    host, title, url = ROWS[0]
    glosses = Catalogue(
        "synthetic",
        frozenset({host}),
        {row_key("es", title, url): (host, Gloss("Synthetic English line", "model", False))},
    )
    shard = point_shard([*articles, only])
    points = manifest.Points(
        store(root, "shards", shard.data, "arrow", len(articles)), shard.points, shard.areas
    )
    city, wide = title_shards([*articles, only], catalogue=glosses)
    assert wide is not None
    cells: dict[int, manifest.Ref] = {}
    for made in city:
        ref = store(root, "titles", made.data, "arrow", made.rows)
        cells.update(dict.fromkeys(made.cells, ref))
    country = store(root, "titles", wide.data, "arrow", wide.rows)
    unit = manifest.Unit(HOUR, (Stream.TRANSLATED,), points, manifest.TitleIndex(cells, country))
    head = manifest.PassManifest(7, HOUR, None, (unit,))
    pointer = manifest.Now(
        7, HOUR, store(root, "manifest", head.bytes(), "json").key,
        {Stream.ENGLISH: None, Stream.TRANSLATED: manifest.StreamClock(HOUR, HOUR)},
    )  # fmt: skip
    (root / "now.json").write_bytes(pointer.bytes())
    # Something in the source folder that no manifest names.
    (root / "live/notes.txt").write_text("private working notes")
    return root


@pytest.fixture
def maps(tmp_path: Path) -> Path:
    root = tmp_path / "maps"
    for kind, data in MAPS.items():
        (root / kind).mkdir(parents=True)
        (root / kind / f"{hashlib.sha256(data).hexdigest()[:32]}.pmtiles").write_bytes(data)
    return root


def pins() -> dict[str, dict[str, object]]:
    return {
        kind: {
            "key": f"{kind}/{hashlib.sha256(data).hexdigest()[:32]}.pmtiles",
            "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": len(data),
        }
        for kind, data in MAPS.items()
    }


def published(bundle: Path) -> dict[str, bytes]:
    with tarfile.open(bundle) as archive:
        members = archive.getmembers()
        assert all(member.isfile() for member in members)
        found: dict[str, bytes] = {}
        for member in members:
            handle = archive.extractfile(member)
            assert handle is not None
            found[member.name] = handle.read()
    return found


def titles(files: dict[str, bytes]) -> list[tuple[str, str | None, str | None]]:
    rows = [row for name, data in files.items() if "/titles/" in name for row in read_titles(data)]
    return sorted((r.outlet, r.title, r.gloss.text if r.gloss else None) for r in rows)


def test_the_bundle_holds_only_what_the_edition_names(plane: Path, maps: Path, tmp_path: Path):
    receipt = build_bundle(plane, maps, pins(), tmp_path / "day.tar.gz", DAY, Selection())
    files = published(tmp_path / "day.tar.gz")
    assert not any("notes" in name for name in files)
    assert {name.split("/")[0] for name in files} == {
        "now.json", "live", "reader-search", "basemap", "geo",
    }  # fmt: skip
    assert receipt["day"] == "2026-11-14"
    assert (receipt["headlines"], receipt["outlets"], receipt["english_lines"]) == (4, 2, 0)
    data = (tmp_path / "day.tar.gz").read_bytes()
    assert receipt["sha256"] == hashlib.sha256(data).hexdigest()
    assert receipt["bytes"] == len(data)
    # A receipt is committed to a public repository, so it carries counts and nothing else.
    assert "Synthetic" not in json.dumps(receipt) and "example" not in json.dumps(receipt)


def test_english_lines_stay_out_unless_asked_for(plane: Path, maps: Path, tmp_path: Path):
    build_bundle(plane, maps, pins(), tmp_path / "plain.tar.gz", DAY, Selection())
    plain = published(tmp_path / "plain.tar.gz")
    assert all(gloss is None for _, _, gloss in titles(plain))
    assert not any(b"Synthetic English line" in data for data in plain.values())

    chosen = Selection(english=lambda title: title.host == "kept.example")
    receipt = build_bundle(plane, maps, pins(), tmp_path / "english.tar.gz", DAY, chosen)
    assert receipt["english_lines"] == 1
    glossed = titles(published(tmp_path / "english.tar.gz"))
    assert [gloss for _, _, gloss in glossed if gloss] == ["Synthetic English line"]


def test_a_dropped_outlet_leaves_no_name_or_headline_behind(
    plane: Path, maps: Path, tmp_path: Path
):
    receipt = build_bundle(
        plane, maps, pins(), tmp_path / "day.tar.gz", DAY,
        Selection(drop=frozenset({"dropped.example"})),
    )  # fmt: skip
    files = published(tmp_path / "day.tar.gz")
    assert [title for _, title, _ in titles(files)] == [
        "Synthetic harbour opens", "Synthetic market returns",
    ]  # fmt: skip
    assert (receipt["headlines"], receipt["outlets"]) == (2, 1)
    # The country shard held only that outlet, so the manifest names no country shard at all.
    now = manifest.read_now(files["now.json"])
    head = manifest.read_pass_manifest(files[now.manifest])
    assert head.open[0].titles.country is None
    # An Arrow dictionary keeps values no row uses. Read the raw outlet dictionary, not the rows.
    for name, data in files.items():
        if "/titles/" in name:
            table = pa.ipc.open_stream(data).read_all()
            for chunk in table.column("outlet").chunks:
                assert "dropped.example" not in chunk.dictionary.to_pylist()
        else:
            assert b"dropped.example" not in data


def test_a_list_of_allowed_outlets_keeps_only_those(plane: Path, maps: Path, tmp_path: Path):
    only = Selection(only=frozenset({"kept.example"}))
    build_bundle(plane, maps, pins(), tmp_path / "day.tar.gz", DAY, only)
    kept = titles(published(tmp_path / "day.tar.gz"))
    assert {outlet for outlet, _, _ in kept} == {"kept.example"}


def test_the_same_edition_gives_the_same_bytes(plane: Path, maps: Path, tmp_path: Path):
    first = build_bundle(plane, maps, pins(), tmp_path / "a.tar.gz", DAY, Selection())
    second = build_bundle(plane, maps, pins(), tmp_path / "b.tar.gz", DAY, Selection())
    assert first["sha256"] == second["sha256"]


def test_the_wrong_day_and_the_wrong_map_are_refused(plane: Path, maps: Path, tmp_path: Path):
    with pytest.raises(ValueError, match="2026-11-14"):
        build_bundle(plane, maps, pins(), tmp_path / "x.tar.gz", date(2026, 11, 15), Selection())
    wrong = pins()
    wrong["geo"] = {**wrong["geo"], "sha256": "0" * 64}
    with pytest.raises(ValueError, match="geo"):
        build_bundle(plane, maps, wrong, tmp_path / "x.tar.gz", DAY, Selection())
    assert not (tmp_path / "x.tar.gz").exists()


def test_a_hosts_file_ignores_comments_and_refuses_an_address(tmp_path: Path):
    path = tmp_path / "hosts.txt"
    path.write_text("# asked us to stop\nwww.Dropped.example\n\nother.example  # note\n")
    assert hosts_file(path) == frozenset({"dropped.example", "other.example"})
    path.write_text("https://dropped.example/page\n")
    with pytest.raises(ValueError, match="line 1"):
        hosts_file(path)


def test_the_builder_never_writes_into_the_source(plane: Path, maps: Path, tmp_path: Path):
    before = {p: p.read_bytes() for p in plane.rglob("*") if p.is_file()}
    build_bundle(plane, maps, pins(), tmp_path / "day.tar.gz", DAY, Selection())
    assert {p: p.read_bytes() for p in plane.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize(
    ("outlet", "url", "stays"),
    [
        ("kept.example", "https://kept.example/a", True),
        # GDELT's name for the outlet, the link's host, and any host below either one.
        ("dropped.example", "https://kept.example/a", False),
        ("WWW.Dropped.example", "https://kept.example/a", False),
        ("kept.example", "https://dropped.example/a", False),
        ("kept.example", "https://www.dropped.example/a", False),
        ("kept.example", "https://news.dropped.example/a", False),
        ("news.dropped.example", None, False),
        # A name that only ends the same way is another outlet.
        ("notdropped.example", "https://notdropped.example/a", True),
        # A link nobody can read could be anyone's.
        ("kept.example", "https://[dropped.example/a", False),
    ],
)
def test_an_outlet_that_objected_is_left_out_under_every_name(
    outlet: str, url: str | None, stays: bool
):
    assert Selection(drop=frozenset({"dropped.example"})).keeps(outlet, url) is stays


def test_an_allowed_outlet_may_be_named_by_its_link_or_a_host_below_it():
    only = Selection(only=frozenset({"kept.example"}))
    assert only.keeps("news.kept.example", None)
    assert only.keeps("other.example", "https://kept.example/a")
    assert not only.keeps("other.example", "https://other.example/a")
    # The list of those who objected wins.
    both = Selection(drop=frozenset({"kept.example"}), only=frozenset({"kept.example"}))
    assert not both.keeps("kept.example", "https://kept.example/a")


def test_a_misspelt_name_to_leave_out_stops_the_run(plane: Path, maps: Path, tmp_path: Path):
    drop = frozenset({"dropped.example", "droped.example"})
    with pytest.raises(ValueError, match=r"from droped\.example: check the spelling"):
        build_bundle(plane, maps, pins(), tmp_path / "day.tar.gz", DAY, Selection(drop=drop))
    assert not (tmp_path / "day.tar.gz").exists()


def test_the_run_says_how_many_headlines_each_listed_outlet_had(
    plane: Path, maps: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
):
    receipt = build_bundle(
        plane, maps, pins(), tmp_path / "day.tar.gz", DAY,
        Selection(
            drop=frozenset({"dropped.example"}),
            only=frozenset({"kept.example", "absent.example"}),
        ),
    )  # fmt: skip
    said = capsys.readouterr()
    # An allowed outlet that is not in this day is no mistake, so it is only counted.
    assert said.err.splitlines() == [
        "absent.example: 0 headlines listed to keep",
        "dropped.example: 2 headlines left out",
        "kept.example: 2 headlines listed to keep",
    ]
    assert not said.out and "example" not in json.dumps(receipt)


def test_git_ignores_a_packed_day_wherever_it_is_written():
    root = Path(__file__).resolve().parents[3]
    for name in ("day-2026-11-14.tar.gz", "apps/web/day-2026-11-14.tar.gz"):
        done = subprocess.run(["git", "check-ignore", "--quiet", name], cwd=root, check=False)
        assert done.returncode == 0, f"git would offer to commit {name}"
