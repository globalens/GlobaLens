"""The broken versions that the chaos harness must catch still fit the code they break."""

import importlib.util
from pathlib import Path

import pytest

from apps.worker.chaos.mutants import MUTANTS, edited


def _source(module: str) -> str:
    spec = importlib.util.find_spec(module)
    assert spec is not None and spec.origin is not None
    return Path(spec.origin).read_text(encoding="utf-8")


@pytest.mark.parametrize("name", sorted(MUTANTS))
def test_a_broken_version_fits_and_compiles(name: str) -> None:
    mutant = MUTANTS[name]
    source = _source(mutant.module)
    changed = edited(mutant, source)
    assert changed != source
    compile(changed, mutant.module, "exec")


def test_a_version_that_no_longer_fits_says_so() -> None:
    with pytest.raises(ValueError, match="not once"):
        edited(MUTANTS["no-fence"], "nothing of it is left")
