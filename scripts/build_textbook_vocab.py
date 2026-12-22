"""高中英语各版本课本：合并书后单词表 + 课本词频分析。

输入：extract_textbook.py 生成的每本书 JSON（课本文字只在本地，不进仓库）。
输出（只有词、位置和次数，不含课本正文，可以放进公开仓库）：
    data/vocab/textbook-vocab.json   应用里用（查词卡、单词本、课本词表页）
    docs/textbook-vocab.csv          给人看的总表（Excel 可以直接打开）

用法:
    pip install simplemma
    python build_textbook_vocab.py <课本 JSON 目录>

词频按词元（lemma）统计：went / goes / gone 都算 go。短语按词元序列匹配（made the most of 也算 make the most of），
sb / sth / one's / oneself 可以匹配任意一个词。单词表所在的页不计入词频。
"""
import csv
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

import simplemma

VERSION_ORDER = ["人教版", "外研版", "北师大版", "译林版", "沪教版", "沪外教版", "冀教版", "重大版"]
BOOK_ORDER = ["必修第一册", "必修第二册", "必修第三册", "选择性必修第一册", "选择性必修第二册", "选择性必修第三册", "选择性必修第四册"]
BOOK_SHORT = {"必修第一册": "必修1", "必修第二册": "必修2", "必修第三册": "必修3", "选择性必修第一册": "选必1", "选择性必修第二册": "选必2", "选择性必修第三册": "选必3", "选择性必修第四册": "选必4"}

POS = {"n", "v", "vt", "vi", "adj", "adv", "prep", "conj", "pron", "num", "art", "int", "interj", "abbr", "aux", "modal", "phr", "pl", "det", "sing", "sb", "sth", "e.g", "eg"}
PLACEHOLDER = {"sb", "sth", "one's", "oneself", "somebody", "something", "someone", "sb's", "sth's"}


def norm(s: str) -> str:
    """全角 ASCII → 半角；去掉私用区字符（音标字体乱码）；统一引号"""
    s = "".join(chr(ord(c) - 0xFEE0) if 0xFF01 <= ord(c) <= 0xFF5E else c for c in s)
    s = s.replace("\u3000", " ").replace("’", "'").replace("‘", "'")
    s = re.sub(r"[\ue000-\uf8ff\U000f0000-\U0010ffff]", "", s)
    return unicodedata.normalize("NFC", s)


CJK = r"\u2e80-\u9fff\uf900-\ufaff\U00020000-\U0002ffff"
HEAD = re.compile(
    r"^[\s*▫△▲•☆★◆◇#\-–—\d.]*"  # 前面的标记、序号
    r"((?:\((?:be|get|have|be/get)\) )?[a-z][a-z'\-]*(?:\.(?= ))?(?: (?:[a-z][a-z'\-/]*\.?|\([a-z/]+\)|…|\.\.\.|sb\.?|sth\.?|one's)){0,6})"
    rf"(?=\s*/|\s*\[|\s+(?:{'|'.join(sorted(POS, key=len, reverse=True))})\.|\s*[{CJK}（(]|\t|\s{{2,}}\S)"
)
UNIT = re.compile(r"^\s*(?:UNIT|Unit|Module|MODULE|Lesson)\s*(\d{1,2})\b|^\s*(Welcome Unit|Starter Unit|Starter)\b")
ALPHA = re.compile(r"^\s*[A-Z]\s*$|^\s*(Vocabulary|VOCABULARY|Glossary|GLOSSARY|Word List|WORD LIST|Index|INDEX)\s*$")
STOP = re.compile(r"^\s*(names|proper names|proper nouns|names and places|irregular verbs|personal dictionary|notes|人名|地名|不规则动词)\b", re.I)
PHON = re.compile(r"/[^/\n]{1,40}/|\[[^\]\n]{1,40}\]")
STRONG = re.compile(rf"^\s*\S.*?(?:/[^/\n]{{1,40}}/|\[[^\]\n]{{1,40}}\]|\s(?:{'|'.join(sorted(POS, key=len, reverse=True))})\.)")
LIST_HEADER = re.compile(r"Words and [Ee]xpressions|WORDS AND EXPRESSIONS|Words and phrases|Word List|Vocabulary|VOCABULARY|Glossary|Word Learning Booster|词汇表|单词表")

TOKEN = re.compile(r"[a-z]+(?:'[a-z]+)?(?:-[a-z]+)*")


def lemma(w: str) -> str:
    if "-" in w or "'" in w:
        return w
    return simplemma.lemmatize(w, lang="en").lower()


def list_pages(pages: list[dict]) -> set[int]:
    """书后单词表所在的页：后 45% 里条目密度高的页，加上和它们连在一起的页"""
    n = len(pages)
    out = set()
    for i in range(int(n * 0.55), n):
        lines = norm(pages[i]["text"]).split("\n")
        k = sum(1 for l in lines if HEAD.match(l) and PHON.search(l))
        if k >= 5:
            out.add(i)
    # 扫描版 OCR 常把音标的斜杠认丢，条目密度不够：把夹在中间的页补上，再往后接着补到「专有名词」之类的页为止
    if out:
        out |= set(range(min(out), max(out) + 1))
        j = max(out) + 1
        while j < n and j <= max(out) + 3:
            head = "\n".join(norm(pages[j]["text"]).split("\n")[:4])
            if re.search(r"Proper (?:nouns|names)|Glossary|Grammar reference|人名|地名|专有名词|不规则动词", head, re.I):
                break
            if sum(1 for l in norm(pages[j]["text"]).split("\n") if HEAD.match(l)) < 5:
                break
            out.add(j)
            j += 1
    return out


# OCR 的英英释义词条：词 + 认坏了的音标（带符号或大写）+ 至少 4 个英文词的释义
OCR_ENG = re.compile(r"^\s*[\"“*']?([a-z][a-z\-]+)\s+(?=\S*[^a-z\s])\S+\s+(?:\S{1,4}\s+)?(?:[a-z,']+\s+){3}[a-z]")


def parse_lists(pages: list[dict], idx: set[int], ocr: bool = False):
    """返回 [(headword, unit|None)]，按出现顺序"""
    out = []
    unit = None
    stopped = False
    # 带英文释义的版本（沪教、沪外教）：释义折行后也是「英文 + 中文」，这种书里没音标的词条必须以缩进 / 标记开头
    all_lines = [l for i in idx for l in norm(pages[i]["text"]).split("\n")]
    eng_def = sum(1 for l in all_lines if re.search(r"(?:n|v|vt|vi|adj|adv)\.\s+(?:[a-z]+\s+){4}", l)) > 20
    for i in sorted(idx):
        for raw in norm(pages[i]["text"]).split("\n"):
            if STOP.match(raw):
                stopped = True
                continue
            m = UNIT.match(raw)
            if m:
                unit = m.group(1) or "W"
                stopped = False
                continue
            if ALPHA.match(raw):
                unit = None
                stopped = False
                continue
            if stopped:
                continue
            h = HEAD.match(raw)
            if not h:
                o = OCR_ENG.match(raw) if ocr and eng_def else None
                if o:
                    out.append((o.group(1), unit))
                continue
            w = re.sub(r"\s+", " ", h.group(1)).strip(" .")
            # 没有音标、词性的：只收直接跟着中文的短语（≤4 个词），避免把注释里的英文片段当成词条
            if not STRONG.match(raw):
                rest = raw[h.end():].lstrip()
                if len(w.split(" ")) > 4 or not re.match(rf"[{CJK}（(]", rest):
                    continue
                if eng_def and not re.match(r"^[\t*▫△▲•☆★◆◇]", raw):
                    continue
            w = re.sub(r" (?:n|v|vt|vi|adj|adv|prep|conj)$", "", w)  # OCR 把词性后面的点认丢了
            first = w.split(" ")[0].strip(".")
            if first in POS or len(w) < 2 or w in {"a", "e", "i"}:
                continue
            out.append((w, unit))
    return out


def lemma_seq(text: str) -> list[str]:
    return [lemma(t) for t in TOKEN.findall(text.lower())]


def main(src: Path, repo: Path):
    books = []
    for f in sorted(src.glob("英语-*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        if d["pages"]:
            books.append(d)
    print(len(books), "books")

    # 1. 单词表
    entries: dict[str, list[tuple[int, int, str | None]]] = defaultdict(list)
    per_book_counts = {}
    ocr_books: set[tuple[int, int]] = set()  # 扫描版（OCR）的书：单词表可能有识别错的词
    text_layer_body: Counter = Counter()  # 只用有文字层的书统计，用来判断 OCR 出来的词是不是真词
    text_lemmas: dict[str, list[list[str]]] = defaultdict(list)  # 版本 → 每本书的词元序列
    for d in books:
        v = VERSION_ORDER.index(d["version"])
        b = BOOK_ORDER.index(d["book"].replace(" ", ""))
        pages = d["pages"]
        idx = list_pages(pages)
        heads = parse_lists(pages, idx, ocr=bool(d.get("ocr")))
        seen = {}
        for w, u in heads:
            if w not in seen or (seen[w] is None and u is not None):
                seen[w] = u
        for w, u in seen.items():
            entries[w].append((v, b, u or ""))
        per_book_counts[f"{d['version']} {BOOK_SHORT[BOOK_ORDER[b]]}"] = len(seen)
        body = "\n".join(norm(p["text"]) for i, p in enumerate(pages) if i not in idx)
        seq = lemma_seq(body)
        text_lemmas[d["version"]].append(seq)
        if d.get("ocr") or d.get("ocrPages"):
            ocr_books.add((v, b))
        if not d.get("ocr"):
            text_layer_body.update(seq)

    # 重大版短语丢了空格（makeafuss）：用其他版本的短语还原；还原不了的丢掉
    phrases = {w for w in entries if " " in w}
    squashed = {w.replace(" ", ""): w for w in phrases}
    for w in list(entries):
        if " " not in w and w in squashed and w not in {"into", "onto", "itself"}:
            entries[squashed[w]].extend(entries.pop(w))

    # OCR 出来的词：只有这一个版本有、又不是课标词、有文字层的课本正文里也没出现过 → 多半是识别错了，丢掉
    levels = json.loads((repo / "data/vocab/curriculum-levels.json").read_text(encoding="utf-8"))
    known = set(" ".join(levels[k] for k in ("junior", "required", "elective")).split())

    def real_word(t: str) -> bool:
        return t in known or lemma(t) in known or text_layer_body[lemma(t)] > 0 or t in PLACEHOLDER or t.rstrip(".") in PLACEHOLDER

    dropped = []
    for w in list(entries):
        locs = entries[w]
        if all((v, b) in ocr_books for v, b, _ in locs) and len({v for v, _, _ in locs}) == 1:
            toks = TOKEN.findall(w.lower())
            if not toks or not all(real_word(t) for t in toks):
                dropped.append(w)
                del entries[w]
    print("OCR 可疑词丢掉", len(dropped), dropped[:40])

    # 2. 词频（词元）
    freq_v: dict[str, Counter] = {}
    for ver, seqs in text_lemmas.items():
        c = Counter()
        for s in seqs:
            c.update(s)
        freq_v[ver] = c
    total = Counter()
    for c in freq_v.values():
        total.update(c)

    # 短语：按词元序列匹配
    def phrase_key(p: str):
        return [None if t in PLACEHOLDER or t.rstrip(".") in PLACEHOLDER else lemma(t) for t in TOKEN.findall(p.lower()) if t not in {"be"} or True]

    phrase_list = [p for p in entries if " " in p]
    by_first = defaultdict(list)
    for p in phrase_list:
        k = phrase_key(p)
        if k and k[0]:
            by_first[k[0]].append((p, k))
    phrase_freq_v = {ver: Counter() for ver in text_lemmas}
    for ver, seqs in text_lemmas.items():
        for s in seqs:
            for i, t in enumerate(s):
                for p, k in by_first.get(t, ()):
                    if i + len(k) <= len(s) and all(x is None or x == s[i + j] for j, x in enumerate(k)):
                        phrase_freq_v[ver][p] += 1

    def f_of(w: str, ver: str | None):
        if " " in w:
            return sum(c[w] for c in phrase_freq_v.values()) if ver is None else phrase_freq_v[ver][w]
        l = lemma(w)
        return total[l] if ver is None else freq_v[ver][l]

    # 3. 输出
    words = []
    for w, locs in entries.items():
        locs = sorted(set(locs))
        vers = sorted({v for v, _, _ in locs})
        words.append({
            "w": w,
            "pep": f_of(w, "人教版"),
            "all": f_of(w, None),
            "nv": len(vers),
            "loc": ";".join(f"{v}.{b}.{u or ''}" for v, b, u in locs),
        })
    words.sort(key=lambda x: (-x["nv"], -x["all"], x["w"]))

    # 课本高频但不在任何单词表里的词（多是初中词），也给出词频排名
    rank_all = {l: i + 1 for i, (l, _) in enumerate(total.most_common())}
    top_text = [[l, freq_v.get("人教版", Counter())[l], n] for l, n in total.most_common(6000) if len(l) > 1]

    out = {
        "note": "高中英语各版本课本（2019 新课标）书后单词表合并 + 课本词频（词元）。只含词、位置和次数，不含课本正文。由 scripts/build_textbook_vocab.py 生成。",
        "versions": VERSION_ORDER,
        "books": [BOOK_SHORT[b] for b in BOOK_ORDER],
        "bookCounts": per_book_counts,
        "tokens": {ver: sum(c.values()) for ver, c in freq_v.items()},
        "fields": ["w", "pep", "all", "nv", "loc"],
        "words": [[x["w"], x["pep"], x["all"], x["nv"], x["loc"]] for x in words],
        "textTop": top_text,
    }
    (repo / "data/vocab/textbook-vocab.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    with open(repo / "docs/textbook-vocab.csv", "w", encoding="utf-8-sig", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["单词/短语", "出现在几个版本的单词表", "人教版课本词频", "全部版本课本词频", "全部版本词频排名", "人教版单词表位置", "其他版本单词表位置"])
        for x in words:
            locs = [tuple(s.split(".")) for s in x["loc"].split(";")]
            fmt = lambda v, b, u: f"{VERSION_ORDER[int(v)]}{BOOK_SHORT[BOOK_ORDER[int(b)]]}" + (f"U{u}" if u and u != "W" else ("Welcome" if u == "W" else ""))
            pep = " ".join(fmt(*l)[3:] for l in locs if l[0] == "0")
            other = " ".join(fmt(*l) for l in locs if l[0] != "0")
            r = rank_all.get(lemma(x["w"])) if " " not in x["w"] else ""
            wr.writerow([x["w"], x["nv"], x["pep"], x["all"], r or "", pep, other])
    print("words:", len(words), "| per book:", json.dumps(per_book_counts, ensure_ascii=False))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(__file__).resolve().parent.parent)
