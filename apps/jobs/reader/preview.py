"""Serve a local, indexed reader edition using the built web export and pinned map files."""

import argparse
import subprocess
import tempfile
from pathlib import Path

from apps.jobs.reader.search import build_search


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cdn", type=Path, help="Published frozen CDN with now.json and live/")
    parser.add_argument("map_assets", type=Path, help="Folder containing basemap/ and geo/")
    parser.add_argument("--port", type=int, default=4640)
    args = parser.parse_args()
    source = Path(args.cdn).resolve()
    maps = Path(args.map_assets).resolve()
    if not (Path("apps/web/out") / "index.html").is_file():
        parser.error("Build the reader with mise run web:build first")
    with tempfile.TemporaryDirectory(prefix="globalens-reader-") as temporary:
        plane = Path(temporary)
        for name, directory in [("live", source), ("basemap", maps), ("geo", maps)]:
            target = directory / name
            if not target.is_dir():
                parser.error(f"Missing {target}")
            (plane / name).symlink_to(target, target_is_directory=True)
        build_search(source, plane)
        print(f"Reader available at http://127.0.0.1:{args.port}/", flush=True)
        subprocess.run(
            ["node", "apps/web/scripts/serve.ts", "--port", str(args.port), "--data", temporary],
            check=True,
        )


if __name__ == "__main__":
    main()
