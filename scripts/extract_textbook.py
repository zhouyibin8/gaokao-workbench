"""把教材 PDF（自带文字层）提取成按页的文字，供工作台的「课本包」使用。

基于 Berry 的 extract_textbook.py：用 PyMuPDF 默认的内容流顺序（双栏正文按阅读顺序出来），
每页记 PDF 页码，并尽量识别书上印的页码（PDF 页码和书页对不上，比如必修1 PDF 第 61 页是书上第 52 页）。

用法:
    pip install pymupdf
    python extract_textbook.py 必修1.pdf ...                  # 每本输出同名 .txt（每页开头「=== PDF 第 N 页 ===」）
    python extract_textbook.py --json 生物 人教版 必修1 必修1.pdf  # 输出同名 .json（课本包用的格式）

注意：教材版权归出版社。课本文字只放在自己的设备上学习用，不要提交到公开仓库、不要公开分享或商用。
"""
import json
import re
import sys
from pathlib import Path

import pymupdf


def clean(text: str) -> str:
    text = text.replace("\u00a0", " ").replace("\u3000", " ")
    text = re.sub(r"[ \t]+\n", "\n", text)  # 行尾空白
    text = re.sub(r"\n{3,}", "\n\n", text)  # 多余空行
    return text.strip()


NUM = re.compile(r"^\s*(\d{1,3})\s*$")


def printed_candidates(text: str) -> list[int]:
    """页首或页尾单独一行的数字，可能是书上印的页码"""
    lines = [l for l in text.split("\n") if l.strip()]
    out = []
    for l in lines[:3] + lines[-3:]:
        m = NUM.match(l)
        if m:
            out.append(int(m.group(1)))
    return out


def infer_printed(cands: list[list[int]]) -> list[int | None]:
    """用「书页 = PDF 页 - 偏移」投票：最多页支持的偏移才算数，每页只认符合偏移的候选"""
    votes: dict[int, int] = {}
    for i, cs in enumerate(cands, start=1):
        for c in cs:
            votes[i - c] = votes.get(i - c, 0) + 1
    if not votes:
        return [None] * len(cands)
    # 前后可能有不同偏移（彩插、附录），按段处理：每页取与自己候选相符、票数最多的偏移
    best = sorted(votes.items(), key=lambda kv: -kv[1])
    good = [off for off, n in best if n >= max(3, best[0][1] // 5)]
    out: list[int | None] = []
    last_off = None
    for i, cs in enumerate(cands, start=1):
        hit = next((i - c for c in cs if (i - c) in good), None)
        if hit is not None:
            last_off = hit
            out.append(i - hit)
        elif last_off is not None and i - last_off >= 1:
            out.append(i - last_off)  # 页码没印出来（整页图）的，沿用前一页的偏移
        else:
            out.append(None)
    return out


def extract_pages(pdf_path: Path) -> list[str]:
    with pymupdf.open(pdf_path) as doc:
        return [clean(page.get_text("text")) for page in doc]


def to_txt(pdf_path: Path) -> Path:
    out_path = pdf_path.with_suffix(".txt")
    with open(out_path, "w", encoding="utf-8") as out:
        for i, t in enumerate(extract_pages(pdf_path), start=1):
            out.write(f"\n\n=== PDF 第 {i} 页 ===\n{t}")
    return out_path


def to_json(subject: str, version: str, book: str, pdf_path: Path, out_path: Path | None = None) -> Path:
    texts = extract_pages(pdf_path)
    printed = infer_printed([printed_candidates(t) for t in texts])
    data = {
        "subject": subject,
        "version": version,
        "book": book,
        "pages": [{"pdf": i + 1, "printed": printed[i], "text": t} for i, t in enumerate(texts) if t],
    }
    out_path = out_path or pdf_path.with_suffix(".json")
    out_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return out_path


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    if args[0] == "--json":
        subject, version, book, pdf = args[1:5]
        print("已生成:", to_json(subject, version, book, Path(pdf)))
    else:
        for a in args:
            print("已生成:", to_txt(Path(a)))
