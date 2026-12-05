"""R54: sondagem de uma alternativa de um item, somente contagens.
Nao prova assinatura, papel do fornecedor, valores ou quantitativos da ata.
"""
import json
import re
import sys
from collections import Counter
from datetime import date
from decimal import Decimal
from pathlib import Path
from probe_arp_documents import (ORG, ALTERNATIVE_LABEL, ALTERNATIVE_URL,
                                 inspect_pdf, run_poppler, run_probe)
from probe_arp_document_identity import compare_text, normalize, valid_cnpj

PURCHASE = ORG + "-1-000232/2025"
ATA_ID = PURCHASE + ":ata:1"
# Somente numeros textuais pt-BR; nao interpretar outro formato como zero.
NUMBER_TOKEN = re.compile(r"(?<![\w.,+-])(?:[0-9]{1,3}(?:\.[0-9]{3})+|[0-9]+)(?:,[0-9]+)?(?![\w.,])")


def canonical_decimal(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,13}(?:\.[0-9]{1,8})?", value):
        return None
    return Decimal(value)


def plan_alternative(atas, contracts, details, procedures):
    a = [x for x in atas if x.get("id") == ATA_ID]
    d = [x for x in details if x.get("ataId") == ATA_ID]
    p = [x for x in procedures if x.get("pncpId") == PURCHASE]
    if len(a) != 1 or len(d) != 1 or len(p) != 1:
        return [], None
    ata = a[0]
    if (ata.get("procurementId") != PURCHASE or ata.get("sequence") != 1 or
            "compras" in d[0]):
        return [], None
    files = [f for f in d[0].get("files", []) if f.get("seq") == 1]
    if len(files) != 1 or files[0].get("type") != 11:
        return [], None
    number = re.fullmatch(r"([0-9]{1,10})(?:/(20[0-9]{2}))?", str(ata.get("number", "")))
    if not number or int(number[1]) < 1:
        return [], None
    try:
        year = number[2] or str(date.fromisoformat(ata["signed"]).year)
    except (TypeError, ValueError, KeyError):
        return [], None
    linked = [c for c in contracts if c.get("source") == "pncp" and
              c.get("procurementId") == PURCHASE and c.get("ataControl") == PURCHASE + "-000001"]
    if not linked or any(not valid_cnpj(c.get("supplierCnpj")) or
                         c["supplierCnpj"].startswith(ORG[:8]) for c in linked):
        return [], None
    candidates = {c["supplierCnpj"] for c in linked}
    if len(candidates) != 1:
        return [], None
    items = p[0].get("items")
    if not isinstance(items, list) or len(items) != 1:
        return [], None
    item = items[0]
    if item.get("pncpId") != PURCHASE or item.get("number") != 1:
        return [], None
    description = item.get("description")
    if not isinstance(description, str) or not 3 <= len(description.strip()) <= 240:
        return [], None
    results = item.get("results")
    if not isinstance(results, list) or len(results) != 1:
        return [], None
    result = results[0]
    if (result.get("status") != 1 or result.get("cancelledAt") or
            result.get("supplierType") != "PJ" or result.get("supplierCnpj") not in candidates):
        return [], None
    quantity = canonical_decimal(result.get("quantity"))
    unit_price = canonical_decimal(result.get("unitPrice"))
    total = canonical_decimal(result.get("total"))
    if quantity is None or unit_price is None or ("total" in result and total is None):
        return [], None
    context = {"number": int(number[1]), "year": year, "linkedInstruments": len(linked),
               "candidates": candidates, "itemNumber": item["number"],
               "description": description, "quantity": quantity, "unitPrice": unit_price,
               "total": total}
    return [(ALTERNATIVE_LABEL, ALTERNATIVE_URL)], context


def tokens_in_tail(tail):
    return Counter(Decimal(m.group().replace(".", "").replace(",", "."))
                   for m in NUMBER_TOKEN.finditer(tail)
                   if len(m.group()) <= 40)


def contains_distinct_tokens(tokens, expected):
    return all(tokens[value] >= count for value, count in Counter(expected).items())


def compare_alternative_text(raw, context):
    identity = compare_text(raw, context)
    result = {"identity": identity, "itemSupplierAttributionAuthorized": False}
    # Condicao de sondagem, nao verificacao juridica da identidade.
    if not identity["expectedArpNumberAndYearMentioned"] or not identity["linkedIdentifiersMentioned"]:
        return {**result, "rowComparisonStatus": "identity_markers_not_observed"}
    # Exigir linha individual: numero explicito inicial, coluna separada por
    # espacos e descricao literal normalizada. Ausencia nao e contradicao.
    phrase = r"\s+".join(re.escape(word) for word in normalize(context["description"]).split())
    description_pattern = re.compile(r"(?<!\w)" + phrase + r"(?!\w)")
    row_pattern = re.compile(r"^\s*0*" + str(context["itemNumber"]) +
                             r"\s{2,}" + phrase + r"(?:\s{2,}(?P<tail>.*))?\s*$")
    counts = {"linesWithLiteralDescription": 0, "rowLikeLines": 0,
              "rowLinesWithQuantityToken": 0, "rowLinesWithUnitPriceToken": 0,
              "rowLinesWithBothDistinctTokens": 0, "rowLinesWithTotalToken": 0,
              "rowLinesWithAllDistinctTokens": 0}
    total = context["total"]
    expected = [context["quantity"], context["unitPrice"]]
    for line in normalize(raw).splitlines():
        if description_pattern.search(line):
            counts["linesWithLiteralDescription"] += 1
        match = row_pattern.fullmatch(line)
        if not match:
            continue
        counts["rowLikeLines"] += 1
        tokens = tokens_in_tail(match["tail"] or "")
        counts["rowLinesWithQuantityToken"] += bool(tokens[expected[0]])
        counts["rowLinesWithUnitPriceToken"] += bool(tokens[expected[1]])
        counts["rowLinesWithBothDistinctTokens"] += contains_distinct_tokens(tokens, expected)
        if total is not None:
            counts["rowLinesWithTotalToken"] += bool(tokens[total])
            counts["rowLinesWithAllDistinctTokens"] += contains_distinct_tokens(tokens, expected + [total])
    return {**result, "rowComparisonStatus": "literal_markers_only",
            "canonicalTotalAvailable": total is not None, "rowComparison": counts}


def inspect_alternative(pdf, context, parser=run_poppler):
    text = None
    def capture(command, data):
        nonlocal text
        result = parser(command, data)
        if command[0] == "pdftotext":
            text = result
        return result
    result = inspect_pdf(pdf, capture)
    if result["status"] == "text_observed" and text is not None:
        result["comparison"] = compare_alternative_text(text, context)
    return result


def run_alternative(atas, contracts, details, procedures, dry_run=False, client=None, parser=run_poppler):
    plan, context = plan_alternative(atas, contracts, details, procedures)
    if dry_run:
        return {"planned": len(plan), "networkRequests": 0,
                "linkedInstruments": context["linkedInstruments"] if context else 0,
                "tenderItems": 1 if context else 0, "canonicalWriteAuthorized": False}
    report = run_probe(plan, client=client, inspector=lambda pdf: inspect_alternative(pdf, context, parser))
    report["caution"] = ("Marcadores literais e tokens numericos distintos na mesma linha; "
                         "nao provam coluna, unidade, valor, papel do fornecedor, assinatura ou registro na ata.")
    return report


def main():
    root = Path("data/procurement")
    def read(name):
        return json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    result = run_alternative(read("atas")["atas"], read("contracts")["contracts"],
                             read("ata-participants").get("details", []),
                             read("tender-items")["procedures"], "--dry-run" in sys.argv)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("Sondagem alternativa interrompida; nenhum dado persistido.")
