"""Optional, nullable enrichment on the existing compressed Arrow title wire format."""

# PyArrow has no type stubs for its extension types.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

from dataclasses import dataclass
from typing import Any

import pyarrow as pa  # pyright: ignore[reportMissingTypeStubs]
from worker.shards import ZSTD_LEVEL


@dataclass(frozen=True)
class Gloss:
    text: str
    model: str
    rough: bool


def enrich(table: Any, glosses: list[Gloss | None]) -> bytes:
    if table.num_rows != len(glosses):
        raise ValueError("translation count disagrees with title shard")
    if (table.schema.metadata or {}).get(b"gl.schema") not in (b"titles/1", b"country-titles/1"):
        raise ValueError("expected a title shard")
    columns = {
        "gloss": [g.text if g else None for g in glosses],
        "gloss_model": [g.model if g else None for g in glosses],
        "gloss_mark": [("mt-rough" if g.rough else "mt") if g else None for g in glosses],
    }
    for name, values in columns.items():
        if name in table.column_names:
            table = table.drop_columns(name)
        if any(glosses):
            table = table.append_column(name, pa.array(values, pa.string()))
    sink = pa.BufferOutputStream()
    options = pa.ipc.IpcWriteOptions(
        compression=pa.Codec("zstd", compression_level=ZSTD_LEVEL), use_threads=False
    )
    with pa.ipc.new_stream(sink, table.schema, options=options) as writer:
        writer.write_table(table)
    return sink.getvalue().to_pybytes()
