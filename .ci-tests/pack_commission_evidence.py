#!/usr/bin/env python3
"""Pack and verify complete synthetic CI commission evidence; do not suppress errors.

This is only called in an ephemeral GitHub Actions runner on fabricated fixture
results.  No connection to ERP, production Supabase, or business data.
"""
import argparse
import hashlib
import json
import os
import tarfile
from pathlib import Path


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_archive(archive, manifest):
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        names = [member.name for member in members]
        expected = sorted(manifest["files"])
        if len(names) != len(set(names)) or sorted(names) != expected:
            raise ValueError("Evidence archive file list differs from source manifest")
        for member in members:
            if not member.isfile() or member.name.startswith("/") or ".." in Path(member.name).parts:
                raise ValueError("Evidence archive contains non-regular or unsafe entry")
            file = tar.extractfile(member)
            if file is None:
                raise ValueError("Missing evidence archive entry")
            h = hashlib.sha256()
            for chunk in iter(lambda: file.read(1024 * 1024), b""):
                h.update(chunk)
            if h.hexdigest() != manifest["files"][member.name]["sha256"]:
                raise ValueError("Evidence archive SHA-256 mismatch: " + member.name)
            if member.size != manifest["files"][member.name]["size"]:
                raise ValueError("Evidence archive size mismatch: " + member.name)
    return True


def package(source, output):
    source = source.resolve(strict=True)
    output = output.resolve()
    if not source.is_dir() or source == output or source in output.parents:
        raise ValueError("Evidence source and output must be distinct directories")
    items = sorted(source.rglob("*"), key=lambda path: path.relative_to(source).as_posix())
    if any(path.is_symlink() for path in items):
        raise ValueError("Symbolic links are forbidden in CI evidence")
    if any(not path.is_file() and not path.is_dir() for path in items):
        raise ValueError("Unsupported CI evidence node")
    files = [path for path in items if path.is_file()]
    if not files:
        raise ValueError("No commission test evidence to preserve")
    manifest = {
        "schema": "kushe-synthetic-commission-evidence-v1",
        "sourceCount": len(files),
        "files": {
            path.relative_to(source).as_posix(): {
                "size": path.stat().st_size,
                "sha256": sha256(path),
            }
            for path in files
        },
    }
    output.mkdir(parents=True, exist_ok=True)
    archive = output / "commission-evidence.tar.gz"
    temp = output / ".commission-evidence.tar.gz.tmp"
    try:
        with tarfile.open(temp, "w:gz", compresslevel=6) as tar:
            for path in files:
                relative = path.relative_to(source).as_posix()
                info = tar.gettarinfo(str(path), arcname=relative)
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mtime = 0
                with path.open("rb") as file:
                    tar.addfile(info, file)
        verify_archive(temp, manifest)
        os.replace(temp, archive)
    finally:
        if temp.exists():
            temp.unlink()
    manifest["archiveSHA256"] = sha256(archive)
    (output / "MANIFEST.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    if manifest["sourceCount"] < 1 or sha256(archive) != manifest["archiveSHA256"]:
        raise ValueError("Final archive checksum verification failed")
    print("PASS: complete synthetic commission evidence packaged, SHA-256 verified,"
          " and retained as one archive; " + str(len(files)) + " original files", flush=True)
    return manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    package(args.source, args.output)


if __name__ == "__main__":
    main()
