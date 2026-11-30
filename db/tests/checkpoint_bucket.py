"""An in-memory, bucket-scoped S3 client for offline rebuild tests."""

from io import BytesIO
from typing import Any, BinaryIO

from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]


def failure(code: str, status: int) -> ClientError:
    return ClientError(
        {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}, "GetObject"
    )


class Bucket:
    def __init__(self, name: str) -> None:
        self.name = name
        self.objects: dict[str, bytes] = {}
        self.error: Exception | None = None

    def get_object(self, *, Bucket: str, Key: str) -> dict[str, Any]:
        assert Bucket == self.name
        if self.error is not None:
            raise self.error
        if Key not in self.objects:
            raise failure("NoSuchKey", 404)
        data = self.objects[Key]
        return {"Body": BytesIO(data), "ContentLength": len(data)}

    def put_object(
        self,
        *,
        Bucket: str,
        Key: str,
        Body: BinaryIO,
        ContentLength: int,
        ContentType: str,
        CacheControl: str,
        IfNoneMatch: str,
    ) -> None:
        assert Bucket == self.name == "globalens-exports" and IfNoneMatch == "*"
        assert CacheControl == "private, no-store"
        assert ContentType == (
            "application/json" if Key.endswith(".json") else "application/octet-stream"
        )
        if Key in self.objects:
            raise failure("PreconditionFailed", 412)
        data = Body.read()
        assert len(data) == ContentLength
        self.objects[Key] = data
