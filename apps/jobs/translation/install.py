"""Install checked runtime and model files. This is the only model-download step."""

import argparse
import gzip
import hashlib
import io
import json
import tarfile
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory

LOCK = Path(__file__).resolve().parents[3] / "models.lock"


def checked(data: bytes, expected: str) -> bytes:
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("download disagrees with models.lock")
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("languages", nargs="+")
    args = parser.parse_args()
    lock = json.loads(LOCK.read_text())
    languages = list(dict.fromkeys(args.languages))
    if any(lang not in lock["models"] for lang in languages):
        parser.error(f"available languages: {', '.join(lock['models'])}")
    target = args.destination.resolve()
    target.mkdir(parents=True, exist_ok=True)
    runtime = lock["runtime"]
    with TemporaryDirectory(dir=target) as staging:
        stage = Path(staging)
        archive = checked(
            urllib.request.urlopen(runtime["url"], timeout=60).read(), runtime["sha256"]
        )
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(stage, filter="data")
        # Upstream marks translator.js as ESM. Its worker uses CommonJS require and __dirname.
        (stage / "package/worker/package.json").write_text('{"type":"commonjs"}\n')
        runtime_dir = target / runtime["sha256"]
        if not runtime_dir.exists():
            (stage / "package").rename(runtime_dir)
        for lang in languages:
            for asset in lock["models"][lang]["files"].values():
                dest = target / asset["sha256"]
                if dest.exists():
                    checked(dest.read_bytes(), asset["sha256"])
                    continue
                data = gzip.decompress(urllib.request.urlopen(asset["url"], timeout=60).read())
                temp = stage / asset["sha256"]
                temp.write_bytes(checked(data, asset["sha256"]))
                temp.replace(dest)
        print(f"Ready for offline translation: {', '.join(languages)}")


if __name__ == "__main__":
    main()
