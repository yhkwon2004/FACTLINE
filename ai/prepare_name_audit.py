"""Makes the sentences scripts/audit-names.ts reads: a public corpus whose personal names are marked.

    python ai/prepare_name_audit.py <folder>

Downloads the named-entity part of KLUE (CC BY-SA 4.0) at a pinned revision, checks both files against their
checksums and writes <folder>/ner-train.jsonl and <folder>/ner-validation.jsonl, one sentence a line:
{"text": "...", "entities": [{"start": 0, "end": 3, "type": "PS", "text": "..."}]}.

Nothing in this repository is trained on these sentences and they are not kept in it. The train split is where
the thresholds of src/domain/ai/names.ts were chosen; the validation split was read once, totals only.
"""
import hashlib
import json
import pathlib
import sys
import urllib.request

import pyarrow.parquet as pq

REVISION = "349481ec73fff722f88e0453ca05c77a447d967c"
SOURCE = "https://huggingface.co/datasets/klue/klue/resolve/" + REVISION + "/ner/{split}-00000-of-00001.parquet"
SHA256 = {
    "train": "291ded874432fa413e5007ec3770b41bb2e76f44a4e42cc7cc22cb4ebd8c27b6",
    "validation": "db2129c2ae38fc9a7de630d902cd41f80ac6174f620a8318b4d80569e31b9f84",
}
# The order of the tags in the dataset: one tag for each character of a sentence.
LABELS = ["B-DT", "I-DT", "B-LC", "I-LC", "B-OG", "I-OG", "B-PS", "I-PS", "B-QT", "I-QT", "B-TI", "I-TI", "O"]


def spans(tags):
    found, start, kind = [], None, None
    for index, tag in enumerate(list(tags) + [LABELS.index("O")]):
        label = LABELS[tag]
        if start is not None and not (label.startswith("I-") and label[2:] == kind):
            found.append((start, index, kind))
            start = None
        if label.startswith("B-"):
            start, kind = index, label[2:]
    return found


def main():
    if len(sys.argv) != 2:
        raise SystemExit("usage: python ai/prepare_name_audit.py <folder>")
    folder = pathlib.Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for split, expected in SHA256.items():
        parquet = folder / f"ner-{split}.parquet"
        if not parquet.exists():
            urllib.request.urlretrieve(SOURCE.format(split=split), parquet)
        if hashlib.sha256(parquet.read_bytes()).hexdigest() != expected:
            raise SystemExit(f"{parquet}: not the file this was written for")
        sentences = people = 0
        with open(folder / f"ner-{split}.jsonl", "w", encoding="utf-8") as out:
            for row in pq.read_table(parquet).to_pylist():
                characters = row["tokens"]
                # Offsets are those of the text only if every token is one character.
                if any(len(character) != 1 for character in characters):
                    raise SystemExit(f"{parquet}: a token longer than one character")
                text = "".join(characters)
                entities = [{"start": start, "end": end, "type": kind, "text": text[start:end]} for start, end, kind in spans(row["ner_tags"])]
                people += sum(1 for entity in entities if entity["type"] == "PS")
                sentences += 1
                out.write(json.dumps({"text": text, "entities": entities}, ensure_ascii=False) + "\n")
        print(f"{split}: {sentences} sentences, {people} marked people")


if __name__ == "__main__":
    main()
