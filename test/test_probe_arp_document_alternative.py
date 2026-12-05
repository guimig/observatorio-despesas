import json
import sys
import unittest
from decimal import Decimal
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from probe_arp_documents import ORG, ALTERNATIVE_LABEL, ALTERNATIVE_URL, inspect_document, plan_samples
from probe_arp_document_alternative import (PURCHASE, ATA_ID, plan_alternative, compare_alternative_text,
    run_alternative, inspect_alternative, tokens_in_tail, contains_distinct_tokens)
from test_probe_arp_documents import synthetic_pdf, Client, Response

VENDOR = "11222333000181"
ATA = {"id": ATA_ID, "procurementId": PURCHASE, "sequence": 1, "number": "00040", "signed": "2025-04-01"}
CONTRACT = {"source": "pncp", "procurementId": PURCHASE, "ataControl": PURCHASE + "-000001", "supplierCnpj": VENDOR}
DETAIL = {"ataId": ATA_ID, "files": [{"seq": 1, "type": 11}]}
RESULT = {"status": 1, "supplierType": "PJ", "supplierCnpj": VENDOR, "quantity": "2", "unitPrice": "1234.56", "total": "2469.12"}
ITEM = {"pncpId": PURCHASE, "number": 1, "description": "Material público", "results": [RESULT]}
PROCEDURE = {"pncpId": PURCHASE, "items": [ITEM]}
IDENTITY = "Ata de registro de preços 40/2025\nFornecedor CNPJ 11.222.333/0001-81\n"
LINE = "  01   MATERIAL PÚBLICO    2    R$ 1.234,56    R$ 2.469,12\n"


def context():
    return plan_alternative([ATA], [CONTRACT], [DETAIL], [PROCEDURE])[1]


class TestR54(unittest.TestCase):
    def test_plan_requires_fixed_ata_and_single_confirmed_matching_result(self):
        plan, c = plan_alternative([ATA], [CONTRACT, CONTRACT], [DETAIL], [PROCEDURE])
        self.assertEqual(plan, [(ALTERNATIVE_LABEL, ALTERNATIVE_URL)])
        self.assertEqual(c["linkedInstruments"], 2)
        for ats, cs, ds, ps in [
            ([ATA, ATA], [CONTRACT], [DETAIL], [PROCEDURE]),
            ([ATA], [{**CONTRACT, "procurementId": "other"}], [DETAIL], [PROCEDURE]),
            ([ATA], [{**CONTRACT, "supplierCnpj": ORG}], [DETAIL], [PROCEDURE]),
            ([ATA], [CONTRACT], [{**DETAIL, "compras": {}}], [PROCEDURE]),
            ([ATA], [CONTRACT], [{**DETAIL, "files": [{"seq": 2, "type": 11}]}], [PROCEDURE]),
            ([ATA], [CONTRACT], [DETAIL], []),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [ITEM, ITEM]}]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [{**ITEM, "results": []}]}]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [{**ITEM, "results": [{**RESULT, "status": 2}]}]}]),
            ([ATA], [CONTRACT], [DETAIL], [{**PROCEDURE, "items": [{**ITEM, "results": [{**RESULT, "supplierCnpj": "11444777000161"}]}]}]),
        ]:
            self.assertEqual(plan_alternative(ats, cs, ds, ps), ([], None))

    def test_literal_row_and_distinct_tokens_do_not_authorize_attribution(self):
        r = compare_alternative_text(IDENTITY + LINE + "\f", context())
        self.assertEqual(r["rowComparisonStatus"], "literal_markers_only")
        self.assertEqual(r["rowComparison"]["rowLikeLines"], 1)
        self.assertEqual(r["rowComparison"]["rowLinesWithAllDistinctTokens"], 1)
        self.assertFalse(r["itemSupplierAttributionAuthorized"])
        for value in (VENDOR, "Material", "1.234,56", "2469.12"):
            self.assertNotIn(value, json.dumps(r))

    def test_skip_if_identity_markers_missing_and_do_not_join_lines(self):
        self.assertEqual(compare_alternative_text(LINE, context())["rowComparisonStatus"], "identity_markers_not_observed")
        r = compare_alternative_text(IDENTITY + " 01   Material\nPúblico   2  1.234,56\n" +
                                     " 02   Material público   2  1.234,56\n", context())
        self.assertEqual(r["rowComparison"]["rowLikeLines"], 0)
        self.assertEqual(r["rowComparison"]["linesWithLiteralDescription"], 1)

    def test_repeated_expected_number_requires_distinct_tokens(self):
        c = {**context(), "quantity": Decimal("2"), "unitPrice": Decimal("2"), "total": Decimal("2")}
        r = compare_alternative_text(IDENTITY + "01   Material público   2\n", c)["rowComparison"]
        self.assertEqual(r["rowLinesWithBothDistinctTokens"], 0)
        self.assertEqual(r["rowLinesWithAllDistinctTokens"], 0)
        self.assertTrue(contains_distinct_tokens(tokens_in_tail("2   2,00"), [Decimal("2"), Decimal("2")]))
        self.assertNotIn(Decimal("2"), tokens_in_tail("-2  x2"))

    def test_one_get_dry_run_and_transport_allowlist(self):
        def parser(command, data):
            return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else IDENTITY + LINE + "\f"
        client = Client([Response(synthetic_pdf(), url=ALTERNATIVE_URL)])
        dry = run_alternative([ATA], [CONTRACT], [DETAIL], [PROCEDURE], True, client, parser)
        self.assertEqual(dry["planned"], 1)
        self.assertEqual(client.calls, [])
        real = run_alternative([ATA], [CONTRACT], [DETAIL], [PROCEDURE], False, client, parser)
        self.assertEqual(client.calls, [ALTERNATIVE_URL])
        self.assertEqual(real["attempted"], 1)
        self.assertFalse(real["canonicalWriteAuthorized"])
        self.assertEqual(plan_samples([ATA], [CONTRACT], [DETAIL]), [])
        with self.assertRaises(ValueError):
            inspect_document(ALTERNATIVE_LABEL, ALTERNATIVE_URL + "2", Client([]))

    def test_no_text_and_bad_page_count_never_compared(self):
        for raw in ("\f", "one\ftwo\f"):
            def parser(command, data):
                return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else raw
            r = inspect_alternative(synthetic_pdf(), context(), parser)
            self.assertNotIn("comparison", r)
