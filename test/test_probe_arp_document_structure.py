import json
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from probe_arp_document_structure import compare_structure, inspect_structure, run_structure
from probe_arp_documents import ALTERNATIVE_URL
from test_probe_arp_document_alternative import (context, IDENTITY, ATA, CONTRACT, DETAIL, PROCEDURE, VENDOR)
from test_probe_arp_documents import synthetic_pdf, Client, Response


class TestR55(unittest.TestCase):
    def test_normalized_single_line_and_header_counts(self):
        r = compare_structure(IDENTITY + "\nItem Descrição Qtd Preço unit. Valor total\nMATERIAL-PÚBLICO\n\f", context())
        c = r["pageCounts"]
        self.assertEqual(c["pagesWithNormalizedSingleLine"], 1)
        self.assertEqual(c["pagesWithFullSequenceAndTableMarkers"], 1)
        self.assertEqual(c["pagesWithItemDescriptionQuantityAndPriceMarkers"], 1)
        self.assertEqual(r["headerMarkerPages"]["unitPrice"], 1)
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertFalse(r["itemSupplierAttributionAuthorized"])
        self.assertNotIn(VENDOR, json.dumps(r))
        self.assertNotIn("MATERIAL", json.dumps(r))

    def test_adjacent_lines_and_no_joining_blank_or_page_boundaries(self):
        wrapped = compare_structure(IDENTITY + "Material\nPúblico\n\f", context())["pageCounts"]
        self.assertEqual(wrapped["pagesWithWrappedSequenceOnly"], 1)
        self.assertEqual(wrapped["pagesWithNormalizedSingleLine"], 0)
        for raw in ("Material\n\nPúblico\n", "Material\fPúblico\n", "Material\nalheio\nPúblico\n"):
            c = compare_structure(IDENTITY + raw, context())["pageCounts"]
            self.assertEqual(c["pagesWithFullSequence"], 0)
        self.assertEqual(compare_structure(IDENTITY + "Material\fPúblico\n", context())["pageCounts"]
                         ["pagesWithAllContentWords"], 0)

    def test_three_lines_and_partial_words_are_not_equivalent(self):
        c = {**context(), "description": "Material público específico"}
        r = compare_structure(IDENTITY + "Material\nPúblico\nEspecífico\n", c)["pageCounts"]
        self.assertEqual(r["pagesWithWrappedSequenceOnly"], 1)
        r = compare_structure(IDENTITY + "Materializa público de outros tipos\n", c)["pageCounts"]
        self.assertEqual(r["maxDistinctContentWordsOnOnePage"], 1)
        self.assertEqual(r["pagesWithFullSequence"], 0)

    def test_no_identity_or_discriminating_terms(self):
        r = compare_structure("Material público", context())
        self.assertEqual(r["structureStatus"], "identity_markers_not_observed")
        self.assertNotIn("pageCounts", r)
        r = compare_structure(IDENTITY + "Material de uso", {**context(), "description": "Material"})
        self.assertEqual(r["structureStatus"], "insufficient_lexical_discrimination")
        self.assertNotIn("pageCounts", r)

    def test_one_get_dry_run_and_no_text(self):
        def parser(command, data):
            return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else IDENTITY + "Material\nPúblico\n\f"
        client = Client([Response(synthetic_pdf(), url=ALTERNATIVE_URL)])
        dry = run_structure([ATA], [CONTRACT], [DETAIL], [PROCEDURE], True, client, parser)
        self.assertEqual(dry["planned"], 1)
        self.assertEqual(client.calls, [])
        r = run_structure([ATA], [CONTRACT], [DETAIL], [PROCEDURE], False, client, parser)
        self.assertEqual(client.calls, [ALTERNATIVE_URL])
        self.assertEqual(r["results"][0]["structure"]["pageCounts"]["pagesWithWrappedSequenceOnly"], 1)
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertNotIn(VENDOR, json.dumps(r))
        def empty(command, data):
            return "Pages: 1\nEncrypted: no\n" if command[0] == "pdfinfo" else "\f"
        self.assertNotIn("structure", inspect_structure(synthetic_pdf(), context(), empty))
