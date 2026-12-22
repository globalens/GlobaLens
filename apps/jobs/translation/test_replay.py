"""Exercise the public manifest and Arrow contracts through a complete synthetic frozen replay."""

# PyArrow does not provide stubs for extension types.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

import hashlib
import json
import subprocess
from dataclasses import replace
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from pathlib import Path

import pyarrow as pa
import pytest
from gdelt import Stream
from gdelt.lang import from_srclc
from gdelt.title import title_hash
from worker import manifest
from worker.dataplane import object_key
from worker.shards import Article, point_shard, title_shards
from worker.translation import Gloss

from apps.jobs.translation.gloss import review_key
from apps.jobs.translation.input import Title
from apps.jobs.translation.install import LOCK
from apps.jobs.translation.pipeline import approved, draft, reviewed_lookup
from apps.jobs.translation.policy import Policies
from apps.jobs.translation.replay import Replay

DATE = datetime(2026, 11, 10, tzinfo=UTC)
TITLE = "El parque abre"


def put(root: Path, kind: str, data: bytes, suffix: str, count: int = 0) -> manifest.Ref:
    key = object_key(kind, DATE, data, suffix).removeprefix("cdn/")
    path = root / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return manifest.Ref(key, len(data), count)


def fixture(root: Path) -> Replay:
    es = from_srclc("spa")
    assert es is not None
    one = Article(
        iv=120,
        key=1,
        lang=es.index,
        t=200,
        outlet="ok.example",
        kind=4,
        code="ES",
        lat=30,
        lon=40,
        title=TITLE,
        url="https://ok.example/news",
        title_hash=title_hash(TITLE),
    )
    two = replace(one, key=2, outlet="reserved.example", url="https://reserved.example/news")
    articles = [one, two]
    cell, _ = title_shards(articles)
    ref = put(root, "titles", cell[0].data, "arrow", 2)
    index = manifest.TitleIndex(dict.fromkeys(cell[0].cells, ref), None)
    points = point_shard(articles)
    pref = manifest.Points(
        put(root, "shards", points.data, "arrow", 2), points.points, points.areas
    )
    index_ref = put(root, "hour", manifest.title_index_bytes(DATE, index), "json")
    hour = manifest.Hour(DATE, {Stream.ENGLISH: [], Stream.TRANSLATED: [DATE]}, pref, index_ref)
    history = put(root, "manifest", manifest.HourManifest(DATE, [hour]).bytes(), "json")
    unit = manifest.Unit(DATE, (Stream.TRANSLATED,), pref, index)
    head = manifest.PassManifest(7, DATE, history.key, [unit])
    now = manifest.Now(
        7,
        DATE,
        put(root, "manifest", head.bytes(), "json").key,
        {Stream.ENGLISH: None, Stream.TRANSLATED: None},
    )
    (root / "now.json").write_bytes(now.bytes())
    return Replay(root)


def policies(root: Path, *, reserve_all: bool = False) -> Policies:
    documents = {
        "ok.example": (
            "User-agent: *\nAllow: /\nDisallow: /private\n"
            "Disallow: /old/*/wire$\nAllow: /private/public"
        ),
        "reserved.example": "User-agent: *\nContent-Signal: search=yes, ai-input=no",
        "tdm.example": "User-agent: *\nTDM-Reservation: 1",
        "rsl.example": "User-agent: *\nLicense: https://rsl.example/rights.xml",
    }
    snapshot = {}
    headers = "HTTP/2 200\nContent-Type: text/plain\n"
    (root / "headers.txt").write_text(headers)
    for host, text in documents.items():
        (root / host).write_text(text)
        snapshot[host] = {
            "checked_on": "2026-11-10",
            "reserved": reserve_all,
            "robots": host,
            "headers": "headers.txt",
            "headers_sha256": hashlib.sha256(headers.encode()).hexdigest(),
            "sha256": hashlib.sha256(text.encode()).hexdigest(),
        }
    filename = root / "policies.json"
    filename.write_text(json.dumps(snapshot))
    return Policies(filename, date(2026, 11, 10))


def test_reserved_or_missing_or_wrong_host_never_enters_translation(tmp_path: Path):
    policy = policies(tmp_path)
    for host in ("reserved.example", "tdm.example", "rsl.example", "sub.ok.example"):
        assert not policy.permits(Title("es", TITLE, host, f"https://{host}/news"))
    assert not policy.permits(Title("es", TITLE, "ok.example", "https://ok.example/private/a"))
    for path in ("/news", "/private/public/page", "/old/p/wire-archive"):
        assert policy.permits(Title("es", TITLE, "ok.example", "https://ok.example" + path))
    for path in ("/old/path/wire", "/%70rivate/a"):
        assert not policy.permits(Title("es", TITLE, "ok.example", "https://ok.example" + path))


def test_no_model_process_starts_when_every_outlet_is_reserved(tmp_path: Path):
    destination = tmp_path / "empty.jsonl"
    assert (
        draft(
            fixture(tmp_path / "source"),
            policies(tmp_path, reserve_all=True),
            tmp_path / "no-installed-models",
            "es",
            destination,
            None,
        )
        == 0
    )
    assert destination.read_bytes() == b""


def test_atomic_replay_rewrites_only_the_eligible_copy_and_every_parent(tmp_path: Path):
    replay = fixture(tmp_path / "source")
    policy = policies(tmp_path)
    dest = tmp_path / "translated"
    original = (replay.source / "now.json").read_bytes()

    def lookup(row: Title) -> Gloss | None:
        return Gloss("The park opens", "synthetic-v1", False) if policy.permits(row) else None

    assert replay.publish(dest, lookup) == 1
    output = Replay(dest)
    assert output.now.manifest != replay.now.manifest
    assert output.head.hour != replay.head.hour
    assert output.now.streams == replay.now.streams
    assert output.head.open[0].points == replay.head.open[0].points
    for index in output.indexes():
        ref = next(iter(index.cells.values()))
        data = output.read(ref.key)
        assert len(data) == ref.bytes
        table = pa.ipc.open_stream(data).read_all()
        assert table["gloss"].to_pylist() == ["The park opens", None]
        assert table["title"].to_pylist() == [TITLE, TITLE]
    pointer = (dest / "now.json").read_bytes()
    assert replay.publish(dest, lookup) == 1
    assert (dest / "now.json").read_bytes() == pointer
    assert (replay.source / "now.json").read_bytes() == original
    with pytest.raises(ValueError, match="separate destination"):
        replay.publish(replay.source, lookup)


def test_unreviewed_or_changed_candidates_are_withheld(tmp_path: Path):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    item = {"title": TITLE, "model": model, "language": "es", "text": "The park opens"}
    source = tmp_path / "draft.jsonl"
    source.write_text(json.dumps(item))
    key = review_key("es", model, TITLE, item["text"])
    assert not approved([source], set(), {})
    assert approved([source], {key}, {})["es"][TITLE].text == item["text"]
    item["text"] = "The park closes"
    source.write_text(json.dumps(item))
    assert not approved([source], {key}, {})


def test_current_catalogue_fails_closed_on_missing_or_stale_outlet_policy(tmp_path: Path):
    from worker.translation import CatalogueFile, row_key

    es = from_srclc("spa")
    assert es
    path = tmp_path / "catalogue.json"
    file = CatalogueFile(path)
    when = date(2026, 11, 10)
    assert not file.current(when).rows
    key = row_key("es", TITLE, "https://ok.example/news")
    doc = {
        "v": 1,
        "outlets": {"ok.example": {"reserved": False, "checked_on": "2026-11-10"}},
        "rows": {key: ["ok.example", "The park opens", "test", False]},
    }
    path.write_text(json.dumps(doc))
    assert file.current(when).get(es.index, TITLE, "https://ok.example/news", "ok.example")
    assert not file.current(when).get(es.index, TITLE, "https://ok.example/mirror", "ok.example")
    assert not file.current(date(2026, 11, 18)).rows
    doc["outlets"] = {}
    path.write_text(json.dumps(doc))
    assert not file.current(when).rows
    path.write_text("{")
    assert not file.current(when).rows


def test_policy_header_reservation_stops_model_input(tmp_path: Path):
    policies(tmp_path)
    headers = "HTTP/2 200\nTDM-Reservation: 1\n"
    (tmp_path / "headers.txt").write_text(headers)
    path = tmp_path / "policies.json"
    doc = json.loads(path.read_text())
    for record in doc.values():
        record["headers_sha256"] = hashlib.sha256(headers.encode()).hexdigest()
    path.write_text(json.dumps(doc))
    assert not Policies(path, date(2026, 11, 10)).permits(
        Title("es", TITLE, "ok.example", "https://ok.example/news")
    )


def test_lake_input_can_prepare_glosses_before_a_reader_pointer_exists(tmp_path: Path):
    from gdelt import parse_gkg
    from worker import lake
    from worker.ledger.keys import lake_keys

    from apps.jobs.translation.input import LakeIntervals

    line = [""] * 27
    line[0:5] = [
        "20261110000000-T1",
        "20261110000000",
        "1",
        "ok.example",
        "https://ok.example/news",
    ]
    line[10] = "4#Lyon, France#FR#FRB9#69#45.75#4.85#-1445171#58"
    line[25] = "srclc:spa;eng:GT-SPA 1.0"
    line[26] = "<PAGE_TITLE>El parque abre</PAGE_TITLE>"
    parsed = parse_gkg(("\t".join(line) + "\n").encode())
    facts, display = lake.build(parsed.rows, parsed.stats)
    for copy in (1, 0):
        keys = lake_keys(Stream.TRANSLATED, DATE, facts, display, copy=copy)
        for key, data in zip(keys, (facts, display), strict=True):
            path = tmp_path / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        source = LakeIntervals([tmp_path / keys[0]])
        titles = [Title("es", TITLE, "ok.example", "https://ok.example/news")]
        assert list(source.titles()) == titles
    (tmp_path / keys[1]).write_bytes(b"changed display")
    with pytest.raises(ValueError, match="content key"):
        list(source.titles())


def test_offline_review_sheet_displays_arbitrary_titles_as_inert_text(tmp_path: Path):
    import base64
    from html.parser import HTMLParser

    from apps.jobs.translation.review import report

    class Scripts(HTMLParser):
        def __init__(self):
            super().__init__()
            self.scripts: list[str] = []
            self.in_script = False

        def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
            if tag == "script":
                self.scripts.append("")
                self.in_script = True

        def handle_data(self, data: str):
            if self.in_script:
                self.scripts[-1] += data

        def handle_endtag(self, tag: str):
            if tag == "script":
                self.in_script = False

    title = "El parque </script><p>abre</p>"
    item = {
        "language": "es",
        "model": "synthetic",
        "title": title,
        "text": "The park opens",
        "key": "0" * 64,
        "valid": True,
    }
    source = tmp_path / "drafts.jsonl"
    source.write_text(json.dumps(item))
    dest = tmp_path / "review.html"
    report([source], dest, 1)
    page = dest.read_text()
    parsed = Scripts()
    parsed.feed(page)
    data, script = parsed.scripts
    assert json.loads(data)[0]["title"] == title
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in page
    assert title not in page


def test_unreadable_snapshot_withholds_only_that_publisher(tmp_path: Path):
    policies(tmp_path)
    source = tmp_path / "policies.json"
    doc = json.loads(source.read_text())
    broken = b"User-agent: *\n#\xff"
    (tmp_path / "invalid.txt").write_bytes(broken)
    doc["broken.example"] = {
        **doc["ok.example"],
        "robots": "invalid.txt",
        "sha256": hashlib.sha256(broken).hexdigest(),
    }
    source.write_text(json.dumps(doc))
    result = Policies(source, date(2026, 11, 10))
    assert result.permits(Title("es", TITLE, "ok.example", "https://ok.example/news"))
    assert not result.permits(Title("es", TITLE, "broken.example", "https://broken.example/news"))
    source.unlink()
    assert not Policies(source, date(2026, 11, 10)).outlets


def test_prepare_reuses_model_results_and_revokes_before_more_work(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from types import SimpleNamespace

    from apps.jobs.translation import pipeline
    from apps.jobs.translation.prepare import prepare

    replay = fixture(tmp_path / "source")
    policy = policies(tmp_path)
    state = tmp_path / "private"
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    review = tmp_path / "review.json"
    key = review_key("es", model, TITLE, "The park opens")
    review.write_text(json.dumps({"reviewed_outputs": [key]}))
    calls: list[str] = []

    def model_run(*args: object, **options: object):
        calls.append(str(options["input"]))
        return SimpleNamespace(returncode=0, stdout='["The park opens"]\n')

    monkeypatch.setattr(pipeline.subprocess, "run", model_run)
    assert prepare(replay, policy, tmp_path, ["es"], state, review) == (1, 1)
    assert prepare(replay, policy, tmp_path, ["es"], state, review) == (0, 1)
    assert len(calls) == 1
    assert prepare(
        replay, policies(tmp_path, reserve_all=True), tmp_path, ["es"], state, review
    ) == (0, 0)
    assert len(calls) == 1
    assert (state / "drafts.jsonl").read_text() == ""
    assert not json.loads((state / "catalogue.json").read_text())["rows"]


def study(model: str) -> dict[str, object]:
    return {"es": {"model": model, "total": 200, "adequate": 190, "human_checked": 40}}


def judged(model: str, text: str, judgment: str) -> dict[str, str]:
    return {
        "language": "es",
        "model": model,
        "headline": review_key("es", model, TITLE, ""),
        "key": review_key("es", model, TITLE, text),
        "judgment": judgment,
    }


def shown(tmp_path: Path, review: object, *texts: str) -> str | None:
    """The English line a reader gets for the title, under this review file and these drafts."""
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    drafts = tmp_path / "drafts.jsonl"
    item = {"language": "es", "model": model, "title": TITLE}
    drafts.write_text("".join(json.dumps(item | {"text": text}) + "\n" for text in texts))
    file = tmp_path / "review.json"
    file.write_text(json.dumps(review))
    lookup = reviewed_lookup(policies(tmp_path), [drafts], file)
    title = next(t for t in fixture(tmp_path / "source").titles() if policies(tmp_path).permits(t))
    gloss = lookup(title)
    return gloss.text if gloss else None


def withheld(tmp_path: Path, review: object) -> bool:
    return shown(tmp_path, review, "The park opens") is None


@pytest.mark.parametrize(
    ("judgments", "out"),
    [
        ([], False),
        (["adequate"], False),
        (["misleading"], True),
        (["unsure"], True),
        (["misleading", "adequate"], True),
        (["adequate", "misleading"], True),
    ],
)
def test_a_line_a_reviewer_did_not_pass_stays_out_of_an_approved_language(
    tmp_path: Path, judgments: list[str], out: bool
):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    rows = [judged(model, "The park opens", j) for j in judgments]
    assert withheld(tmp_path, {"assessments": study(model), "judgments": rows}) is out


def test_a_rejection_outweighs_an_exact_approval(tmp_path: Path):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    key = review_key("es", model, TITLE, "The park opens")
    review = {"reviewed_outputs": [key], "judgments": [{"key": key, "judgment": "misleading"}]}
    assert withheld(tmp_path, review)


@pytest.mark.parametrize(
    "judgments", [{}, None, ["x"], [{"judgment": "misleading"}], [{"key": "k", "judgment": "bad"}]]
)
def test_judgments_that_cannot_be_read_withhold_every_line(tmp_path: Path, judgments: object):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    assert withheld(tmp_path, {"assessments": study(model), "judgments": judgments})


def test_a_rejected_headline_stays_out_when_a_rerun_words_it_differently(tmp_path: Path):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    old, new = "The park opens", "The park is opening"
    review: dict[str, object] = {
        "assessments": study(model),
        "judgments": [judged(model, old, "misleading")],
    }
    assert shown(tmp_path, review, new) is None
    assert shown(tmp_path, review, old, new) is None
    # A person who reads the new wording can pass it, and only it.
    review["reviewed_outputs"] = [review_key("es", model, TITLE, new)]
    assert shown(tmp_path, review, old, new) == new
    assert shown(tmp_path, review, new, old) == new
    assert shown(tmp_path, review, "The park opens up") is None


def test_an_approved_language_needs_every_judgment_under_the_name_the_code_reads(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
):
    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    no = [judged(model, "The park opens", "misleading")]
    assert not withheld(tmp_path, {"assessments": study(model), "judgments": []})
    assert capsys.readouterr().err == ""
    for review in (
        {"assessments": study(model)},
        {"assessments": study(model), "opening_judgments": no},
        {"assessments": study(model), "judgments": [], "opening_judgments": no},
        {"assessments": study(model), "judgments": [], "later": {"es": no}},
    ):
        assert withheld(tmp_path, review)
        assert "nothing is published" in capsys.readouterr().err
    # A rejection that does not say which headline it is about could miss its next wording.
    del no[0]["headline"]
    unnamed: dict[str, object] = {"assessments": study(model), "judgments": no}
    assert shown(tmp_path, unnamed, "The park is opening") is None


class Scripts(HTMLParser):
    """The text of each script element of a page."""

    def __init__(self, page: str) -> None:
        super().__init__()
        self.found: list[str] = []
        self.feed(page)
        self.close()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "script":
            self.found.append("")

    def handle_data(self, data: str) -> None:
        if self.cdata_elem == "script":
            self.found[-1] += data


def test_what_the_worksheet_saves_is_what_the_publisher_reads(tmp_path: Path):
    """Runs the page's own script on a stand-in for its document, and rejects the first line."""
    from apps.jobs.translation.review import report

    model = json.loads(LOCK.read_text())["models"]["es"]["revision"]
    item = {"language": "es", "model": model, "title": TITLE, "text": "The park opens"}
    item["key"] = review_key("es", model, TITLE, "The park opens")
    sheet = tmp_path / "sheet.jsonl"
    sheet.write_text(json.dumps(item | {"valid": True}))
    report([sheet], tmp_path / "review.html", 1)
    data, script = Scripts((tmp_path / "review.html").read_text()).found
    stand_in = """
      const made = {};
      const grades = ["adequate", "misleading", "unsure"].map((grade) => element({ grade }));
      function element(dataset = {}) {
        const on = {};
        return { dataset, append() {}, setAttribute() {}, value: "es",
          addEventListener: (name, run) => { on[name] = run; }, click: () => on.click?.() };
      }
      globalThis.document = {
        getElementById: (id) => made[id] ??= element(),
        createElement: () => element(),
        querySelectorAll: () => grades,
      };
      globalThis.Blob = class { constructor(parts) { console.log(parts[0]); } };
      URL.createObjectURL = () => "blob:"; URL.revokeObjectURL = () => {};
    """
    run = (
        f"{stand_in}\ndocument.getElementById('data').textContent = {json.dumps(data)};\n{script}\n"
        "grades[1].click(); document.getElementById('save').click();"
    )
    run = run.replace('"use strict";', "")
    saved = subprocess.run(["node", "-e", run], capture_output=True, text=True, check=True).stdout
    review = json.loads(saved) | {"assessments": study(model)}
    assert review["judgments"] == [judged(model, "The park opens", "misleading")]
    assert shown(tmp_path, review, "The park is opening") is None
