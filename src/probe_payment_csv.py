"""A01: mede a recuperabilidade de pagamentos por um ZIP diario CGU.

Somente leitura e contagens. Data de arquivo pode ser data de alteracao;
pares observados nao certificam integralidade, nao atualizam checkpoints.
Reutiliza transporte, limites, identidades e interpretacao monetaria da
sondagem RAP. Nenhum arquivo bruto, identificador ou valor vai para logs.
"""
import argparse
import json
import time
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from src.probe_cgu_downloads import (
    EXPANDED_CAP, archive_url, download_sample, inspect_headers,
)
from src.probe_rap_csv import (
    FIELDS, LIMIT, SAFE_CENTS, SUBITEM, cents_value, column, csv_rows,
    get, identity, identity_columns, in_scope, parent_index, day_value,
)

PAYMENT = "Pagamento"
IMPACTS = "Pagamento_EmpenhosImpactados"


def build_index(months):
    owners = defaultdict(list)
    for month in months:
        if month.get("unit") != "158459" or month.get("month", "") < "2024-01":
            continue
        for doc in month["documents"]:
            if in_scope(doc.get("id")):
                owners[doc["id"]].append((doc, month))
    by_day = defaultdict(dict)
    for key, records in owners.items():
        if len(records) != 1 or not in_scope(key, PAYMENT):
            continue
        doc, month = records[0]
        day = day_value(doc.get("date"))
        if doc.get("phase") != 3 or not day:
            continue
        by_day[day][key] = {
            "checked": doc.get("paymentLinksChecked") is True,
            "pairs": {},
            "valid": True,
        }
    # Uma passagem por relacao, nao uma passagem por documento.
    by_id = {key: item for group in by_day.values() for key, item in group.items()}
    for month in months:
        if month.get("unit") != "158459":
            continue
        for link in month.get("relations", []):
            item = by_id.get(link.get("from"))
            if item is None:
                continue
            ne, cents = link.get("to"), link.get("cents")
            if (not in_scope(ne, "Empenho") or type(cents) is not int
                    or abs(cents) > SAFE_CENTS or ne in item["pairs"]):
                item["valid"] = False
                continue
            item["pairs"][ne] = cents
    return by_day


def load_index(root="."):
    months = []
    for path in sorted((Path(root) / "data" / "months").glob("20[0-9][0-9]-[0-9][0-9].json")):
        with path.open(encoding="utf-8") as stream:
            months.append(json.load(stream))
    return build_index(months)


def plan_sample(index, explicit=None):
    counts = {day: sum(not d["checked"] for d in group.values())
              for day, group in index.items()}
    if explicit:
        archive_url(explicit)
        day = explicit
    else:
        eligible = [day for day, count in counts.items() if count]
        day = max(eligible, key=lambda d: (counts[d], d)) if eligible else None
    group = index.get(day, {})
    return {
        "date": day,
        "pending": sum(not d["checked"] for d in group.values()),
        "checked": sum(d["checked"] for d in group.values()),
        "eligiblePendingDays": sum(bool(n) for n in counts.values()),
        "eligiblePendingDocuments": sum(counts.values()),
    }


def inspect_payment_archive(stream, day, group):
    archive_url(day)
    out = {
        "status": "inspected", "pendingTargeted": sum(not d["checked"] for d in group.values()),
        "checkedTargeted": sum(d["checked"] for d in group.values()),
        "pendingObserved": 0, "pendingCandidates": 0, "checkedObserved": 0,
        "checkedExact": 0, "checkedDifferent": 0, "rejectedGroups": 0,
        "candidatePairs": 0, "rejectedRows": 0,
    }
    with zipfile.ZipFile(stream) as archive:
        prefix = day.replace("-", "") + "_Despesas_"
        members = {}
        for suffix in ("Empenho", PAYMENT, IMPACTS):
            matches = [m for m in archive.infolist()
                       if m.filename.rsplit("/", 1)[-1] == prefix + suffix + ".csv"]
            if len(matches) > 1:
                raise ValueError("ambiguous_member")
            if matches:
                members[suffix] = matches[0]
        if sum(m.file_size for m in members.values()) > EXPANDED_CAP:
            raise ValueError("expanded_limit")
        if IMPACTS not in members:
            return {**out, "status": "missing_impact_member"}
        payments, payment_status = parent_index(archive, members.get(PAYMENT), PAYMENT)
        notes, note_status = parent_index(archive, members.get("Empenho"), "Empenho")
        out["parentStatus"] = {"payment": payment_status, "commitment": note_status}
        seen, rejected = set(), set()
        pairs = defaultdict(list)
        scoped_rows = 0
        with csv_rows(archive, members[IMPACTS]) as (names, rows):
            fromcols, tocols = identity_columns(names, PAYMENT), identity_columns(names, "Empenho")
            paid = column(names, FIELDS["paidCents"])
            rap = column(names, FIELDS["rpPaidCents"])
            subitem = column(names, SUBITEM)
            if (paid is None or rap is None
                    or (fromcols[0] is None and (fromcols[1] is None or not payments))
                    or (tocols[0] is None and (tocols[1] is None or not notes))):
                return {**out, "status": "schema_unavailable"}
            for row in rows:
                src = identity(row, fromcols, payments, PAYMENT)
                direct = get(row, fromcols[0])
                mapped = payments.get(get(row, fromcols[1]))
                # Se uma das identidades aponta para um alvo, conflito nao pode
                # desaparecer silenciosamente do grupo.
                if not src:
                    for target in {direct, mapped} & group.keys():
                        seen.add(target)
                        rejected.add(target)
                        out["rejectedRows"] += 1
                    continue
                if src not in group:
                    continue
                seen.add(src)
                scoped_rows += 1
                if scoped_rows > LIMIT:
                    raise ValueError("target_row_limit")
                ne = identity(row, tocols, notes, "Empenho")
                regular, rest = cents_value(get(row, paid)), cents_value(get(row, rap))
                if (len(row) != len(names) or not ne or src[11:15] < ne[11:15]
                        or regular is None or rest is None or abs(regular + rest) > SAFE_CENTS):
                    rejected.add(src)
                    out["rejectedRows"] += 1
                    continue
                pairs[src, ne].append((get(row, subitem), regular + rest))
        observed = defaultdict(dict)
        for (src, ne), rows in pairs.items():
            subs = [sub for sub, _ in rows]
            total = sum(value for _, value in rows)
            if ((len(rows) > 1 and (not all(subs) or len(set(subs)) != len(subs)))
                    or abs(total) > SAFE_CENTS):
                rejected.add(src)
                continue
            observed[src][ne] = total
        for src in seen:
            item = group[src]
            out["checkedObserved" if item["checked"] else "pendingObserved"] += 1
            found = observed.get(src)
            if src in rejected or not found or not item["valid"]:
                out["rejectedGroups"] += 1
                continue
            if item["checked"]:
                out["checkedExact" if found == item["pairs"] else "checkedDifferent"] += 1
            else:
                # Pares ja presentes devem concordar; nao substituir evidencia
                # anterior. Ainda e candidato, nunca prova de grupo completo.
                if any(found.get(ne) != value for ne, value in item["pairs"].items()):
                    out["rejectedGroups"] += 1
                    continue
                out["pendingCandidates"] += 1
                out["candidatePairs"] += len(found)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--day")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    index = load_index()
    plan = plan_sample(index, args.day)
    print("A01 plano CSV pagamentos (contagens): " + json.dumps(plan, sort_keys=True))
    if args.dry_run or not plan["date"]:
        return
    day = plan["date"]
    start = time.monotonic()
    metadata = inspect_headers(day)
    result = download_sample(
        day, metadata,
        inspector=lambda stream, archive_day: inspect_payment_archive(
            stream, archive_day, index.get(archive_day, {})),
    )
    print("A01 CSV pagamentos (contagens): " + json.dumps({
        "metadata": metadata, "result": result,
        "elapsedSeconds": round(time.monotonic() - start, 3),
        "canonicalWrite": False,
        "coverageConfirmed": False,
    }, sort_keys=True))


if __name__ == "__main__":
    main()
