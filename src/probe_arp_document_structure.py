"""R55: estrutura lexical na mesma pagina; diagnostico, nunca extracao de valores."""
import json
import re
import sys
from pathlib import Path
from probe_arp_documents import inspect_pdf, run_poppler, run_probe
from probe_arp_document_identity import compare_text, normalize
from probe_arp_document_alternative import plan_alternative

WORD = re.compile(r"[a-z0-9]+")
STOP = {"de", "do", "da", "dos", "das", "em", "para", "com", "por", "uma", "um", "e", "a", "o", "as", "os"}
HEADERS = {
    "item": re.compile(r"\b(?:item|itens)\b"),
    "description": re.compile(r"\b(?:descricao|especificacao|objeto)\b"),
    "quantity": re.compile(r"\b(?:quantidade|quant|qtd|qtde)\b"),
    "unitPrice": re.compile(r"\b(?:valor|preco|vl|vr)\s+(?:unitario|unit|un)\b"),
    "totalPrice": re.compile(r"\b(?:valor|preco|vl|vr)\s+total\b"),
}


def words(value):
    return WORD.findall(normalize(value))


def sequence_present(tokens, expected):
    return " " + " ".join(expected) + " " in " " + " ".join(tokens) + " "


def page_lines(page):
    return [words(line) for line in page.splitlines()]


def compare_structure(raw, context):
    identity = compare_text(raw, context)
    output = {"identity": identity, "canonicalWriteAuthorized": False,
              "itemSupplierAttributionAuthorized": False}
    if not identity["expectedArpNumberAndYearMentioned"] or not identity["linkedIdentifiersMentioned"]:
        return {**output, "structureStatus": "identity_markers_not_observed"}
    expected = words(context["description"])
    significant = {w for w in expected if len(w) >= 3 and w.isalpha() and w not in STOP}
    if len(significant) < 2:
        return {**output, "structureStatus": "insufficient_lexical_discrimination"}
    counts = {"pagesWithAnyContentWord": 0, "pagesWithAllContentWords": 0,
              "pagesWithNormalizedSingleLine": 0, "pagesWithWrappedSequence": 0,
              "pagesWithWrappedSequenceOnly": 0, "pagesWithFullSequence": 0,
              "pagesWithFullSequenceAndTableMarkers": 0,
              "pagesWithItemDescriptionQuantityMarkers": 0,
              "pagesWithItemDescriptionQuantityAndPriceMarkers": 0,
              "maxDistinctContentWordsOnOnePage": 0}
    header_counts = dict.fromkeys(HEADERS, 0)
    for page in raw.split("\f"):
        lines = page_lines(page)
        unique = {w for line in lines for w in line}
        matched = len(unique & significant)
        counts["pagesWithAnyContentWord"] += bool(matched)
        counts["pagesWithAllContentWords"] += matched == len(significant)
        counts["maxDistinctContentWordsOnOnePage"] = max(counts["maxDistinctContentWordsOnOnePage"], matched)
        single = any(sequence_present(line, expected) for line in lines)
        wrapped = False
        # No joining pages, blank lines or unrelated nonadjacent lines.
        for i in range(len(lines)):
            for width in (2, 3):
                window = lines[i:i + width]
                if len(window) != width or not all(window):
                    continue
                if sequence_present([w for line in window for w in line], expected) and not any(
                        sequence_present(line, expected) for line in window):
                    wrapped = True
                    break
            if wrapped:
                break
        full = single or wrapped
        counts["pagesWithNormalizedSingleLine"] += single
        counts["pagesWithWrappedSequence"] += wrapped
        counts["pagesWithWrappedSequenceOnly"] += wrapped and not single
        counts["pagesWithFullSequence"] += full
        # A marker on a page is not a detected table or an identified column.
        markers = {name: bool(pattern.search(normalize(page))) for name, pattern in HEADERS.items()}
        for name, present in markers.items():
            header_counts[name] += present
        table = markers["item"] and markers["description"] and markers["quantity"]
        counts["pagesWithItemDescriptionQuantityMarkers"] += table
        counts["pagesWithItemDescriptionQuantityAndPriceMarkers"] += table and (markers["unitPrice"] or markers["totalPrice"])
        counts["pagesWithFullSequenceAndTableMarkers"] += full and table
    return {**output, "structureStatus": "diagnostic_only", "significantWordCount": len(significant),
            "pageCounts": counts, "headerMarkerPages": header_counts}


def inspect_structure(pdf, context, parser=run_poppler):
    text = None
    def capture(command, data):
        nonlocal text
        result = parser(command, data)
        if command[0] == "pdftotext":
            text = result
        return result
    result = inspect_pdf(pdf, capture)
    if result["status"] == "text_observed" and text is not None:
        result["structure"] = compare_structure(text, context)
    return result


def run_structure(atas, contracts, details, procedures, dry_run=False, client=None, parser=run_poppler):
    plan, context = plan_alternative(atas, contracts, details, procedures)
    if dry_run:
        return {"planned": len(plan), "networkRequests": 0,
                "canonicalWriteAuthorized": False, "itemSupplierAttributionAuthorized": False}
    result = run_probe(plan, client=client, inspector=lambda pdf: inspect_structure(pdf, context, parser))
    result["caution"] = ("Sequencia lexical e marcadores na mesma pagina; nao comprovam "
                         "tabela, coluna, item, quantidade, valor, fornecedor ou assinatura.")
    return result


def main():
    root = Path("data/procurement")
    def read(name):
        return json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    report = run_structure(read("atas")["atas"], read("contracts")["contracts"],
                           read("ata-participants").get("details", []),
                           read("tender-items")["procedures"], "--dry-run" in sys.argv)
    print(json.dumps(report, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("Diagnostico estrutural interrompido; nenhum dado persistido.")
