"""把 extract_textbook.py 生成的每本书 JSON 打成「课本包」zip，在 iPad 上「课本」页导入。

用法:
    python build_textbook_pack.py <课本 JSON 目录> <输出.zip> [科目前缀，如 生物 或 英语]

- 折行还原：PDF 每行末尾都断开，正文按句子接回去（中文不加空格，英文加空格、去掉断词连字符）；
  图里的短标注（「内质网」「高尔基体」）保留成单独的行。
- 课本包只在自己设备上用：不要提交到仓库（仓库是公开的），不要公开分享。教材版权归出版社。
"""
import json
import re
import sys
import time
import zipfile
from pathlib import Path

SUBJ = {"生物": "bio", "英语": "en"}
VER = {"人教版": "pep", "外研版": "fltrp", "北师大版": "bnu", "译林版": "yilin", "沪教版": "sep", "沪外教版": "sflep", "冀教版": "hebei", "重大版": "cqu"}
BOOK = {
    "必修1分子与细胞": ("b1", "必修1"), "必修2遗传与进化": ("b2", "必修2"),
    "选择性必修1稳态与调节": ("x1", "选择性必修1"), "选择性必修2生物与环境": ("x2", "选择性必修2"), "选择性必修3生物技术与工程": ("x3", "选择性必修3"),
    "必修第一册": ("b1", "必修1"), "必修第二册": ("b2", "必修2"), "必修第三册": ("b3", "必修3"),
    "选择性必修第一册": ("x1", "选必1"), "选择性必修第二册": ("x2", "选必2"), "选择性必修第三册": ("x3", "选必3"), "选择性必修第四册": ("x4", "选必4"),
}

CJK = re.compile(r"[\u3400-\u9fff\uff00-\uffef，。；：、（）“”]")
END = re.compile(r"[。！？：；.!?:;”\"）)]$")
HEADING = re.compile(r"^(第[一二三四五六七八九十\d]+[章节]|图\s*\d|表\s*\d|\d+[.．、]\s|[（(]\d+[)）]|[•·●▲◆■①-⑳❶-❿]|Unit\s*\d|UNIT|Lesson\s*\d|[A-Z][A-Z ]{3,}$)")


def norm(s: str) -> str:
    s = "".join(chr(ord(c) - 0xFEE0) if 0xFF01 <= ord(c) <= 0xFF5E and not CJK.match(c) else c for c in s)
    return re.sub(r"[\ue000-\uf8ff\U000f0000-\U0010ffff]", "", s)


def reflow(text: str) -> str:
    out: list[str] = []
    for raw in norm(text).split("\n"):
        l = raw.strip()
        if not l:
            if out and out[-1] != "":
                out.append("")
            continue
        prev = out[-1] if out else ""
        if prev and len(prev) >= 12 and not END.search(prev) and not HEADING.match(l):
            if prev.endswith("-") and l[:1].islower():
                out[-1] = prev[:-1] + l
            elif CJK.match(prev[-1]) or CJK.match(l[0]):
                out[-1] = prev + l
            else:
                out[-1] = prev + " " + l
        else:
            out.append(l)
    return "\n".join(out).strip()


def main(src: Path, dest: Path, only: str | None):
    manifest = {"format": "gaokao-textbook-pack", "version": 1, "createdAt": int(time.time() * 1000), "books": []}
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in sorted(src.glob("*.json")):
            d = json.loads(f.read_text(encoding="utf-8"))
            if not d["pages"] or (only and d["subject"] != only):
                continue
            code, short = BOOK[d["book"].replace(" ", "")]
            bid = f"{SUBJ[d['subject']]}-{VER[d['version']]}-{code}"
            pages = [{"pdf": p["pdf"], "printed": p["printed"], "text": reflow(p["text"])} for p in d["pages"]]
            pages = [p for p in pages if p["text"]]
            chars = sum(len(p["text"]) for p in pages)
            z.writestr(f"books/{bid}.json", json.dumps({"id": bid, "pages": pages}, ensure_ascii=False, separators=(",", ":")))
            manifest["books"].append({"id": bid, "subject": d["subject"], "version": d["version"], "book": d["book"], "short": short, "pages": len(pages), "chars": chars, "ocr": bool(d.get("ocr"))})
        z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=1))
    print(f"{dest}: {len(manifest['books'])} 本, {dest.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else None)
