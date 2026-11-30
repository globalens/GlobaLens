import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from .readme import BEGIN, END, render

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = f"Edited introduction.\n\n{BEGIN}\nprior rows\n{END}\n\nEdited conclusion.\n"


def example(label: str = "measured", source: str = "production") -> str:
    return json.dumps(
        {
            "metric": "load_ms",
            "value": 213.5,
            "unit": "ms",
            "label": label,
            "source": source,
            "commit": "123abcd",
            "dataset_version": "gkg-day",
            "script": "bench/example.py",
            "ts": "2026-11-30T00:00:00Z",
        }
    )


def claim(line: str) -> dict[str, str]:
    return {
        "measure": "First paint",
        "metric": "load_ms",
        "scope": "Local replay",
        "receipt": hashlib.sha256(line.encode()).hexdigest(),
    }


def test_renders_exact_ledger_value_and_moves_the_link_with_the_receipt() -> None:
    line = example()
    ledger = example(source="synthetic") + "\n" + line + "\n"
    output = render(TEMPLATE, [claim(line)], ledger)
    assert "[213.5 ms](metrics/ledger.jsonl#L2)" in output
    assert output.startswith("Edited introduction.\n\n") and output.endswith(
        "\n\nEdited conclusion.\n"
    )
    assert render(output, [claim(line)], ledger) == output
    assert "Real input" in output
    synthetic = example(source="synthetic")
    assert "Synthetic input" in render(TEMPLATE, [claim(synthetic)], ledger)


def test_ambiguous_missing_changed_or_misnamed_receipt_fails() -> None:
    line = example()
    for claims, ledger in [
        ([claim(line)], ""),
        ([claim(line)], line + "\n" + line),
        ([claim(line)], line.replace("213.5", "220")),
        ([claim(line) | {"metric": "other"}], line),
        ([claim(line), claim(line)], line),
    ]:
        with pytest.raises(ValueError):
            render(TEMPLATE, claims, ledger)


@pytest.mark.parametrize(
    "line",
    [
        example("research"),
        example("illustrative"),
        example(source="unspecified"),
        example().replace("213.5", "true"),
    ],
)
def test_only_numeric_measured_results_can_be_public_claims(line: str) -> None:
    with pytest.raises(ValueError):
        render(TEMPLATE, [claim(line)], line)


@pytest.mark.parametrize("text", ["No marked area", f"{END}\n{BEGIN}", TEMPLATE + END])
def test_invalid_markers_preserve_the_original(text: str) -> None:
    with pytest.raises(ValueError):
        render(text, [claim(example())], example())


def test_current_readme_and_links_match_ledger_on_disk() -> None:
    path = ROOT / "README.md"
    claims = yaml.safe_load((ROOT / "metrics/claims.yml").read_text())
    assert (
        render(path.read_text(), claims, (ROOT / "metrics/ledger.jsonl").read_text())
        == path.read_text()
    )
    result = subprocess.run(
        [sys.executable, str(ROOT / "metrics/readme.py")], cwd=ROOT, capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr


def test_write_and_check_preserve_surrounding_crlf_and_stop_on_bad_evidence(tmp_path: Path) -> None:
    metrics = tmp_path / "metrics"
    metrics.mkdir()
    tool = metrics / "readme.py"
    shutil.copyfile(ROOT / "metrics/readme.py", tool)
    run = [sys.executable, str(tool)]
    readme = tmp_path / "README.md"
    readme.write_bytes(TEMPLATE.replace("\n", "\r\n").encode())
    line = example()
    (metrics / "claims.yml").write_text(yaml.safe_dump([claim(line)]))
    ledger = metrics / "ledger.jsonl"
    ledger.write_text(line + "\n")
    before = readme.read_bytes()
    assert subprocess.run(run, capture_output=True).returncode == 1
    assert readme.read_bytes() == before
    subprocess.run([*run, "--write"], check=True)
    after = readme.read_bytes()
    assert after.startswith(b"Edited introduction.\r\n\r\n")
    assert after.endswith(b"\r\n\r\nEdited conclusion.\r\n")
    assert b"| Measure |" in after and after.count(b"\n") == after.count(b"\r\n")
    subprocess.run(run, check=True)
    ledger.write_text("")
    assert subprocess.run([*run, "--write"], capture_output=True).returncode == 1
    assert readme.read_bytes() == after
