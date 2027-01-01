"""Build a local releases.json from MSL collection exports. Does not publish files."""

import argparse
import hashlib
import io
import json
import re
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile


def read_index(archive, name):
    with archive.open(name) as entry:
        data = entry.read(2 * 1024 * 1024 + 1)
    if len(data) > 2 * 1024 * 1024:
        raise ValueError(f"Index too large: {name}")
    return data


def release(path):
    with ExitStack() as stack:
        archive = stack.enter_context(ZipFile(path))
        if "collection.mslpack" in archive.namelist():
            inner = read_index(archive, "collection.mslpack")
            archive = stack.enter_context(ZipFile(io.BytesIO(inner)))
        header = json.loads(read_index(archive, "manifest.json"))
    info = header["info"]
    version = info["version"]
    if not re.fullmatch(r"v?(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){0,2}", version):
        raise ValueError(f"Use a numeric release version: {version}")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    notes = path.with_suffix(".txt")
    return (header["gameId"], info["id"]), {
        "version": version,
        "url": quote(path.name),
        "size": path.stat().st_size,
        "sha256": digest.hexdigest(),
        "notes": notes.read_text(encoding="utf-8-sig").strip() if notes.exists() else "",
    }


def build(directory):
    packages = sorted(directory.glob("*.mslpack"))
    if not 1 <= len(packages) <= 64:
        raise ValueError("Choose a folder with 1 to 64 .mslpack files")
    rows = [release(path) for path in packages]
    game, ident = rows[0][0]
    versions = set()
    for key, row in rows:
        parts = row["version"].lstrip("v").split(".")
        version = tuple(parts + ["0"] * (3 - len(parts)))
        if key != (game, ident) or version in versions:
            raise ValueError("Expected one game, one collection ID and distinct versions")
        if len(row["notes"].encode()) > 4096 or row["size"] > 4160 * 1024 * 1024:
            raise ValueError("Release notes or archive too large")
        versions.add(version)
    feed = {"formatVersion": 1, "gameId": game, "id": ident,
            "releases": [row for _, row in rows]}
    data = json.dumps(feed, ensure_ascii=False, indent=2).encode()
    if len(data) > 256 * 1024:
        raise ValueError("Feed exceeds 256 KiB")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    folder = parser.parse_args().directory
    target = folder / "releases.json"
    data = build(folder)
    with target.open("xb") as output:
        output.write(data)
    print(target)
