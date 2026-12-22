"""The TOML approval document shared by the node role guard and the release tooling."""

import re
import tomllib
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, cast

NODES = frozenset({"paid", "free"})
SERVICE_NAME = re.compile(r"[a-z][a-z0-9-]{0,62}")
_DRILL_KEYS = {"node", "services"}
IMAGES = ("postgres", "migrate", "worker", "edge")
"""What every lock must name. It may name more: the release that brings a new image is read by the
programs of the release before it. So a new image takes two releases. The first adds it to the
lock, and only a later one may add it here: until then, the lock on main and the one a revert
brings back do not name it."""
IMAGE_NAME = re.compile(r"[a-z][a-z0-9_]{0,62}")  # it becomes a variable: GL_<NAME>_IMAGE
COMMIT = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
IMAGE_PREFIX = "ghcr.io/globalens/"


class LockError(ValueError):
    """The role or release information in the approval document is invalid."""


@dataclass(frozen=True)
class Release:
    source: str
    images: dict[str, str]


def _parse_release(doc: dict[str, Any]) -> Release | None:
    if "release" not in doc and "images" not in doc:
        return None
    identity, images = doc.get("release"), doc.get("images")
    if not isinstance(identity, dict) or set(cast("dict[str, object]", identity)) != {"source"}:
        raise LockError("a release requires [release] with its exact source commit")
    source = cast("dict[str, object]", identity)["source"]
    if not isinstance(source, str) or not COMMIT.fullmatch(source):
        raise LockError("release.source must be a full lowercase Git commit")
    if not isinstance(images, dict) or not set(IMAGES) <= set(cast("dict[str, object]", images)):
        raise LockError(f"[images] must name {', '.join(IMAGES)}")
    refs: dict[str, str] = {}
    for name, ref in cast("dict[str, object]", images).items():
        prefix = f"{IMAGE_PREFIX}{name}@"
        if (
            not IMAGE_NAME.fullmatch(name)
            or not isinstance(ref, str)
            or not ref.startswith(prefix)
            or not DIGEST.fullmatch(ref[len(prefix) :])
        ):
            raise LockError(f"images.{name} requires its exact GHCR repository and SHA-256 digest")
        refs[name] = ref
    return Release(source, refs)


@dataclass(frozen=True)
class Drill:
    """A planned stoppage: `services` stay down on `node` while the entry is in the lock."""

    node: str
    services: frozenset[str]


@dataclass(frozen=True)
class Lock:
    """The approved role, drill and optional released images."""

    primary: str
    drill: Drill | None
    release: Release | None = None


def parse_lock(text: str) -> Lock:
    """Read deploy/prod.lock (TOML). Raises LockError unless `primary` names a node, any `[drill]`
    names a node and at least one service, and any release is complete."""
    return replace(parse_roles(text), release=_parse_release(tomllib.loads(text)))


def parse_roles(text: str) -> Lock:
    """The lock without its release, for whoever must obey the roles even when the release part
    cannot be read."""
    try:
        document = tomllib.loads(text)
    except tomllib.TOMLDecodeError as error:
        raise LockError(f"not TOML: {error}") from None
    primary = document.get("primary")
    if not isinstance(primary, str) or primary not in NODES:
        raise LockError(f"`primary` must be one of {sorted(NODES)}, not {primary!r}")
    return Lock(primary, _parse_drill(document.get("drill")))


def _parse_drill(value: object) -> Drill | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise LockError("`drill` must be a table: [drill] with `node` and `services`")
    table = cast("dict[str, Any]", value)
    unknown = set(table) - _DRILL_KEYS
    if unknown:
        raise LockError(f"`drill` has fields the guard does not know: {sorted(unknown)}")
    node = table.get("node")
    if not isinstance(node, str) or node not in NODES:
        raise LockError(f"`drill.node` must be one of {sorted(NODES)}, not {node!r}")
    services: object = table.get("services")
    if not isinstance(services, list) or not services:
        raise LockError("`drill.services` must be a list of at least one service")
    names = cast("list[object]", services)
    if not all(isinstance(name, str) and SERVICE_NAME.fullmatch(name) for name in names):
        raise LockError(f"`drill.services` must be service names, not {names!r}")
    return Drill(node=node, services=frozenset(cast("list[str]", names)))


def read_lock(path: Path, parse: Callable[[str], Lock] = parse_lock) -> Lock:
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise LockError(f"cannot read {path}: {error}") from None
    return parse(text)
