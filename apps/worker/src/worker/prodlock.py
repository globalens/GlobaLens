"""The TOML approval document shared by the node role guard and the release tooling."""

import re
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

NODES = frozenset({"paid", "free"})
SERVICE_NAME = re.compile(r"[a-z][a-z0-9-]{0,62}")
_DRILL_KEYS = {"node", "services"}
IMAGES = ("postgres", "migrate", "worker", "edge")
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
    if not isinstance(images, dict) or set(cast("dict[str, object]", images)) != set(IMAGES):
        raise LockError("[images] must name exactly postgres, migrate, worker and edge")
    refs: dict[str, str] = {}
    for name in IMAGES:
        ref = cast("dict[str, object]", images)[name]
        prefix = f"{IMAGE_PREFIX}{name}@"
        if (
            not isinstance(ref, str)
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
    """Read deploy/prod.lock (TOML). Raises LockError unless `primary` names a node and any
    `[drill]` names a node and at least one service."""
    try:
        document = tomllib.loads(text)
    except tomllib.TOMLDecodeError as error:
        raise LockError(f"not TOML: {error}") from None
    primary = document.get("primary")
    if not isinstance(primary, str) or primary not in NODES:
        raise LockError(f"`primary` must be one of {sorted(NODES)}, not {primary!r}")
    return Lock(primary, _parse_drill(document.get("drill")), _parse_release(document))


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


def read_lock(path: Path) -> Lock:
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise LockError(f"cannot read {path}: {error}") from None
    return parse_lock(text)
