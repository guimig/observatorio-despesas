import json
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from probe_arp_documents import ORG, MULTI_LABEL, MULTI_URL, inspect_document, plan_samples
from probe_arp_document_multi import PURCHASE, ATA_ID, plan_multi, compare_multi, run_multi, inspect_multi
from test_probe_arp_documents import synthetic_pdf, Client, Response

VENDOR = "11222333000181"
OTHER = "11444777000161"
ATA = {"id": ATA_ID, "procurementId": PURCHASE, "sequence": 3, "number": "40", "signed": "2026-06-26"}
DETAIL = {"ataId": ATA_ID, "files": [{"seq": 1, "type": 11}]}
CONTRACT = {"source": "pncp", "procurementId": PURCHASE, "ataControl": PURCHASE + "-000003", "supplierCnpj": VENDOR}
RESULT = {"status": 1, "supplierType": "PJ", "supplierCnpj": VENDOR}
IDENTITY = "Ata de registro de preços 40/2026\nFornecedor CNPJ 11.222.333/0001-81\n"


def item(n, description, results=None):
    return {"pncpId": PURCHASE, "number": n, "description": description,
            "results": [RESULT] if results is None else results}


ITEMS = [item(1, "Material público"), item(2, "Material-público", [{**RESULT, "supplierCnpj": OTHER}]),
         item(3, "Equipamento específico"), item(4, "Insumo especial"),
         item(5, "Produto comum", [RESULT, {**RESULT, "status": 2}]),
         item(6, "Outra descrição", [{**RESULT, "cancelledAt": "2026-07-01"}]),
         item(7, "Material")]
PROCEDURE = {"pncpId": PURCHASE, "items": ITEMS}


def context():
    return plan_multi([ATA], [CONTRACT], [DETAIL], [PROCEDURE])[1]


class TestR56(unittest.TestCase):
    def test_plan_counts_and_global_uniqueness(self):
        plan, c = plan_multi([ATA], [CONTRACT, CONTRACT], [DETAIL], [PROCEDURE])
        self.assertEqual(plan, [(MULTI_LABEL, MULTI_URL)])
        self.assertEqual(c["linkedInstruments"], 2)
        self.assertEqual(c["tenderItems"], 7)
        self.assertEqual(c["matchingItems"], 5)
        self.assertEqual(c["descriptions"], ["Equipamento específico", "Insumo especial"])

    def test_plan_fails_closed_on_identity_scope_or_missing_results(self):
        for ats, cs, ds, ps in [
            ([ATA, ATA], [CONTRACT], [DETAIL], [PROCEDURE]),
            ([ATA], [{**CONTRACT, "ataControl": PURCHASE + "-000001"}], [DETAIL], [PROCEDURE]),
            ([ATA], [{**CONTRACT, "procurementId": "other"}], [DETAIL], [PROCEDURE]),
            ([ATA], [{**CONTRACT, "supplierCnpj": ORG}], [DETAIL], [PROCEDURE]),
            ([ATA], [CONTRACT, {**CONTRACT, "supplierCnpj": OTHER}], [DETAIL], [PROCEDURE]),
            ([ATA], [CONTRACT], [{**DETAIL, "compras": {}}], [PROCEDURE]),
            ([ATA], [CONTRACT], [{**DETAIL, "files": [{"seq": 1, "type": 99}]}], [PROCEDURE]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [ITEMS[0], ITEMS[0]]}]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [{**ITEMS[2], "results": None}]}]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": ITEMS[:2]}]),
        ]:
            self.assertEqual(plan_multi(ats, cs, ds, ps), ([], None))

    def test_aggregate_matches_no_item_attribution_and_no_leakage(self):
        raw = (IDENTITY + "Item Descrição Quantidade\nEquipamento\nespecífico\n\f"
               "Insumo especial\n\f")
        r = compare_multi(raw, context())
        self.assertEqual(r["comparisonStatus"], "diagnostic_only")
        self.assertEqual(r["counts"]["descriptionsWithFullSequence"], 2)
        self.assertEqual(r["counts"]["descriptionsWithFullSequenceAndTableMarkers"], 1)
        self.assertEqual(r["counts"]["descriptionsWithFullSequenceOnExactlyOnePage"], 2)
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertFalse(r["itemSupplierAttributionAuthorized"])
        for value in (VENDOR, "Equipamento", "Insumo"):
            self.assertNotIn(value, json.dumps(r))

    def test_absence_or_cross_page_never_matches(self):
        self.assertEqual(compare_multi("Equipamento específico", context())["comparisonStatus"],
                         "identity_markers_not_observed")
        r = compare_multi(IDENTITY + "Equipamento\fespecífico\n", context())
        self.assertEqual(r["counts"]["descriptionsWithFullSequence"], 0)
        self.assertEqual(r["counts"]["descriptionsWithAllContentWordsOnSamePage"], 0)

    def test_one_get_and_dry_run(self):
        def parser(command, data):
            return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else IDENTITY + "Insumo especial\n\f"
        client = Client([Response(synthetic_pdf(), url=MULTI_URL)])
        dry = run_multi([ATA], [CONTRACT], [DETAIL], [PROCEDURE], True, client, parser)
        self.assertEqual(dry["planned"], 1)
        self.assertEqual(dry["discriminatingDescriptions"], 2)
        self.assertEqual(client.calls, [])
        r = run_multi([ATA], [CONTRACT], [DETAIL], [PROCEDURE], False, client, parser)
        self.assertEqual(client.calls, [MULTI_URL])
        self.assertEqual(r["results"][0]["comparison"]["counts"]["descriptionsWithFullSequence"], 1)
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertEqual(plan_samples([ATA], [CONTRACT], [DETAIL]), [])
        with self.assertRaises(ValueError):
            inspect_document(MULTI_LABEL, MULTI_URL + "2", Client([]))
        def empty(command, data):
            return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else "\f"
        self.assertNotIn("comparison", inspect_multi(synthetic_pdf(), context(), empty))
