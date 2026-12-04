import io
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from probe_arp_documents import (ORG, BASE, PDF_CAP, plan_samples, inspect_pdf,
                                 inspect_document, run_probe)

URL = BASE + "/compras/2026/11/atas/1/arquivos/1"
LABEL = "supplier_missing"
SECRET = "00012345678"


def synthetic_pdf():
    stream = b"BT /F1 12 Tf 50 700 Td (Ata de Registro de Precos - Fornecedor - CNPJ - Item - Quantidade - Valor unitario - " + SECRET.encode() + b") Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    data = b"%PDF-1.4\n"
    offsets = [0]
    for n, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += f"{n} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode()
    data += b"".join(f"{n:010d} 00000 n \n".encode() for n in offsets[1:])
    data += f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return data


class Response(io.BytesIO):
    status = 200
    def __init__(self, content, headers=None, url=URL):
        super().__init__(content)
        self.headers = headers if headers is not None else {"Content-Type": "application/pdf"}
        self.url = url
    def geturl(self):
        return self.url


class Client:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []
    def open(self, request, timeout):
        self.calls.append(request.full_url)
        return next(self.responses)


class TestR49(unittest.TestCase):
    def test_plan_requires_exact_pending_ata_document_and_contract_reference(self):
        p = ORG + "-1-000011/2026"
        a = {"id": p + ":ata:1", "procurementId": p, "sequence": 1}
        c = {"ataControl": p + "-000001"}
        d = {"ataId": a["id"], "files": [{"seq": 1, "type": 11}]}
        self.assertEqual(plan_samples([a], [c], [d]), [(LABEL, URL)])
        for atas, contracts, details in [([a], [], [d]), ([a, a], [c], [d]),
                ([a], [c], [{**d, "compras": {}}]), ([a], [c], [{**d, "files": [{"seq": 1, "type": 99}]}])]:
            self.assertEqual(plan_samples(atas, contracts, details), [])

    def test_metadata_page_limit_and_no_text(self):
        pdf = synthetic_pdf()
        for info, status in [("Pages: 41\nEncrypted: no\n", "page_limit"),
                             ("Pages: 1\nEncrypted: yes\n", "metadata_unqualified"),
                             ("Pages: 1\nPages: 2\nEncrypted: no\n", "metadata_unqualified")]:
            self.assertEqual(inspect_pdf(pdf, lambda cmd, b: info)["status"], status)
        def parser(cmd, b):
            return "Pages: 1\nEncrypted: no\n" if cmd[0] == "pdfinfo" else "\f"
        self.assertEqual(inspect_pdf(pdf, parser)["status"], "no_text_observed")
        self.assertEqual(inspect_pdf(b"<html>")["status"], "invalid_pdf_or_size")

    def test_diagnostic_only_no_text_or_identifiers_in_output(self):
        def parser(cmd, b):
            return ("Pages: 1\nEncrypted: no\n" if cmd[0] == "pdfinfo"
                    else "Ata de registro de precos, fornecedor, CNPJ " + SECRET + " quantidade\f")
        r = inspect_pdf(synthetic_pdf(), parser)
        self.assertEqual(r["status"], "text_observed")
        self.assertEqual(r["pagesWithText"], 1)
        self.assertTrue(r["markers"]["arpTitle"])
        self.assertNotIn(SECRET, json.dumps(r))
        self.assertNotIn("fornecedor,", json.dumps(r))

    def test_download_rejects_external_url_size_content_type_and_truncation(self):
        with self.assertRaises(ValueError):
            inspect_document(LABEL, "https://example.com/", Client([]))
        for response, status in [
            (Response(b"x", {"Content-Type": "text/html"}), "unexpected_content_type"),
            (Response(b"x", {"Content-Type": "application/pdf", "Content-Length": str(PDF_CAP+1)}), "size_limit"),
            (Response(b"%PDF-", {"Content-Type": "application/pdf", "Content-Length": "99"}), "size_mismatch"),
            (Response(b"x", url="https://example.com/"), "unexpected_url"),
        ]:
            self.assertEqual(inspect_document(LABEL, URL, Client([response]))["status"], status)

    def test_two_samples_stop_on_access_restriction(self):
        response = Response(b"")
        response.status = 429
        client = Client([response])
        plan = [(LABEL, URL), ("temporal_duplicates", BASE + "/compras/2026/19/atas/1/arquivos/1")]
        r = run_probe(plan, client)
        self.assertEqual(r["attempted"], 1)
        self.assertEqual(r["results"][0]["status"], "http_429")
        self.assertFalse(r["canonicalWriteAuthorized"])
        self.assertEqual(len(client.calls), 1)

    @unittest.skipUnless(shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler not installed")
    def test_real_poppler_synthetic_document(self):
        r = inspect_pdf(synthetic_pdf())
        self.assertEqual(r["status"], "text_observed")
        self.assertEqual(r["pages"], 1)
        self.assertTrue(r["markers"]["arpTitle"])
        self.assertTrue(r["markers"]["quantity"])
        self.assertNotIn(SECRET, json.dumps(r))
