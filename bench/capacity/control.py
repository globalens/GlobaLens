"""Append-only phase markers also work across Docker Desktop's shared filesystem."""

from pathlib import Path

STATE = Path("/state")


def stage() -> int:
    return next((n for n in (3, 2, 1) if (STATE / f"stage-{n}").exists()), 0)
