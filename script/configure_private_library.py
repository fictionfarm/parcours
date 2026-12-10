#!/usr/bin/env python3
"""Populate Parcours' private library from the user's existing local copies."""

from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
import subprocess
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from pypdf import PdfReader


HOME = Path.home()
APP_SUPPORT = HOME / "Library/Application Support/Parcours"
PERSONAL = APP_SUPPORT / "library/Personal"
PRIVATE_DATA = APP_SUPPORT / "private-data"
APPLE_BOOKS = HOME / "Library/Mobile Documents/iCloud~com~apple~iBooks/Documents"
DOWNLOADS = HOME / "Downloads/法语学习"


def normalized(value: str) -> str:
    return unicodedata.normalize("NFC", value)


def find_named(directory: Path, predicate) -> Path:
    match = next((path for path in directory.iterdir() if path.is_file() and predicate(normalized(path.name))), None)
    if not match:
        raise FileNotFoundError(f"没有找到需要配置的私人资料：{directory}")
    return match


def copy_private(source: Path, target: Path) -> None:
    if target.exists() and target.stat().st_size == source.stat().st_size:
        return
    if target.exists():
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        shutil.copy2(target, target.with_suffix(f"{target.suffix}.backup-{stamp}"))
    shutil.copy2(source, target)


def document_id(file_name: str) -> str:
    digest = hashlib.sha1(normalized(file_name).encode("utf-8")).hexdigest()[:12]
    return f"cahiers-{digest}"


def issue_sort_key(file_name: str) -> int:
    name = normalized(file_name).lower()
    year_match = re.search(r"20\d{2}", name)
    if not year_match:
        return 0
    year = int(year_match.group())
    numeric = re.search(r"20\d{2}[_ -](0[1-9]|1[0-2])", name)
    if numeric:
        month = int(numeric.group(1))
    else:
        months = {
            "janvier": 1, "février": 2, "mars": 3, "avril": 4,
            "mai": 5, "juin": 6, "juillet": 7, "septembre": 9,
            "octobre": 10, "novembre": 11, "décembre": 12,
        }
        month = next((value for label, value in months.items() if label in name), 0)
    return year * 100 + month


def strip_range(text: str, start: str, end: str) -> str:
    left = text.find(start)
    if left < 0:
        return text
    right = text.find(end, left + len(start))
    return text if right < 0 else text[:left] + text[right + len(end):]


LIGATURE_FIXES = (
    (r"\bilm", "film"), (r"\bidèle", "fidèle"),
    (r"\bOice\b", "Office"), (r"\binalement", "finalement"),
    (r"\bine\b", "fine"), (r"\bines\b", "fines"),
    (r"\bdéinition", "définition"), (r"\bdéini", "défini"),
    (r"\bdifér", "différ"), (r"\bafaire", "affaire"),
    (r"\bafect", "affect"), (r"\bofr", "offr"),
    (r"\befet", "effet"), (r"\befect", "effect"),
    (r"\binsufer", "insuffer"), (r"\bproil", "profil"),
    (r"\bconie", "confie"), (r"\bconiser", "confiser"),
    (r"\bille", "fille"), (r"\bselie", "selfie"),
    (r"\bmaléi", "maléfi"), (r"\biltre", "filtre"),
    (r"\binlu", "influ"), (r"\blux\b", "flux"),
    (r"\btraic", "trafic"), (r"\balux", "afflux"),
    (r"\beic", "effic"), (r"\bigu", "figu"),
    (r"\bsoule", "souffle"), (r"\bgrefe", "greffe"),
    (r"\bboufon", "bouffon"), (r"\bindéchifr", "indéchiffr"),
    (r"\bafolement", "affolement"), (r"\befondr", "effondr"),
    (r"\bidentii", "identifi"), (r"\bcoif", "coiff"),
    (r"\beigie", "effigie"), (r"\bdifus", "diffus"),
    (r"\binofens", "inoffens"), (r"\bboufe\b", "bouffe"),
    (r"\bsacriier", "sacrifier"), (r"\bréairm", "réaffirm"),
    (r"\beniler", "enfiler"), (r"\bvériier", "vérifier"),
    (r"\bqualii", "qualifi"), (r"\bini\b", "fini"),
    (r"\bain de\b", "afin de"), (r"\beforce", "efforce"),
    (r"\bpréixe", "préfixe"), (r"\biction\b", "fiction"),
    (r"\binit\b", "finit"), (r"\bconian", "confian"),
    (r"\bdific", "diffic"), (r"\bafreux", "affreux"),
    (r"\bleuron", "fleuron"),
    (r"\blamme", "flamme"), (r"\blamboy", "flamboy"),
    (r"\blamenc", "flamenc"), (r"\blagrant", "flagrant"),
    (r"\bluid", "fluid"), (r"\bleuve", "fleuve"),
    (r"\bleuri", "fleuri"), (r"\blash-back", "flash-back"),
    (r"\blo-i\b", "lo-fi"), (r"\blegme", "flegme"),
    (r"\bafranchi", "affranchi"), (r"\brelet", "reflet"),
    (r"\befort", "effort"), (r"\befac", "effac"),
    (r"\bbufet", "buffet"), (r"\bcamoul", "camoufl"),
    (r"\brenilent", "reniflent"), (r"\braréi", "raréfi"),
    (r"\binanc", "financ"), (r"\binirm", "infirm"),
    (r"\binsule", "insuffle"), (r"\bixes\b", "fixes"),
    (r"\binals\b", "finals"),
    (r"\bartiice", "artifice"), (r"\binal(e|es)?\b", r"final\1"),
    (r"\binaux\b", "finaux"),
    (r"\bixité\b", "fixité"), (r"\bGrifith\b", "Griffith"),
    (r"\bmèmes\b", "mêmes"), (r"\b(sur le|au|du|par le) il\b", r"\1 fil"),
)


LOST_F_EXCEPTIONS = {
    "ishii", "miike", "morii", "oshii", "sharii", "viskovskii", "yoshii",
}


def restore_lost_f_ligatures(text: str) -> str:
    def repair(match: re.Match[str]) -> str:
        word = match.group()
        lower = word.lower()
        if "ii" not in lower or lower in LOST_F_EXCEPTIONS or (len(lower) <= 6 and re.fullmatch(r"[ivxlcdm]+e?", lower)):
            return word
        return re.sub("ii", "ifi", word)

    return re.sub(r"\b[A-Za-zÀ-ÿ]+\b", repair, text)


def clean_text(text: str) -> str:
    text = text.replace("\u00ad", "").replace("\u00a0", " ")
    text = re.sub(r"(?<=[A-Za-zÀ-ÿ])\s*-\s*\n(?=[a-zà-ÿ])", "", text)
    text = re.sub(r"\s*\n\s*", " ", text)
    text = restore_lost_f_ligatures(text)
    for source, target in LIGATURE_FIXES:
        text = re.sub(source, target, text, flags=re.IGNORECASE)
    for source, target in {
        "R écemment": "Récemment", "L e mot": "Le mot", "S i l’on": "Si l’on",
        "F in mai": "Fin mai", "U ne": "Une", "P armi": "Parmi",
        "C’ est": "C’est", "T out": "Tout", "Y ouTube": "YouTube",
        "TikT ok": "TikTok", "Netlix": "Netflix", "Chat GPT": "ChatGPT",
        "il ne suit pas": "il ne suffit pas", "sans in": "sans fin", "à la in": "à la fin",
        "ne suit jamais": "ne suffit jamais", "sur le il": "sur le fil",
        "science-iction": "science-fiction", "mèmes": "mêmes", "maléfiq ue": "maléfique",
        "D iicile": "Difficile", "diici lement": "difficilement",
        "Sacr iice": "Sacrifice", "son ils": "son fils", "ses ils": "ses fils",
    }.items():
        text = text.replace(source, target)
    return re.sub(r"\s+", " ", text).strip(" \n")


MONTH_LABELS = {
    1: "Janvier", 2: "Février", 3: "Mars", 4: "Avril", 5: "Mai", 6: "Juin",
    7: "Juillet–Août", 8: "Août", 9: "Septembre", 10: "Octobre",
    11: "Novembre", 12: "Décembre",
}


def issue_title(issue: Path) -> str:
    key = issue_sort_key(issue.name)
    return f"Cahiers du cinéma · {MONTH_LABELS.get(key % 100, key % 100)} {key // 100}"


def layout_segments(line: str) -> list[tuple[int, str]]:
    return [(match.start(), match.group().strip()) for match in re.finditer(r"\S(?:.*?\S)?(?=\s{8,}|$)", line)]


def clean_toc_title(value: str) -> str:
    value = re.split(r"\b(?:APPEL|Dans le cadre d’un recensement)\b", value)[0]
    return clean_text(re.sub(r"\s+", " ", value)).strip(" .–-")


ARTICLE_SECTION_HEADINGS = (
    ("Courrier des lecteurs", re.compile(r"^courrier des lecteurs(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Courrier des lectrices", re.compile(r"^courrier des lectrices(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Événements", re.compile(r"^[eé]v[ée]nements(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Événement", re.compile(r"^[eé]v[ée]nement(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Films du mois", re.compile(r"^films du mois(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Film du mois", re.compile(r"^film du mois(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Cahier critique", re.compile(r"^cahier critique(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Journal", re.compile(r"^journal(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Archives", re.compile(r"^archives(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Archive", re.compile(r"^archive(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
    ("Disparitions", re.compile(r"^disparitions(?:(?:\s*[·:–—-]\s*)|\s+)(\S.*)$", re.IGNORECASE)),
)


def normalize_article_heading(title: str) -> tuple[str, str]:
    for section, pattern in ARTICLE_SECTION_HEADINGS:
        if match := pattern.match(title):
            return match.group(1).strip(), section
    return title, ""


def parse_toc(text: str, page_count: int) -> list[dict]:
    lines = text.splitlines()
    width = max((len(line) for line in lines), default=160)
    column_boundary = max(62, int(width * 0.42))
    columns: dict[int, list[dict]] = {0: [], 1: []}
    latest: dict[int, dict | None] = {0: None, 1: None}
    for line in lines:
        for offset, raw in layout_segments(line):
            column = 1 if offset >= column_boundary else 0
            match = re.match(r"^(\d{1,3})\s+(.+)$", raw)
            if match and 5 <= int(match.group(1)) <= page_count:
                item = {"page": int(match.group(1)), "title": match.group(2).strip()}
                columns[column].append(item)
                latest[column] = item
            elif (
                latest[column]
                and len(raw) > 2
                and not re.match(r"^(?:APPEL|©|[A-ZÀ-Ÿ]+\s+20\d{2}|\d{1,3}\b)", raw)
            ):
                latest[column]["title"] += f" {raw}"
    output = []
    for item in columns[0] + columns[1]:
        title = clean_toc_title(item["title"])
        if len(title) >= 3 and not re.search(r"€|www\.|@cahiers", title, re.IGNORECASE):
            output.append({"page": item["page"], "title": title})
    return output


def extract_toc(reader: PdfReader) -> list[dict]:
    candidates = []
    for page_index in range(1, min(5, len(reader.pages))):
        try:
            text = reader.pages[page_index].extract_text(extraction_mode="layout") or ""
        except Exception:
            text = reader.pages[page_index].extract_text() or ""
        entries = parse_toc(text, len(reader.pages))
        candidates.append((len(entries), entries))
    count, entries = max(candidates, key=lambda candidate: candidate[0])
    if count < 12:
        raise ValueError("无法识别电影手册目录页。")
    return entries


FRONT_MATTER_SECTIONS = (
    ("Courrier des lecteurs", re.compile(r"\bCOURRIER DES LECTEURS\b", re.IGNORECASE)),
    ("Courrier des lectrices", re.compile(r"\bCOURRIER DES LECTRICES\b", re.IGNORECASE)),
    ("Archives", re.compile(r"\bARCHIVES\b", re.IGNORECASE)),
    ("Top 10 des lecteurs et lectrices", re.compile(r"\bTOP 10\b", re.IGNORECASE)),
)


def editorial_heading(layout_text: str) -> str:
    lines = [clean_text(line) for line in layout_text.splitlines() if line.strip()]
    marker = next((index for index, line in enumerate(lines) if line.upper() == "ÉDITORIAL"), -1)
    if marker < 0:
        return "Éditorial"
    byline = next((index for index in range(marker + 1, min(len(lines), marker + 6)) if re.match(r"^par\s+\S", lines[index], re.IGNORECASE)), -1)
    if byline < 0:
        return "Éditorial"
    title = " ".join(lines[marker + 1:byline]).strip()
    return f"{title} {lines[byline]}" if title else "Éditorial"


def front_page_title(layout_text: str, section: str) -> str:
    candidates = []
    for line in layout_text.splitlines():
        for _offset, fragment in layout_segments(line):
            value = clean_text(fragment).strip(" .–—-")
            letters = re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]", value)
            if len(letters) < 5 or any(letter != letter.upper() for letter in letters):
                continue
            if re.search(r"CAHIERS DU CINÉMA|JUILLET|JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE", value, re.IGNORECASE):
                continue
            if any(pattern.search(value) for _label, pattern in FRONT_MATTER_SECTIONS):
                continue
            if value not in candidates:
                candidates.append(value)
    return " · ".join(candidates[:2]) if section.startswith("Courrier") else ""


def front_matter_entries(reader: PdfReader, first_toc_page: int) -> dict[int, list[str]]:
    try:
        page_five = reader.pages[4].extract_text(extraction_mode="layout") or ""
    except Exception:
        page_five = reader.pages[4].extract_text() or ""
    entries = {5: [editorial_heading(page_five)]}
    active_section = ""
    for page_number in range(6, first_toc_page):
        try:
            layout_text = reader.pages[page_number - 1].extract_text(extraction_mode="layout") or ""
        except Exception:
            layout_text = reader.pages[page_number - 1].extract_text() or ""
        section = next((label for label, pattern in FRONT_MATTER_SECTIONS if pattern.search(layout_text)), "")
        if not section or section == active_section:
            continue
        active_section = section
        title = front_page_title(layout_text, section)
        entries[page_number] = [f"{section} · {title}" if title else section]
    return entries


def page_reading_text(text: str) -> str:
    text = re.sub(r"\bCAHIERS DU CINÉMA\b", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\b(?:JANVIER|FÉVRIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOÛT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DÉCEMBRE)\s+20\d{2}\b", "", text, flags=re.IGNORECASE)
    return clean_text(text)


def extract_issue(issue: Path) -> dict:
    reader = PdfReader(issue)
    entries = extract_toc(reader)
    grouped: dict[int, list[str]] = {}
    for entry in entries:
        grouped.setdefault(entry["page"], []).append(entry["title"])
    starts = sorted(grouped)
    editorial_injected = starts[0] > 5
    if starts[0] > 5:
        grouped.update(front_matter_entries(reader, starts[0]))
        starts = sorted(grouped)

    extracted_pages = {
        page_number: page_reading_text(reader.pages[page_number - 1].extract_text() or "")
        for page_number in range(5, len(reader.pages) + 1)
    }
    last_text_page = max(
        (page for page, text in extracted_pages.items() if len(re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]", text)) >= 40),
        default=starts[-1],
    )
    starts = [page for page in starts if page <= last_text_page]
    issue_number_match = re.search(r"N[º°]\s*(\d{3})", reader.pages[0].extract_text() or "", re.IGNORECASE)
    issue_number = issue_number_match.group(1) if issue_number_match else ""
    issue_id = document_id(issue.name)
    articles = []
    covered_pages: list[int] = []
    for index, start_page in enumerate(starts):
        end_page = starts[index + 1] - 1 if index + 1 < len(starts) else last_text_page
        pages = list(range(start_page, end_page + 1))
        covered_pages.extend(pages)
        titles = list(dict.fromkeys(grouped[start_page]))
        title = " · ".join(titles)
        author_match = re.search(r"\s+par\s+([^·]{2,90})$", title, re.IGNORECASE)
        author = author_match.group(1).strip() if author_match else ""
        if author_match:
            title = title[:author_match.start()].strip()
        identity_title = title
        title, section = normalize_article_heading(title)
        if editorial_injected and start_page == 5:
            section = "Éditorial"
        spreads = [
            {
                "page": page,
                "text": extracted_pages[page],
                "wordCount": len(extracted_pages[page].split()),
            }
            for page in pages
        ]
        word_count = sum(spread["wordCount"] for spread in spreads)
        cadence_days = 2 if word_count > 1800 or len(pages) > 4 else 1
        digest_title = "Éditorial et courrier des lecteurs" if editorial_injected and start_page == 5 else identity_title
        digest = hashlib.sha1(f"{normalized(issue.name)}|{start_page}|{digest_title}".encode("utf-8")).hexdigest()[:14]
        articles.append({
            "id": f"article-{digest}",
            "issueId": issue_id,
            "title": title,
            **({"section": section} if section else {}),
            "author": author,
            "level": "B1" if word_count < 900 else "B2",
            "pages": pages,
            "readMinutes": max(3, math.ceil(word_count / 180)),
            "cadenceDays": cadence_days,
            "wordCount": word_count,
            "focusZh": "先从原刊图像建立语境，再在可选中文字中辨认论点、连接词与作者语气。",
            "questionZh": "作者在这篇文章中提出的核心判断是什么？请用法语摘录一句证据。",
            "spreads": spreads,
        })
    assert covered_pages == list(range(5, last_text_page + 1))
    return {
        "id": issue_id,
        "title": issue_title(issue),
        "number": issue_number,
        "fileName": normalized(issue.name),
        "bytes": issue.stat().st_size,
        "articles": articles,
        "pageCount": len(reader.pages),
        "indexedThroughPage": last_text_page,
    }


def main() -> None:
    PERSONAL.mkdir(parents=True, exist_ok=True)
    PRIVATE_DATA.mkdir(parents=True, exist_ok=True)

    a1 = find_named(APP_SUPPORT / "library/Edito B2", lambda name: name.startswith("Notes sur le français") and name.endswith(".pdf"))
    a2 = find_named(DOWNLOADS, lambda name: name == "Notes sur le français A2.1-A2.2.docx")
    delf = find_named(APPLE_BOOKS, lambda name: name.startswith("Reussir-Le-Delf-b2") and name.endswith(".pdf"))
    copy_private(a1, PERSONAL / "Notes sur le français A1.pdf")
    copy_private(a2, PERSONAL / "Notes sur le français A2.docx")
    copy_private(delf, PERSONAL / "Réussir le DELF B2.pdf")
    subprocess.run([
        "/usr/bin/textutil", "-convert", "html", "-output",
        str(PERSONAL / "Notes sur le français A2.html"), str(PERSONAL / "Notes sur le français A2.docx"),
    ], check=True)

    issues = sorted(
        (path for path in APPLE_BOOKS.iterdir() if path.is_file() and "cahiers" in normalized(path.name).lower() and path.suffix.lower() == ".pdf"),
        key=lambda path: issue_sort_key(path.name),
        reverse=True,
    )
    if len(issues) != 29:
        raise ValueError(f"电影手册应为 29 期，实际发现 {len(issues)} 期。")
    archive_issues = [extract_issue(issue) for issue in issues]
    all_articles = [article for issue in archive_issues for article in issue["articles"]]
    payload = {
        "schemaVersion": 2,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "issues": archive_issues,
        "counts": {
            "issues": len(archive_issues),
            "articles": len(all_articles),
            "readingDays": sum(article["cadenceDays"] for article in all_articles),
        },
    }
    assert len(all_articles) > 1_000
    assert len({article["id"] for article in all_articles}) == len(all_articles)
    assert all(article["spreads"] and article["pages"] for article in all_articles)
    (PRIVATE_DATA / "cahiers-articles.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({
        "notes": 3,
        "issues": len(archive_issues),
        "articles": len(all_articles),
        "readingDays": payload["counts"]["readingDays"],
        "latest": archive_issues[0]["title"],
    }, ensure_ascii=False))


if __name__ == "__main__":
    assert restore_lost_f_ligatures("magniique diicile Ishii xvii") == "magnifique dificile Ishii xvii"
    assert normalize_article_heading("Evénement Y a-t-il quelqu’un pour sauver le rire ?") == (
        "Y a-t-il quelqu’un pour sauver le rire ?", "Événement"
    )
    assert editorial_heading("ÉDITORIAL\nLes temps difficiles\npar Marcos Uzal\nRécemment") == "Les temps difficiles par Marcos Uzal"
    assert normalize_article_heading("Courrier des lecteurs · Sous la polis des U.S.") == (
        "Sous la polis des U.S.", "Courrier des lecteurs"
    )
    main()
