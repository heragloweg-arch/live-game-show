#!/usr/bin/env python3
"""Extract the 100-question DOCX into an inactive, auditable review queue.

The parser never guesses an answer. A question is structurally eligible only when
it has exactly four distinct options and exactly one literal check mark (✓).
Everything else remains inactive and requires human review.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
QUESTION_RE = re.compile(r"^\s*\.?\s*(\d{1,3})\s+(.+?)\s*$")
EXPLANATION_PREFIXES = (
    "هل تعلم", "حقيقة", "للتذكير", "توضيح", "معلومة", "ملاحظة",
    "تاريخ مهم", "أهمية تاريخية", "أصل التسمية", "معلومة إضافية",
    "معلومة جغرافية",
)


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\u00a0", " ")
    return re.sub(r"\s+", " ", text).strip()


def read_paragraphs(path: Path) -> list[str]:
    with ZipFile(path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
    paragraphs = []
    for paragraph in root.findall(".//w:p", NS):
        text = normalize("".join(node.text or "" for node in paragraph.findall(".//w:t", NS)))
        if text:
            paragraphs.append(text)
    return paragraphs


def question_starts(paragraphs: list[str]) -> list[tuple[int, int, str]]:
    starts = []
    for index, line in enumerate(paragraphs):
        match = QUESTION_RE.match(line)
        if not match:
            continue
        number = int(match.group(1))
        if not 1 <= number <= 100:
            continue
        body = match.group(2)
        # Options such as "23 .أ" are not question starts. Most question lines
        # contain an Arabic question mark; the fallback protects malformed marks
        # in later sections without treating numeric options as questions.
        looks_like_question = "؟" in line or "?" in line
        fallback_question = number >= 40 and len(body) >= 20 and not re.match(r"^[أبجد]\.?\s", body)
        if looks_like_question or fallback_question:
            starts.append((index, number, line))
    unique: list[tuple[int, int, str]] = []
    seen: set[int] = set()
    for start in starts:
        if start[1] not in seen:
            unique.append(start)
            seen.add(start[1])
    return unique


def clean_option(raw: str) -> tuple[str, bool]:
    marked = "✓" in raw
    value = raw.replace("✓", "").replace("ṿ", "")
    # Remove common option labels in either RTL extraction order.
    value = re.sub(r"^\s*[أبجد]\s*\.\s*", "", value)
    value = re.sub(r"^\s*\.\s*[أبجد]\s*", "", value)
    value = re.sub(r"^\s*[أبجد]\s*", "", value)
    value = re.sub(r"^\s*\.\s*", "", value)
    return normalize(value), marked


def extract(path: Path) -> tuple[list[dict], dict]:
    paragraphs = read_paragraphs(path)
    starts = question_starts(paragraphs)
    records: list[dict] = []
    for offset, (index, number, source_line) in enumerate(starts):
        end = starts[offset + 1][0] if offset + 1 < len(starts) else len(paragraphs)
        block = paragraphs[index + 1 : end]
        option_lines: list[str] = []
        for line in block:
            if line.startswith(EXPLANATION_PREFIXES):
                break
            if not line.startswith(("الفئة", "القسم")):
                option_lines.append(line)
            if len(option_lines) == 4:
                break
        options: list[str] = []
        marked_indices: list[int] = []
        for raw in option_lines[:4]:
            option, marked = clean_option(raw)
            options.append(option)
            if marked:
                marked_indices.append(len(options) - 1)
        prompt = re.sub(r"^\s*\.?\s*\d{1,3}\s+", "", source_line)
        prompt = normalize(prompt)
        reasons: list[str] = []
        if len(options) != 4:
            reasons.append("expected_exactly_four_options")
        if len(set(options)) != len(options):
            reasons.append("duplicate_options")
        if len(marked_indices) != 1:
            reasons.append("expected_exactly_one_explicit_answer_marker")
        if any(not option for option in options):
            reasons.append("empty_option")
        eligible = not reasons
        records.append({
            "source": "100_سؤال_مسابقات_عامة.docx",
            "sourceIndex": number - 1,
            "sourceQuestionNumber": number,
            "sourceLine": index + 1,
            "id": hashlib.sha256(f"qaddaha-docx-100:{number}:{prompt}".encode("utf-8")).hexdigest()[:32],
            "category": "معلومات عامة",
            "type": "knowledge",
            "subtype": "general",
            "difficulty": "normal",
            "prompt": prompt,
            "options": options,
            "correctIndex": marked_indices[0] if eligible else None,
            "qaStatus": "needs_review_structurally_eligible" if eligible else "needs_review",
            "active": False,
            "reasons": reasons,
            "sourceAnswerEvidence": "literal_check_mark_only",
        })
    numbers = [record["sourceQuestionNumber"] for record in records]
    report = {
        "source": str(path),
        "expectedQuestions": 100,
        "detectedQuestions": len(records),
        "missingQuestionNumbers": sorted(set(range(1, 101)) - set(numbers)),
        "duplicateQuestionNumbers": sorted(number for number in set(numbers) if numbers.count(number) > 1),
        "structurallyEligible": sum(record["qaStatus"] == "needs_review_structurally_eligible" for record in records),
        "blockedForHumanReview": sum(record["qaStatus"] == "needs_review" for record in records),
        "activation": "blocked_until_human_factual_and_wording_review",
        "reasons": {
            reason: sum(reason in record["reasons"] for record in records)
            for reason in sorted({reason for record in records for reason in record["reasons"]})
        },
    }
    return records, report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    records, report = extract(args.source)
    args.output.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
