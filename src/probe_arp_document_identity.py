"""R50: confronto textual focal, sem imputar identidade de fornecedor ou item."""
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path
from probe_arp_documents import ORG, plan_samples, inspect_pdf, run_poppler, run_probe

PURCHASE = ORG + "-1-000011/2026"
LABEL = "supplier_missing"
CNPJ_PATTERN = r"(?<![0-9])(?:[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}|[0-9]{14})(?![0-9])"
CNPJ = re.compile(CNPJ_PATTERN)
LABELLED_CNPJ = re.compile(r"\bcnpj(?:\s*/\s*mf)?\s*(?:(?:n(?:o|[.°])?|numero)\s*)?[:.]?\s*(" + CNPJ_PATTERN + ")")
ARP_NUMBER = re.compile(r"\bata\s+de\s+registro\s+de\s+precos\s*(?:(?:n(?:o|[.°])?|numero)\s*[:.]?\s*)?([0-9]{1,10})(?:\s*/\s*(20[0-9]{2}))?(?![0-9/]|\s*/)")


def normalize(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold())
                   if not unicodedata.combining(c))


def valid_cnpj(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{14}", value) or len(set(value)) == 1:
        return False
    def digit(weights):
        remainder = sum(int(n) * w for n, w in zip(value, weights)) % 11
        return 0 if remainder < 2 else 11 - remainder
    return (digit([5,4,3,2,9,8,7,6,5,4,3,2]) == int(value[12]) and
            digit([6,5,4,3,2,9,8,7,6,5,4,3,2]) == int(value[13]))


def plan_comparison(atas, contracts, details):
    plan = [p for p in plan_samples(atas, contracts, details) if p[0] == LABEL]
    if not plan:
        return [], None
    ata = next(a for a in atas if a["id"] == PURCHASE + ":ata:1")
    match = re.fullmatch(r"([0-9]{1,10})(?:/(20[0-9]{2}))?", str(ata.get("number", "")))
    if not match or int(match[1]) < 1:
        return [], None
    try:
        year = match[2] or str(date.fromisoformat(ata["signed"]).year)
    except (ValueError, KeyError, TypeError):
        return [], None
    linked = [c for c in contracts if c.get("source") == "pncp" and c.get("ataControl") == PURCHASE + "-000001"]
    candidates = {c["supplierCnpj"] for c in linked if valid_cnpj(c.get("supplierCnpj"))
                  and not c["supplierCnpj"].startswith(ORG[:8])}
    if not candidates:
        return [], None
    return plan, {"number": int(match[1]), "year": year,
                  "linkedInstruments": len(linked), "candidates": candidates}


def compare_text(raw, context):
    candidates = context["candidates"]
    found, labelled, mentions = set(), set(), set()
    matched_pages = 0
    supplier_marker_pages = 0
    for page in raw.split("\f"):
        text = normalize(page)
        page_ids = {re.sub(r"[^0-9]", "", m.group()) for m in CNPJ.finditer(text)}
        page_ids = {i for i in page_ids if valid_cnpj(i)}
        labels = {re.sub(r"[^0-9]", "", m.group(1)) for m in LABELLED_CNPJ.finditer(text)}
        found.update(page_ids)
        labelled.update(labels & page_ids)
        if page_ids & candidates:
            matched_pages += 1
            if re.search(r"\bforneced(?:or|ores)\b", text):
                supplier_marker_pages += 1
        mentions.update((int(m[1]), m[2]) for m in ARP_NUMBER.finditer(text))
    number, year = context["number"], context["year"]
    institution = {i for i in found if i.startswith(ORG[:8])}
    matching = found & candidates
    return {
        "linkedInstruments": context["linkedInstruments"],
        "distinctLinkedCorporateIdentifiers": len(candidates),
        "distinctValidNumericCnpjInText": len(found),
        "institutionIdentifiers": len(institution),
        "linkedIdentifiersMentioned": len(matching),
        "linkedIdentifiersWithCnpjLabel": len(matching & labelled),
        "otherCorporateIdentifiers": len(found - institution - candidates),
        "pagesWithLinkedIdentifier": matched_pages,
        "pagesWithLinkedIdentifierAndSupplierWord": supplier_marker_pages,
        "expectedArpNumberAndYearMentioned": (number, year) in mentions,
        "expectedArpNumberWithoutYearMentioned": (number, None) in mentions,
        "otherArpNumberMentions": len(mentions - {(number, year), (number, None)}),
        "itemSupplierAttributionAuthorized": False
    }


def inspect_comparison(pdf, context, parser=run_poppler):
    text = None
    def capture(command, data):
        nonlocal text
        result = parser(command, data)
        if command[0] == "pdftotext":
            text = result
        return result
    result = inspect_pdf(pdf, capture)
    if result["status"] == "text_observed" and text is not None:
        result["comparison"] = compare_text(text, context)
    return result


def run_comparison(atas, contracts, details, dry_run=False, client=None, parser=run_poppler):
    plan, context = plan_comparison(atas, contracts, details)
    if dry_run:
        return {"planned": len(plan), "networkRequests": 0,
                "linkedInstruments": context["linkedInstruments"] if context else 0,
                "distinctLinkedCorporateIdentifiers": len(context["candidates"]) if context else 0,
                "canonicalWriteAuthorized": False}
    report = run_probe(plan, client=client, inspector=lambda pdf: inspect_comparison(pdf, context, parser))
    report["caution"] = ("Mencoes textuais e coincidencias de CNPJ numerico; nao comprovam "
                         "papel do fornecedor, assinatura, item, quantidade ou valor.")
    return report


def main():
    root = Path("data/procurement")
    def read(name):
        return json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    result = run_comparison(read("atas")["atas"], read("contracts")["contracts"],
                            read("ata-participants").get("details", []), "--dry-run" in sys.argv)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("Confronto documental interrompido; nenhum dado persistido.")
