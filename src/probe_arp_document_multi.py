"""R56: amostra fixa distinta, descricoes unicas; nenhum dado atribuido a ata."""
import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from probe_arp_documents import ORG, MULTI_LABEL, MULTI_URL, inspect_pdf, run_poppler, run_probe
from probe_arp_document_identity import compare_text, valid_cnpj
from probe_arp_document_structure import compare_structure, words, STOP

PURCHASE = ORG + "-1-000070/2026"
ATA_ID = PURCHASE + ":ata:3"
MAX_ITEMS = 60
MAX_CANDIDATES = 8


def plan_multi(atas, contracts, details, procedures):
    a = [x for x in atas if x.get("id") == ATA_ID]
    d = [x for x in details if x.get("ataId") == ATA_ID]
    p = [x for x in procedures if x.get("pncpId") == PURCHASE]
    if len(a) != 1 or len(d) != 1 or len(p) != 1:
        return [], None
    ata = a[0]
    if ata.get("procurementId") != PURCHASE or ata.get("sequence") != 3 or "compras" in d[0]:
        return [], None
    files = [f for f in d[0].get("files", []) if f.get("seq") == 1]
    if len(files) != 1 or files[0].get("type") != 11:
        return [], None
    number = re.fullmatch(r"([0-9]{1,10})(?:/(20[0-9]{2}))?", str(ata.get("number", "")))
    if not number or int(number[1]) < 1:
        return [], None
    try:
        year = number[2] or str(date.fromisoformat(ata["signed"]).year)
    except (ValueError, TypeError, KeyError):
        return [], None
    linked = [c for c in contracts if c.get("source") == "pncp" and
              c.get("procurementId") == PURCHASE and c.get("ataControl") == PURCHASE + "-000003"]
    if not linked or any(not valid_cnpj(c.get("supplierCnpj")) or
                         c["supplierCnpj"].startswith(ORG[:8]) for c in linked):
        return [], None
    ids = {c["supplierCnpj"] for c in linked}
    if len(ids) != 1:
        return [], None
    items = p[0].get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_ITEMS:
        return [], None
    seen, descriptions = set(), {}
    for item in items:
        n, description = item.get("number"), item.get("description")
        if (item.get("pncpId") != PURCHASE or type(n) is not int or n < 1 or n in seen or
                not isinstance(description, str) or not 1 <= len(description.strip()) <= 240 or
                not isinstance(item.get("results"), list)):
            return [], None
        seen.add(n)
        descriptions[n] = tuple(words(description))
    frequencies = Counter(descriptions.values())
    matching = 0
    candidates = []
    for item in items:
        results = item["results"]
        if not any(r.get("status") == 1 and not r.get("cancelledAt") and r.get("supplierType") == "PJ" and
                   r.get("supplierCnpj") in ids for r in results):
            continue
        matching += 1
        signature = descriptions[item["number"]]
        significant = {w for w in signature if len(w) >= 3 and w.isalpha() and w not in STOP}
        if len(results) == 1 and frequencies[signature] == 1 and len(significant) >= 2:
            candidates.append(item["description"])
    if not 1 <= len(candidates) <= MAX_CANDIDATES:
        return [], None
    return [(MULTI_LABEL, MULTI_URL)], {
        "number": int(number[1]), "year": year, "candidates": ids,
        "linkedInstruments": len(linked), "tenderItems": len(items),
        "matchingItems": matching, "descriptions": candidates,
    }


def compare_multi(raw, context):
    identity = compare_text(raw, context)
    output = {"identity": identity, "canonicalWriteAuthorized": False,
              "itemSupplierAttributionAuthorized": False,
              "tenderItems": context["tenderItems"], "matchingItems": context["matchingItems"],
              "discriminatingDescriptions": len(context["descriptions"])}
    if not identity["expectedArpNumberAndYearMentioned"] or not identity["linkedIdentifiersMentioned"]:
        return {**output, "comparisonStatus": "identity_markers_not_observed"}
    counts = {"descriptionsWithAnyContentWord": 0, "descriptionsWithAllContentWordsOnSamePage": 0,
              "descriptionsWithFullSequence": 0, "descriptionsWithFullSequenceAndTableMarkers": 0,
              "descriptionsWithFullSequenceOnExactlyOnePage": 0}
    for description in context["descriptions"]:
        r = compare_structure(raw, {**context, "description": description})
        if r["structureStatus"] != "diagnostic_only":
            raise ValueError("unexpected_structure_status")
        c = r["pageCounts"]
        counts["descriptionsWithAnyContentWord"] += c["pagesWithAnyContentWord"] > 0
        counts["descriptionsWithAllContentWordsOnSamePage"] += c["pagesWithAllContentWords"] > 0
        counts["descriptionsWithFullSequence"] += c["pagesWithFullSequence"] > 0
        counts["descriptionsWithFullSequenceAndTableMarkers"] += c["pagesWithFullSequenceAndTableMarkers"] > 0
        counts["descriptionsWithFullSequenceOnExactlyOnePage"] += c["pagesWithFullSequence"] == 1
    return {**output, "comparisonStatus": "diagnostic_only", "counts": counts}


def inspect_multi(pdf, context, parser=run_poppler):
    text = None
    def capture(command, data):
        nonlocal text
        result = parser(command, data)
        if command[0] == "pdftotext":
            text = result
        return result
    result = inspect_pdf(pdf, capture)
    if result["status"] == "text_observed" and text is not None:
        result["comparison"] = compare_multi(text, context)
    return result


def run_multi(atas, contracts, details, procedures, dry_run=False, client=None, parser=run_poppler):
    plan, context = plan_multi(atas, contracts, details, procedures)
    if dry_run:
        return {"planned": len(plan), "networkRequests": 0,
                "tenderItems": context["tenderItems"] if context else 0,
                "matchingItems": context["matchingItems"] if context else 0,
                "discriminatingDescriptions": len(context["descriptions"]) if context else 0,
                "canonicalWriteAuthorized": False, "itemSupplierAttributionAuthorized": False}
    result = run_probe(plan, client=client, inspector=lambda pdf: inspect_multi(pdf, context, parser))
    result["caution"] = ("Coincidencias lexicais em descricoes unicas no catalogo da compra, "
                         "nao prova de linha, papel, item registrado, valor, quantidade ou assinatura.")
    return result


def main():
    root = Path("data/procurement")
    def read(name):
        return json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    result = run_multi(read("atas")["atas"], read("contracts")["contracts"],
                       read("ata-participants").get("details", []),
                       read("tender-items")["procedures"], "--dry-run" in sys.argv)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise SystemExit("Sondagem multi-item interrompida; nenhum dado persistido.")
