import json
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from probe_arp_documents import ORG, BASE
from probe_arp_document_identity import (PURCHASE, LABEL, valid_cnpj, plan_comparison,
                                         compare_text, run_comparison, inspect_comparison)
from test_probe_arp_documents import synthetic_pdf, Client, Response

VENDOR = "11222333000181"
OTHER = "11444777000161"
URL = BASE + "/compras/2026/11/atas/1/arquivos/1"
ATA = {"id": PURCHASE + ":ata:1", "procurementId": PURCHASE, "sequence": 1,
       "number": "00040", "signed": "2026-01-28"}
CONTRACT = {"source": "pncp", "ataControl": PURCHASE + "-000001", "supplierCnpj": VENDOR}
DETAIL = {"ataId": ATA["id"], "files": [{"seq": 1, "type": 11}]}
CONTEXT = {"number": 40, "year": "2026", "linkedInstruments": 2, "candidates": {VENDOR}}


class TestR50(unittest.TestCase):
    def test_cnpj_checksum_and_numeric_only(self):
        self.assertTrue(valid_cnpj(VENDOR))
        self.assertTrue(valid_cnpj(OTHER))
        self.assertTrue(valid_cnpj(ORG))
        for invalid in (None, "11111111111111", "11222333000182", "11.222.333/0001-81", "00012345678"):
            self.assertFalse(valid_cnpj(invalid))

    def test_plan_fixed_sample_and_deduplicated_explicit_identifiers(self):
        plan, context = plan_comparison([ATA], [CONTRACT, CONTRACT], [DETAIL])
        self.assertEqual(plan, [(LABEL, URL)])
        self.assertEqual(context, CONTEXT)
        for cs, ds in [([], [DETAIL]), ([{**CONTRACT, "source": "compras"}], [DETAIL]),
                       ([{**CONTRACT, "supplierCnpj": ORG}], [DETAIL]),
                       ([CONTRACT], [{**DETAIL, "compras": {}}])]:
            self.assertEqual(plan_comparison([ATA], cs, ds), ([], None))
        self.assertEqual(plan_comparison([{**ATA, "number": ""}], [CONTRACT], [DETAIL]), ([], None))

    def test_counts_match_mentions_without_attribution_or_leakage(self):
        raw = ("ATA DE REGISTRO DE PREÇOS Nº 00040/2026\nFornecedor CNPJ 11.222.333/0001-81\n"
               "CNPJ 10.635.424/0001-86\n" + VENDOR + "\f"
               "CNPJ/MF: 11.444.777/0001-61\nCPF 00012345678\nAta de registro de preços 41/2026\f")
        r = compare_text(raw, CONTEXT)
        self.assertEqual(r["distinctValidNumericCnpjInText"], 3)
        self.assertEqual(r["institutionIdentifiers"], 1)
        self.assertEqual(r["linkedIdentifiersMentioned"], 1)
        self.assertEqual(r["linkedIdentifiersWithCnpjLabel"], 1)
        self.assertEqual(r["otherCorporateIdentifiers"], 1)
        self.assertEqual(r["pagesWithLinkedIdentifier"], 1)
        self.assertEqual(r["pagesWithLinkedIdentifierAndSupplierWord"], 1)
        self.assertTrue(r["expectedArpNumberAndYearMentioned"])
        self.assertFalse(r["expectedArpNumberWithoutYearMentioned"])
        self.assertEqual(r["otherArpNumberMentions"], 1)
        self.assertFalse(r["itemSupplierAttributionAuthorized"])
        for value in (VENDOR, OTHER, ORG, "00012345678", "11.222.333/0001-81"):
            self.assertNotIn(value, json.dumps(r))

    def test_number_and_cnpj_context_not_inferred_from_unlabelled_or_conflicting_text(self):
        r = compare_text("40/2026 " + VENDOR + "\fFornecedor\nAta de registro de preços 40/2025\f", CONTEXT)
        self.assertEqual(r["linkedIdentifiersMentioned"], 1)
        self.assertEqual(r["linkedIdentifiersWithCnpjLabel"], 0)
        self.assertEqual(r["pagesWithLinkedIdentifierAndSupplierWord"], 0)
        self.assertFalse(r["expectedArpNumberAndYearMentioned"])
        self.assertFalse(r["expectedArpNumberWithoutYearMentioned"])
        self.assertEqual(r["otherArpNumberMentions"], 1)
        r = compare_text("Ata de registro de preços 40\nCNPJ " + VENDOR, CONTEXT)
        self.assertTrue(r["expectedArpNumberWithoutYearMentioned"])

    def test_no_text_or_page_mismatch_never_compared(self):
        for text in ("\f", "one\ftwo\f"):
            def parser(command, data):
                return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else text
            self.assertNotIn("comparison", inspect_comparison(synthetic_pdf(), CONTEXT, parser))

    def test_one_get_and_dry_run_never_calls_client(self):
        def parser(command, data):
            return ("Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo"
                    else "Ata de registro de preços 40/2026\nCNPJ " + VENDOR + "\f")
        client = Client([Response(synthetic_pdf())])
        dry = run_comparison([ATA], [CONTRACT], [DETAIL], True, client, parser)
        self.assertEqual(dry["planned"], 1)
        self.assertEqual(dry["networkRequests"], 0)
        self.assertEqual(client.calls, [])
        r = run_comparison([ATA], [CONTRACT], [DETAIL], False, client, parser)
        self.assertEqual(client.calls, [URL])
        self.assertEqual(r["attempted"], 1)
        self.assertEqual(r["results"][0]["comparison"]["linkedIdentifiersMentioned"], 1)
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertNotIn(VENDOR, json.dumps(r))
