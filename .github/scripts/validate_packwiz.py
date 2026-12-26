from pathlib import Path, PurePosixPath
from collections import Counter
import hashlib
import re
import sys
import tomllib
from urllib.parse import urlparse, unquote

ROOT = Path(__file__).resolve().parents[2]
errors = []
counts = Counter()
destinations = {}
indexed = set()

def fail(msg):
    errors.append(msg)

def safe_path(value):
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError(f"Invalid path: {value!r}")
    p = PurePosixPath(value)
    if p.is_absolute() or ".." in p.parts or ":" in value:
        raise ValueError(f"Unsafe path: {value!r}")
    q = ROOT.joinpath(*p.parts)
    if not q.resolve().is_relative_to(ROOT):
        raise ValueError(f"Path escapes pack: {value!r}")
    return q

def digest(path, algorithm):
    h = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def verify(path, algorithm, expected):
    if not path.is_file():
        fail(f"Missing file: {path.relative_to(ROOT)}")
        return False
    if digest(path, algorithm).lower() != expected.lower():
        fail(f"Hash mismatch: {path.relative_to(ROOT)}")
        return False
    return True

def unique(path):
    key = path.as_posix().casefold()
    if key in destinations:
        fail(f"Duplicate install target: {path} and {destinations[key]}")
    else:
        destinations[key] = path

pack = tomllib.loads((ROOT / "pack.toml").read_text(encoding="utf-8"))
spec = pack["index"]
index_path = safe_path(spec["file"])
verify(index_path, spec["hash-format"], spec["hash"])
index = tomllib.loads(index_path.read_text(encoding="utf-8"))
for entry in index["files"]:
    rel = entry.get("file")
    try:
        p = safe_path(rel)
        if rel.casefold() in indexed:
            fail(f"Duplicate index path: {rel}")
        indexed.add(rel.casefold())
        if rel.startswith((".github/", "client-only-source/")):
            fail(f"Internal file included in distribution: {rel}")
        if not verify(p, entry.get("hash-format", index["hash-format"]), entry["hash"]):
            continue
        counts["indexed"] += 1
        if entry.get("metafile"):
            meta = tomllib.loads(p.read_text(encoding="utf-8"))
            side = meta.get("side", "both")
            if side not in {"both", "client", "server"}:
                fail(f"Invalid side: {rel}: {side}")
            filename = meta["filename"]
            target = PurePosixPath(rel).parent / filename
            safe_path(target.as_posix())
            unique(target)
            counts[f"metadata_{side}"] += 1
            download = meta["download"]
            alg, expected = download["hash-format"], download["hash"]
            if alg in {"sha1", "sha256", "sha512", "md5"}:
                if not re.fullmatch(r"[a-fA-F0-9]+", expected) or len(expected) != hashlib.new(alg).digest_size * 2:
                    fail(f"Invalid download hash: {rel}")
            elif alg != "murmur2":
                fail(f"Unknown download hash format: {rel}: {alg}")
            url = download.get("url", "")
            mode = download.get("mode", "url")
            if not url and mode != "metadata:curseforge":
                fail(f"No download source: {rel}")
            if mode == "metadata:curseforge":
                cf = meta.get("update", {}).get("curseforge", {})
                if not cf.get("project-id") or not cf.get("file-id"):
                    fail(f"Incomplete CurseForge reference: {rel}")
            prefix = "https://raw.githubusercontent.com/Odraudx/ferias-na-senzala-packwiz/main/client-only-source/"
            if url.startswith(prefix):
                source = safe_path("client-only-source/" + unquote(url[len(prefix):]))
                if side != "client":
                    fail(f"Client source has wrong side: {rel}")
                verify(source, alg, expected)
        else:
            unique(PurePosixPath(rel))
            if p.suffix.lower() == ".jar":
                counts["bundled_jars"] += 1
    except (ValueError, KeyError, TypeError, OSError) as exc:
        fail(f"{rel}: {exc}")

print("Packwiz validation:", dict(counts))
if errors:
    print(f"FAILED: {len(errors)} error(s)")
    for error in errors[:100]:
        print(error)
    sys.exit(1)
print("PASS: all indexed files, metadata and internal client downloads verified.")
