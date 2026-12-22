"""The run that erases the server, against stand-ins for OVH, R2 and the public pointer."""

import base64
import gzip
import hashlib
import http.client
import io
import json
import re
import shutil
import subprocess
import urllib.error
import urllib.request
import zipfile
from datetime import UTC, datetime
from email.message import Message
from pathlib import Path
from typing import Any, cast

import pytest
import yaml
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]
from worker import backup
from worker.backup import FolderBackups
from worker.prodlock import IMAGE_PREFIX, IMAGES, Release

from deploy.firstboot.firstboot import (
    BUNDLE_SECRETS,
    BUNDLE_SETTINGS,
    parse_bundle,
    parse_token,
    unseal,
)
from deploy.rebuild import server as rebuild
from deploy.rebuild.server import Server, Stop, Unclear
from deploy.release import proposal

ROOT = Path(__file__).resolve().parents[3]
SETTINGS = {"GL_NOW_JSON": "https://cdn.example/now.json", "GL_R2_ACCOUNT_ID": "0" * 32}
SECRETS = {name: f"private-{name}" for name in BUNDLE_SECRETS}
SERVICE = "vps-private.example"


class Store:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {"server/left-by-a-killed-run.json": b"old", "p1/x": b"-"}
        self.uploaded: list[bytes] = []

    def list_objects_v2(self, Bucket: str, Prefix: str) -> dict[str, Any]:
        found = [{"Key": key} for key in self.objects if key.startswith(Prefix)]
        return {"Contents": found} if found else {}

    def delete_object(self, Bucket: str, Key: str) -> None:
        del self.objects[Key]

    def put_object(self, Bucket: str, Key: str, Body: bytes) -> None:
        assert Bucket == "globalens-boot" and Key.startswith("server/")
        self.objects[Key] = Body
        self.uploaded.append(Body)

    def generate_presigned_url(self, method: str, target: dict[str, str], seconds: int) -> str:
        assert method == "get_object" and seconds <= 1800
        return f"https://r2.example/{target['Key']}?signature=private"


class Public:
    """The bucket globalens-cdn. `refuses` is what R2 answers instead of looking."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.refuses = ""

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        assert Bucket == "globalens-cdn"
        code = self.refuses or ("" if Key in self.objects else "NoSuchKey")
        if code:
            raise ClientError({"Error": {"Code": code, "Message": "private"}}, "GetObject")
        return {"Body": io.BytesIO(self.objects[Key])}

    def put_object(self, Bucket: str, Key: str, Body: bytes) -> None:
        assert Bucket == "globalens-cdn" and Key != "now.json"
        self.objects[Key] = Body

    def delete_object(self, Bucket: str, Key: str) -> None:
        del self.objects[Key]

    def list_objects_v2(self, Bucket: str, Prefix: str, MaxKeys: int) -> dict[str, Any]:
        assert Bucket == "globalens-cdn"
        found = [{"Key": key} for key in self.objects if key.startswith(Prefix)]
        return {"Contents": found[:MaxKeys]} if found else {}


class Private(Public):
    """The bucket globalens-exports, as far as the run itself uses it."""

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        assert Bucket == "globalens-exports"
        return super().get_object("globalens-cdn", Key)

    def put_object(self, Bucket: str, Key: str, Body: bytes) -> None:
        assert Bucket == "globalens-exports" and not Key.startswith("ledger/")
        self.objects[Key] = Body

    def delete_object(self, Bucket: str, Key: str) -> None:
        assert Bucket == "globalens-exports" and not Key.startswith("ledger/")
        self.objects.pop(Key, None)  # R2 says nothing if there is none


class World:
    """OVH and the public pointer. `states` are the task's answers, one for each question."""

    def __init__(self, tmp_path: Path) -> None:
        self.states = ["todo", "doing", "done"]
        self.busy: list[int] = []
        self.systems = {"id-12": "Debian 12", "id-13": "Debian 13"}
        self.pointers: list[dict[str, Any] | None] = [None, None, {"seq": 1}]
        self.posts: list[dict[str, Any]] = []
        self.lost = False
        self.refused = False
        self.closed: set[str] = set()
        self.now = 0.0
        self.store = Store()
        self.public = Public()
        self.private = Private()
        self.main = ["a" * 40]  # what main is, each time it is asked
        self.address = "https://cdn.example/"  # where the bucket is public
        for name in (
            "deploy/rebuild/post-install.sh.in",
            "deploy/firstboot/firstboot.py",
            "deploy/firstboot/firewall.nft",
        ):
            (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
            (tmp_path / name).write_bytes((ROOT / name).read_bytes())
        self.lock = tmp_path / "deploy/prod.lock"
        images = {name: f"{IMAGE_PREFIX}{name}@sha256:{'b' * 64}" for name in IMAGES}
        self.lock.write_text(proposal('primary = "paid"\n', Release("a" * 40, images)))
        self.server = Server(
            SERVICE, SETTINGS, SECRETS, self.call, self.store, self.public,
            FolderBackups(tmp_path / "exports"), self.private,
            commits=lambda: ("a" * 40, self.main.pop(0) if self.main[1:] else self.main[0]),
            today=lambda: datetime(2026, 12, 21, 10, 7, tzinfo=UTC),
            published=self.published,
            pullable=lambda reference: reference not in self.closed,
            sleep=self.sleep, clock=lambda: self.now, root=tmp_path,
        )  # fmt: skip

    def published(self, url: str) -> dict[str, Any] | None:
        if url == self.address + "now.json":
            return self.pointers.pop(0) if self.pointers[1:] else self.pointers[0]
        data = self.public.objects.get(url.removeprefix(self.address))
        return json.loads(data) if data else None

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def call(self, method: str, route: str, body: dict[str, Any] | None = None) -> Any:
        route = route.removeprefix(f"/vps/{SERVICE}")
        if method == "POST":
            assert route == "/rebuild" and body is not None
            if self.refused:
                raise urllib.error.HTTPError(route, 403, "", Message(), io.BytesIO())
            self.posts.append(body)
            if self.lost:
                raise TimeoutError
            return {"id": 7, "state": "todo", "type": "reinstallVm"}
        if route.startswith("/tasks?"):
            return self.busy
        if route == "/tasks/7":
            state = self.states.pop(0) if self.states[1:] else self.states[0]
            if state == "a dropped connection":
                raise ConnectionResetError
            if state == "half an answer":
                raise http.client.IncompleteRead(b"x", 5)
            if state == "nonsense":
                return []
            return {"state": state}
        if route == "/images/available":
            return list(self.systems)
        image = route.removeprefix("/images/available/")
        return {"id": image, "name": self.systems[image]}


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


def test_it_installs_once_waits_for_the_pointer_and_leaves_nothing(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    world.server.rebuild()
    (body,) = world.posts
    assert body["imageId"] == "id-13" and set(body) == {"imageId", "postInstallScript"}
    script = body["postInstallScript"]
    assert '/firstboot.py" install' in script

    encoded = re.search(r"<<'INPUT' > \"\$bootstrap/token\"\n(.+)\nINPUT", script)
    assert encoded
    token = parse_token(base64.b64decode(encoded[1]).decode())
    (uploaded,) = world.store.uploaded
    assert token.url.startswith("https://r2.example/server/")
    assert parse_bundle(unseal(uploaded, token)).secrets == SECRETS
    # Whoever can read the bucket, and not the script, finds nothing in the file.
    assert not any(value.encode() in uploaded for value in [*SECRETS.values(), token.key])
    assert set(world.store.objects) == {"p1/x"}  # its own file and the old one; nothing else

    # Neither OVH's copy of the script nor the public log holds a secret.
    parts = [gzip.decompress(base64.b64decode(p)) for p in re.findall(r"^H4sI.+$", script, re.M)]
    assert len(parts) == 2
    assert not any(value in script for value in SECRETS.values())
    said = capsys.readouterr().out
    assert "private" not in said and "r2.example" not in said and "the server publishes" in said


def _moved_on(world: World) -> None:
    world.main = ["b" * 40]


def _busy(world: World) -> None:
    world.busy = [3]


def _another_pointer(world: World) -> None:
    world.public.objects["now.json"] = b"{}"


def _still_public(world: World) -> None:
    world.pointers = [{"seq": 9}]


def _wrong_path(world: World) -> None:
    """The server publishes, and the variable names an address that answers 404."""
    world.server.settings = SETTINGS | {"GL_NOW_JSON": "https://cdn.example/cdn/now.json"}


def _wrong_name(world: World) -> None:
    world.server.settings = SETTINGS | {"GL_NOW_JSON": "https://cdn.example/new.json"}


def _another_bucket(world: World) -> None:
    world.address = "https://old.example/"


def _no_such_bucket(world: World) -> None:
    world.public.refuses = "NoSuchBucket"


def _no_access(world: World) -> None:
    world.public.refuses = "AccessDenied"


def _drill(world: World) -> None:
    drill = 'primary = "paid"\n[drill]\nnode = "paid"\nservices = ["publish"]\n'
    world.lock.write_text(world.lock.read_text().replace('primary = "paid"\n', drill))


def _other_system(world: World) -> None:
    world.systems = {"id-12": "Debian 12"}


def _closed(world: World) -> None:
    world.closed = {f"{IMAGE_PREFIX}worker@sha256:{'b' * 64}"}


def _no_release(world: World) -> None:
    world.lock.write_text('primary = "paid"\n')


def _not_primary(world: World) -> None:
    world.lock.write_text(world.lock.read_text().replace('"paid"', '"free"'))


def _no_secret(world: World) -> None:
    world.server.secrets = {k: v for k, v in SECRETS.items() if k != "healthcheck_url"}


@pytest.mark.parametrize(
    ("change", "why"),
    [
        (_moved_on, "main has moved on"),
        (_busy, "still working"),
        (_another_pointer, "not one that this release can read"),
        (_still_public, "still sees a now.json"),
        (_wrong_path, "not the public address"),
        (_wrong_name, "does not end in /now.json"),
        (_another_bucket, "not the public address"),
        (_no_such_bucket, "NoSuchBucket"),
        (_no_access, "AccessDenied"),
        (_drill, "remove its \\[drill\\] first"),
        (_other_system, "Debian 13 is needed"),
        (_closed, "not public in GitHub's registry: worker"),
        (_no_release, "merge the release pull request first"),
        (_not_primary, "names free primary"),
        (_no_secret, "healthcheck_url"),
    ],
)
def test_it_erases_nothing_when_something_is_not_ready(world: World, change: Any, why: str) -> None:
    change(world)
    with pytest.raises(Stop, match=why):
        world.server.rebuild()
    assert world.posts == [] and world.store.uploaded == []
    assert set(world.store.objects) == {"p1/x"}  # not even what a killed run left
    assert set(world.public.objects) <= {"now.json"}


# --- a server that has published ---------------------------------------------------------------


class Published:
    """Seven passes in the public bucket, each with its journal, and the backups of two nights."""

    def __init__(self, world: World, folder: Path) -> None:
        self.world, self.objects = world, world.public.objects
        self.names: list[str] = []
        for seq in range(1, 8):
            previous = self.names[-1] if self.names else None
            record = {"v": 1, "seq": seq, "after": seq - 1, "previous": previous}
            record["manifest"] = a_manifest(seq)
            data = json.dumps(record).encode()
            name = f"journal/dt=2026-12-21/{hashlib.sha256(data).hexdigest()[:32]}.json"
            self.objects[name] = data
            self.names.append(name)
        clock = {"stamp": "2026-12-21T10:00:00Z", "listed_at": "2026-12-21T10:05:00Z"}
        pointer = {
            "v": 1,
            "seq": 7,
            "written_at": "2026-12-21T10:06:00Z",
            "manifest": a_manifest(7),
            "streams": {"english": clock, "translated": clock},
            "journal": self.names[-1],
        }
        self.objects["now.json"] = json.dumps(pointer).encode()
        # What the public sees: before, just after the installation, and then the new server's.
        world.pointers = [{"seq": 9}, {"seq": 9}, {"seq": 10}]

        self.key, self.kept = folder / "key", FolderBackups(folder / "exports")
        made = ["age-keygen", "-o", str(self.key)]
        subprocess.run(made, check=True, capture_output=True, timeout=30)
        world.server.secrets = SECRETS | {"backup_key": self.key.read_text().splitlines()[-1]}
        world.private.objects[rebuild.INSTALLED] = world.server.mark()
        for day, seq in ((20, 2), (21, 5)):
            self.keep(day, a_backup(seq))

    def keep(self, day: int, data: bytes) -> None:
        """The backup of one night."""
        name = backup.name_at(datetime(2026, 12, day, 2, 40, tzinfo=UTC))
        self.kept.put(name, backup.seal(data, self.key))


def a_manifest(seq: int, history: str = "a") -> str:
    return f"live/dt=2026-12-21/manifest/{history}{seq:031x}.json"


def a_backup(seq: int, history: str = "a") -> bytes:
    """A backup with every pass up to `seq`, and one that was reserved and not finished."""
    out = io.BytesIO()
    passes = (
        "".join(f"cdn/{a_manifest(n, history)},{n}\n" for n in range(1, seq + 1)) + f",{seq + 1}\n"
    )
    files = dict.fromkeys(backup.TABLES, b"") | {"ingest.publish_pass": passes.encode()}
    tables: dict[str, Any] = {
        name: {
            "columns": ["manifest_key", "seq"],
            "rows": 0,
            "sha256": hashlib.sha256(data).hexdigest(),
        }
        for name, data in files.items()
    }
    header = {"v": 1, "taken_at": "-", "last_seq": seq, "tables": tables}
    with zipfile.ZipFile(out, "w") as archive:
        for name, data in files.items():
            archive.writestr(f"{name}.csv", data)
        archive.writestr("header.json", json.dumps(header))
    return out.getvalue()


@pytest.fixture
def past(world: World, tmp_path: Path) -> Published:
    return Published(world, tmp_path)


def test_a_server_that_has_published_is_installed_again_and_must_go_further(
    past: Published, capsys: pytest.CaptureFixture[str]
) -> None:
    before = dict(past.objects)
    past.world.server.rebuild()
    assert len(past.world.posts) == 1 and past.objects == before
    said = capsys.readouterr().out
    assert "pass 7 is public; a backup up to pass 5, and the journal has the other 2" in said


def test_the_old_servers_last_pass_is_not_taken_for_the_new_servers(past: Published) -> None:
    past.world.pointers = [{"seq": 9}]
    with pytest.raises(Stop, match="published nothing"):
        past.world.server.rebuild()


def _damage_newest(past: Published) -> None:
    (past.world.server.root / "exports" / past.kept.names()[0]).write_bytes(b"x")


def _lose_backups(past: Published) -> None:
    shutil.rmtree(past.world.server.root / "exports")


def _another_history(*passes: int) -> Any:
    """Newer backups of another ledger, whose pass numbers are in the journal too."""

    def change(past: Published) -> None:
        for day, seq in enumerate(passes, 22):
            past.keep(day, a_backup(seq, "b"))

    return change


def _another_key(past: Published) -> None:
    past.key.unlink()
    made = ["age-keygen", "-o", str(past.key)]
    subprocess.run(made, check=True, capture_output=True, timeout=30)
    past.world.server.secrets["backup_key"] = past.key.read_text().splitlines()[-1]


def _drop(*passes: int) -> Any:
    def change(past: Published) -> None:
        for seq in passes:
            del past.objects[past.names[seq - 1]]

    return change


def _damage(past: Published) -> None:
    past.objects[past.names[5]] += b" "


@pytest.mark.parametrize(
    ("changes", "said"),
    [
        ((_drop(1, 2, 3, 4),), "a backup up to pass 5, and the journal has the other 2"),
        ((_damage_newest,), "a backup up to pass 2, and the journal has the other 5"),
        ((_lose_backups,), "no backup can be used, and the journal has the other 7"),
        # The new server refuses these too, and goes on to the next older one.
        ((_another_history(6),), "a backup up to pass 5, and the journal has the other 2"),
        ((_another_history(6, 7),), "a backup up to pass 5, and the journal has the other 2"),
    ],
)
def test_either_source_may_be_worse_than_it_should_be(
    past: Published, capsys: pytest.CaptureFixture[str], changes: Any, said: str
) -> None:
    for change in changes:
        change(past)
    past.world.server.rebuild()
    assert said in capsys.readouterr().out and len(past.world.posts) == 1


@pytest.mark.parametrize(
    "changes",
    [
        (_drop(6),),  # a gap that no backup covers
        (_drop(7),),
        (_damage,),
        (_lose_backups, _drop(1)),  # neither goes back far enough
        (_another_key, _drop(3)),
        (_lose_backups, _another_history(6), _drop(1)),  # the only backup is another ledger's
        (_lose_backups, _another_history(7), _drop(1)),
    ],
)
def test_a_ledger_that_could_not_come_back_is_never_erased(past: Published, changes: Any) -> None:
    for change in changes:
        change(past)
    before = dict(past.objects)
    with pytest.raises(Stop, match="could not be restored, so it is not erased"):
        past.world.server.rebuild()
    assert past.world.posts == [] and past.world.store.uploaded == []
    assert past.objects == before


def _unlisted(past: Published) -> None:
    class Broken(FolderBackups):
        def names(self) -> list[str]:
            raise ConnectionError("private")

    past.world.server.backups = Broken(past.world.server.root / "exports")


@pytest.mark.parametrize(
    ("change", "why"),
    [(_another_key, "may be another key than theirs"), (_unlisted, "cannot be listed")],
)
def test_backups_are_only_given_up_on_the_owners_word(
    past: Published, capsys: pytest.CaptureFixture[str], change: Any, why: str
) -> None:
    change(past)
    with pytest.raises(Stop, match=why):
        past.world.server.rebuild()
    assert past.world.posts == [] and past.world.store.uploaded == []
    past.world.server.without_backup = True
    past.world.server.rebuild()
    assert len(past.world.posts) == 1
    assert "no backup can be used, and the journal has the other 7" in capsys.readouterr().out


def test_another_server_must_have_stopped_publishing_first(past: Published) -> None:
    # A new name in OVH_SERVICE, while the server before it still runs.
    past.world.private.objects[rebuild.INSTALLED] = b"another server"
    with pytest.raises(Stop, match="another server may be publishing"):
        past.world.server.rebuild()
    assert past.world.posts == [] and past.world.store.uploaded == []
    past.world.server.today = lambda: datetime(2026, 12, 21, 10, 37, tzinfo=UTC)
    past.world.server.rebuild()
    assert len(past.world.posts) == 1


@pytest.mark.parametrize("before", [b"another server", None])
def test_a_green_run_notes_which_server_it_installed(past: Published, before: Any) -> None:
    past.world.private.objects = {rebuild.INSTALLED: before} if before else {}
    past.world.server.today = lambda: datetime(2026, 12, 22, tzinfo=UTC)
    past.world.server.rebuild()
    (noted,) = past.world.private.objects.values()
    assert noted == past.world.server.mark() and SERVICE.encode() not in noted


def _refused(world: World) -> None:
    world.refused = True


def _lost(world: World) -> None:
    world.lost = True


def _failed(world: World) -> None:
    world.states = ["error"]


def _mute(world: World) -> None:
    world.pointers = [{"seq": 9}]


@pytest.mark.parametrize("before", ["another server", "this one"])
@pytest.mark.parametrize("fails", [_refused, _lost, _failed, _mute])
def test_after_a_failed_run_the_next_one_asks_who_publishes(
    past: Published, fails: Any, before: str
) -> None:
    """To get the site going, the owner may have started the old server again."""
    world, server = past.world, past.world.server
    if before == "another server":
        world.private.objects[rebuild.INSTALLED] = b"another server"
    late, soon = (datetime(2026, 12, 21, 10, m, tzinfo=UTC) for m in (37, 7))
    server.today = lambda: late
    fails(world)
    with pytest.raises(Stop):
        server.rebuild()
    world.refused = world.lost = False
    world.states = ["done"]
    world.pointers = [{"seq": 8}, {"seq": 9}]
    world.posts.clear()
    server.today = lambda: soon
    with pytest.raises(Stop, match="another server may be publishing"):
        server.rebuild()
    assert world.posts == []
    server.today = lambda: late
    server.rebuild()
    assert len(world.posts) == 1


def test_a_lost_pointer_is_no_first_installation(
    past: Published, capsys: pytest.CaptureFixture[str]
) -> None:
    del past.objects["now.json"]
    past.world.pointers = [None]
    with pytest.raises(Stop, match="now.json is missing, but globalens-cdn has a journal"):
        past.world.server.rebuild()
    assert past.world.posts == [] and past.world.store.uploaded == []
    assert "a new history begins" not in capsys.readouterr().out
    past.world.server.without_backup = True
    past.world.pointers = [None, None, {"seq": 1}]
    past.world.server.rebuild()
    assert len(past.world.posts) == 1
    assert "now.json is missing and the box is ticked: a new history" in capsys.readouterr().out


def test_one_wrong_not_found_does_not_make_the_old_pointer_a_new_pass(past: Published) -> None:
    past.world.pointers = [None, {"seq": 7}]
    with pytest.raises(Stop, match="published nothing"):
        past.world.server.rebuild()


def test_main_is_looked_at_again_right_before_the_server_is_erased(world: World) -> None:
    world.main = ["a" * 40, "b" * 40]
    with pytest.raises(Stop, match="main has moved on"):
        world.server.rebuild()
    assert world.posts == [] and set(world.store.objects) == {"p1/x"}


def test_a_run_that_main_has_overtaken_leaves_the_note(past: Published) -> None:
    # Nothing was erased, so nobody has to stop a server that works.
    past.world.main = ["a" * 40, "b" * 40]
    with pytest.raises(Stop, match="main has moved on"):
        past.world.server.rebuild()
    assert past.world.private.objects == {rebuild.INSTALLED: past.world.server.mark()}


def test_nothing_comes_between_the_last_look_at_main_and_the_request(past: Published) -> None:
    delete = past.world.private.delete_object

    def slow(Bucket: str, Key: str) -> None:
        delete(Bucket, Key)
        past.world.main = ["b" * 40]

    past.world.private.delete_object = slow
    with pytest.raises(Stop, match="main has moved on"):
        past.world.server.rebuild()
    assert past.world.posts == []


def test_the_newest_main_is_asked_of_the_repository_itself(tmp_path: Path) -> None:
    def git(folder: str, *command: str) -> None:
        who = ["-c", "user.name=t", "-c", "user.email=t@example", "-c", "commit.gpgsign=false"]
        whole = ["git", "-C", str(tmp_path / folder), *who, *command]
        subprocess.run(whole, check=True, capture_output=True, timeout=30)

    (tmp_path / "main").mkdir()
    git("main", "init", "--quiet", "--initial-branch", "main")
    git("main", "commit", "--quiet", "--allow-empty", "--message", "one")
    git(".", "clone", "--quiet", str(tmp_path / "main"), "run")
    ours, newest = rebuild.commits(tmp_path / "run")
    assert ours == newest
    git("main", "commit", "--quiet", "--allow-empty", "--message", "two")
    ours, newest = rebuild.commits(tmp_path / "run")
    assert ours != newest
    shutil.rmtree(tmp_path / "main")
    with pytest.raises(Stop, match="cannot be read"):
        rebuild.commits(tmp_path / "run")


@pytest.mark.parametrize("seconds", [200, 100])  # noticed in the journal, and after it
def test_checks_that_take_too_long_end_the_run_before_the_server_is_touched(
    past: Published, capsys: pytest.CaptureFixture[str], seconds: int
) -> None:
    get = past.world.public.get_object

    def slow(Bucket: str, Key: str) -> dict[str, Any]:
        past.world.now += seconds
        return get(Bucket, Key)

    past.world.public.get_object = slow
    with pytest.raises(Stop, match="more than 5 minutes"):
        past.world.server.rebuild()
    assert past.world.posts == [] and set(past.world.store.objects) == {"p1/x"}
    assert ("pass 7 is public" in capsys.readouterr().out) is (seconds == 100)


def test_the_job_has_time_for_the_checks_and_the_server() -> None:
    workflow = yaml.safe_load((ROOT / ".github/workflows/rebuild.yml").read_text())
    needed = rebuild.CHECK_SECONDS + rebuild.WHOLE_SECONDS
    assert workflow["jobs"]["rebuild"]["timeout-minutes"] * 60 >= needed + 300


def test_a_lost_answer_is_never_sent_again(world: World) -> None:
    world.lost = True
    with pytest.raises(Stop, match="no answer to POST /rebuild"):
        world.server.rebuild()
    assert len(world.posts) == 1
    assert set(world.store.objects) == {"p1/x"}


@pytest.mark.parametrize("state", ["error", "cancelled", "blocked", "paused", "waitingAck"])
def test_a_failed_installation_ends_the_run(world: World, state: str) -> None:
    world.states = ["doing", state]
    with pytest.raises(Stop, match=state):
        world.server.rebuild()
    assert set(world.store.objects) == {"p1/x"}


def test_a_dropped_connection_does_not_end_a_wait(world: World) -> None:
    # Ending here would delete the bundle while the server may still need it.
    world.states = ["doing", "a dropped connection", "half an answer", "nonsense", "done"]
    answers: list[Any] = [None, Unclear("the public pointer answers HTTP 503"), None, {"seq": 1}]
    of_the_bucket = world.published

    def published(url: str) -> dict[str, Any] | None:
        if not url.endswith("/now.json"):
            return of_the_bucket(url)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    world.server.published = published
    world.server.rebuild()
    assert answers == [] and len(world.posts) == 1


def test_neither_wait_is_endless(world: World) -> None:
    world.states = ["doing"]
    with pytest.raises(Stop, match="do not start this again yet"):
        world.server.rebuild()
    world.states = ["done"]
    world.pointers = [None]
    with pytest.raises(Stop, match="published nothing"):
        world.server.rebuild()


def test_a_pointer_that_cannot_be_read_is_not_an_absent_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def answer(code: int) -> Any:
        def urlopen(request: urllib.request.Request, timeout: float) -> Any:
            raise urllib.error.HTTPError(request.full_url, code, "", Message(), io.BytesIO())

        return urlopen

    monkeypatch.setattr("urllib.request.urlopen", answer(404))
    assert rebuild.published("https://cdn.example/now.json") is None
    monkeypatch.setattr("urllib.request.urlopen", answer(403))
    with pytest.raises(Stop, match="HTTP 403"):
        rebuild.published("https://cdn.example/now.json")


def test_an_answer_that_breaks_off_is_no_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    def urlopen(request: Any, timeout: float) -> Any:
        raise http.client.IncompleteRead(b"x", 5)

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    with pytest.raises(Unclear):
        rebuild.published("https://cdn.example/now.json")
    assert not rebuild.pullable("ghcr.io/globalens/worker@sha256:0")


@pytest.mark.parametrize(
    ("error", "said"),
    [
        (ClientError({"Error": {"Code": "AccessDenied", "Message": "private"}}, "List"),
         "rebuild: R2 refuses: AccessDenied\n"),
        (ValueError("private"), "rebuild: stopped by an unexpected ValueError\n"),
    ],
)  # fmt: skip
def test_whatever_goes_wrong_ends_in_one_sentence_without_details(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], error: Any, said: str
) -> None:
    def broken(environ: Any) -> Any:
        raise error

    monkeypatch.setattr(rebuild, "bundle_store", broken)
    assert rebuild.main(["clear"]) == 1
    assert capsys.readouterr().out == said


def test_requests_to_ovh_are_signed_as_its_client_does(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[Any] = []

    def urlopen(request: Any, timeout: float) -> Any:
        if isinstance(request, str):
            return io.BytesIO(b"1797904092")
        sent.append(request)
        return io.BytesIO(b"[]")

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    keys = {"OVH_APPLICATION_KEY": "ak", "OVH_APPLICATION_SECRET": "as", "OVH_CONSUMER_KEY": "ck"}
    assert rebuild.ovh(keys)("GET", "/vps/x/tasks") == []
    text = "as+ck+GET+https://api.us.ovhcloud.com/1.0/vps/x/tasks++1797904092"
    assert sent[0].get_header("X-ovh-signature") == "$1$" + hashlib.sha1(text.encode()).hexdigest()
    assert sent[0].data is None


def test_no_key_on_the_server_opens_the_bucket_that_holds_all_of_them() -> None:
    # Each r2_<bucket>[_read|_write] pair in the bundle is a standing key to one bucket.
    kept = {
        name.removeprefix("r2_").split("_")[0] for name in BUNDLE_SECRETS if "access_key" in name
    }
    assert kept == {"raw", "lake", "cdn", "exports"}
    assert rebuild.BUCKET not in {f"globalens-{bucket}" for bucket in kept}
    # The owner makes the keys from this table, so it decides which bucket each one opens.
    table = re.findall(
        r"^ +\| ([a-z, ]+) \| `(globalens-[a-z-]+)` \| Object ",
        (ROOT / "docs/runbooks/server.md").read_text(),
        re.MULTILINE,
    )
    assert {bucket.removeprefix("globalens-") for _, bucket in table} == kept | {"boot"}
    assert [token for token, bucket in table if bucket == rebuild.BUCKET] == ["bundle"]


def test_the_bucket_of_the_first_boots_secrets_is_private_and_empties_itself() -> None:
    storage = "".join(file.read_text() for file in (ROOT / "infra/live/storage").glob("*.tf"))
    blocks = dict(re.findall(r'^resource "(\w+" "\w+)" \{\n(.*?)^\}', storage, re.M | re.S))
    assert f'"{rebuild.BUCKET}"' in blocks['cloudflare_r2_bucket" "boot']
    using = {name for name, body in blocks.items() if "cloudflare_r2_bucket.boot." in body}
    assert using == {'cloudflare_r2_bucket_lifecycle" "boot'}, (
        "no public address and no browser rule"
    )
    rule = blocks['cloudflare_r2_bucket_lifecycle" "boot'].split("delete-first-boot-secrets")[1]
    assert 'conditions = { prefix = "" }' in rule and "enabled    = true" in rule
    assert re.search(
        r"delete_objects_transition = \{\s+condition = \{[^}]*max_age = 86400 \}", rule
    )


def test_the_settings_come_from_the_protected_environment_and_missing_ones_are_named() -> None:
    with pytest.raises(Stop) as stopped:
        rebuild.from_environment({"OVH_SERVICE": SERVICE})
    assert "NODE_R2_CDN_ACCESS_KEY_ID" in str(stopped.value)
    assert "NODE_TUNNEL_TOKEN" not in str(stopped.value)  # optional
    assert SERVICE not in str(stopped.value)


def test_the_workflow_hands_over_every_secret_and_setting_the_bundle_knows() -> None:
    workflow = yaml.safe_load((ROOT / ".github/workflows/rebuild.yml").read_text())
    job = workflow["jobs"]["rebuild"]
    assert job["environment"] == {"name": "server"}
    install, tidy = job["steps"][-2:]
    env = cast("dict[str, str]", install["env"])
    for name in BUNDLE_SECRETS:
        key = f"NODE_{name.upper()}"
        assert env[key] == f"${{{{ secrets.{key} }}}}"
    assert set(BUNDLE_SETTINGS) <= set(env)
    assert env["WITHOUT_BACKUP"] == "${{ inputs.without_backup }}"
    assert json.dumps(job["steps"][:-2]).count("secrets.") == 0
    assert tidy["if"] == "always()" and "server clear" in tidy["run"]
    assert set(tidy["env"]) == {"BUNDLE_KEY_ID", "BUNDLE_KEY_SECRET", "GL_R2_ACCOUNT_ID"}
