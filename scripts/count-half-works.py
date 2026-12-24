"""端末から写し取った works.tar を読み、作品ごとの .git がそろっているかを数だけで答える（端末の入れ替えの前に使う。引継ぎ書 377章）。

    python scripts/count-half-works.py <works.tar>

取り寄せの途中で止まった作品は、索引（.git/index）が無いか、HEAD の指すブランチが無い。1つでもあれば、終了コード 1。作品の名前は出さない。
"""
import collections
import sys
import tarfile


def main(path: str) -> int:
    files: dict[str, bytes] = {}
    git_dirs: set[str] = set()
    with tarfile.open(path) as tar:
        for member in tar:
            parts = member.name.split("/")
            if ".git" not in parts:
                continue
            at = parts.index(".git")
            root = "/".join(parts[: at + 1])
            git_dirs.add(root)
            inner = "/".join(parts[at + 1 :])
            if not member.isfile() or member.size == 0:
                continue
            if inner in ("HEAD", "packed-refs"):
                files[f"{root}/{inner}"] = tar.extractfile(member).read()
            elif inner == "index" or inner.startswith("refs/"):
                files[f"{root}/{inner}"] = b""
    counts: collections.Counter[str] = collections.Counter()
    for root in git_dirs:
        head = files.get(f"{root}/HEAD", b"").decode("utf-8", "replace").strip()
        if head.startswith("ref: "):
            ref = head[5:].strip()
            packed = files.get(f"{root}/packed-refs", b"").decode("utf-8", "replace").splitlines()
            head_ok = f"{root}/{ref}" in files or any(line.endswith(f" {ref}") for line in packed)
        else:
            head_ok = bool(head)
        index_ok = f"{root}/index" in files
        counts[f"索引{'有' if index_ok else '無'}・HEAD{'有' if head_ok else '無'}"] += 1
    for label, count in sorted(counts.items()):
        print(label, count)
    broken = sum(count for label, count in counts.items() if label != "索引有・HEAD有")
    print("入れてよい" if git_dirs and broken == 0 else "入れずに止める", f"（.git の在る物 {len(git_dirs)}・そろっていない物 {broken}）")
    return 0 if git_dirs and broken == 0 else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1]))
