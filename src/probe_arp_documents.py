"""R49: sondagem documental focal PNCP. Nenhum PDF ou texto no acervo/log."""
import json
import os
import re
import resource
import subprocess
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from http.client import HTTPException
from pathlib import Path
from probe_cgu_downloads import opener

ORG = "10635424000186"
BASE = "https://pncp.gov.br/api/pncp/v1/orgaos/" + ORG
# Amostras fixas R43/R47, nao substituir por outra ata quando a base mudar.
SAMPLES = (("supplier_missing", 11), ("temporal_duplicates", 19))
# R54: somente transporte autorizado; nao ampliar o plano R49/R50.
ALTERNATIVE_LABEL = "single_item_alternative"
ALTERNATIVE_URL = BASE + "/compras/2025/232/atas/1/arquivos/1"
MULTI_LABEL = "multi_item_alternative"
MULTI_URL = BASE + "/compras/2026/70/atas/3/arquivos/1"
PDF_CAP = 8 * 1024 * 1024
TEXT_CAP = 2 * 1024 * 1024
PAGE_CAP = 40
MARKERS = {
    "arpTitle": r"\bata\s+de\s+registro\s+de\s+precos\b",
    "supplier": r"\bforneced(?:or|ores)\b",
    "cnpjLabel": r"\bcnpj\b",
    "item": r"\bitens?\b",
    "quantity": r"\bquantidade\b",
    "unitPrice": r"\bvalor\s+unitario\b",
    "totalPrice": r"\bvalor\s+total\b",
}


def plan_samples(atas, contracts, details):
    result = []
    for label, number in SAMPLES:
        purchase = f"{ORG}-1-{number:06d}/2026"
        identity = purchase + ":ata:1"
        matches = [a for a in atas if a.get("id") == identity]
        related = [d for d in details if d.get("ataId") == identity]
        if len(matches) != 1 or len(related) != 1:
            continue
        a, d = matches[0], related[0]
        if a.get("procurementId") != purchase or a.get("sequence") != 1:
            continue
        if not any(c.get("ataControl") == purchase + "-000001" for c in contracts):
            continue
        if "compras" in d:
            continue
        files = [f for f in d.get("files", []) if f.get("seq") == 1]
        if len(files) != 1 or files[0].get("type") != 11:
            continue
        result.append((label, f"{BASE}/compras/2026/{number}/atas/1/arquivos/1"))
    return result


def restrict_process():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024,) * 2)
    resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
    resource.setrlimit(resource.RLIMIT_FSIZE, (TEXT_CAP, TEXT_CAP))


def run_poppler(command, pdf):
    # stdout anonimo, fora do repositorio; nao grava PDF, nao imprime texto.
    with tempfile.TemporaryFile(dir="/tmp") as out:
        proc = subprocess.run(command, input=pdf, stdout=out, stderr=subprocess.DEVNULL,
                              timeout=15, check=False, preexec_fn=restrict_process,
                              env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": "/tmp"},
                              cwd="/tmp")
        if proc.returncode != 0:
            raise ValueError("parser_failed")
        out.seek(0)
        data = out.read(TEXT_CAP + 1)
        if len(data) >= TEXT_CAP:
            raise ValueError("output_limit")
        return data.decode("utf-8", errors="replace")


def inspect_pdf(pdf, parser=run_poppler):
    if not pdf.startswith(b"%PDF-") or len(pdf) > PDF_CAP:
        return {"status": "invalid_pdf_or_size"}
    try:
        info = parser(["pdfinfo", "-"], pdf)
        pages = re.findall(r"^Pages:\s+([0-9]{1,6})\s*$", info, re.M)
        encrypted = re.findall(r"^Encrypted:\s+(yes|no)\b", info, re.M)
        if len(pages) != 1 or encrypted != ["no"]:
            return {"status": "metadata_unqualified"}
        page_count = int(pages[0])
        if not 1 <= page_count <= PAGE_CAP:
            return {"status": "page_limit"}
        raw = parser(["pdftotext", "-layout", "-enc", "UTF-8", "-", "-"], pdf)
        sections = raw.split("\f")
        if sections and not sections[-1].strip():
            sections.pop()
        if len(sections) != page_count:
            return {"status": "text_page_mismatch", "pages": page_count}
        readable = sum(any(ch.isalnum() for ch in p) for p in sections)
        normalized = "".join(c for c in unicodedata.normalize("NFKD", raw.casefold())
                             if not unicodedata.combining(c))
        return {"status": "text_observed" if readable else "no_text_observed",
                "pages": page_count, "pagesWithText": readable,
                "markers": {k: bool(re.search(p, normalized)) for k, p in MARKERS.items()}}
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"status": "parser_unavailable_or_failed"}


def inspect_document(label, url, client, inspector=inspect_pdf):
    allowed = {k: f"{BASE}/compras/2026/{n}/atas/1/arquivos/1" for k, n in SAMPLES}
    allowed[ALTERNATIVE_LABEL] = ALTERNATIVE_URL
    allowed[MULTI_LABEL] = MULTI_URL
    if label not in allowed or url != allowed[label]:
        raise ValueError("sample_not_authorized")
    result = {"sample": label}
    try:
        request = urllib.request.Request(url, headers={"Accept": "application/pdf",
                                                      "Accept-Encoding": "identity"})
        with client.open(request, timeout=10) as response:
            if response.status != 200:
                return {**result, "status": "http_" + str(response.status)}
            if response.geturl() != url:
                return {**result, "status": "unexpected_url"}
            content_type = response.headers.get("Content-Type", "").split(";")[0].strip().lower()
            if content_type not in ("application/pdf", "application/octet-stream"):
                return {**result, "status": "unexpected_content_type"}
            if response.headers.get("Content-Encoding", "identity").lower() != "identity":
                return {**result, "status": "unexpected_encoding"}
            declared = response.headers.get("Content-Length")
            if declared is not None and (not declared.isdecimal() or len(declared) > 12):
                return {**result, "status": "invalid_content_length"}
            size = int(declared) if declared is not None else None
            if size is not None and not 0 < size <= PDF_CAP:
                return {**result, "status": "size_limit"}
            content = bytearray()
            deadline = time.monotonic() + 25
            while True:
                if time.monotonic() > deadline:
                    return {**result, "status": "download_timeout"}
                chunk = response.read(min(65536, PDF_CAP + 1 - len(content)))
                if not chunk:
                    break
                content.extend(chunk)
                if len(content) > PDF_CAP or (size is not None and len(content) > size):
                    return {**result, "status": "size_limit_or_mismatch"}
            if size is not None and size != len(content):
                return {**result, "status": "size_mismatch"}
            return {**result, **inspector(bytes(content))}
    except urllib.error.HTTPError as exc:
        exc.close()
        return {**result, "status": "http_" + str(exc.code)}
    except (OSError, ValueError, HTTPException):
        return {**result, "status": "transport_or_invalid_response"}


def run_probe(plan, client=None, inspector=inspect_pdf):
    client = client or opener()
    results = []
    for label, url in plan:
        result = inspect_document(label, url, client, inspector)
        results.append(result)
        if result["status"] in ("http_401", "http_403", "http_429"):
            break
    return {"planned": len(plan), "attempted": len(results), "results": results,
            "canonicalWriteAuthorized": False,
            "caution": "Indicadores de texto, nao validacao de assinatura, identidade ou valores."}


def main():
    root = Path("data/procurement")
    def read(name):
        return json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    plan = plan_samples(read("atas")["atas"], read("contracts")["contracts"],
                        read("ata-participants").get("details", []))
    print(json.dumps(run_probe(plan), ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("Sondagem documental interrompida; nenhum dado persistido.")
