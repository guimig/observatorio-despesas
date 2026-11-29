import io
import unittest
import zipfile
from src.probe_cgu_downloads import archive_url, inspect_archive, CAP, download_sample

class ProbeTests(unittest.TestCase):
    def test_archive_date(self):
        self.assertTrue(archive_url("2024-01-02").endswith("20240102_Despesas.zip"))
        with self.assertRaises(ValueError):
            archive_url("2023-12-31")

    def test_aggregate_only(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            for suffix, code, kind in [("Empenho","Empenho","NE"),("Liquidacao","Liquidação","NS"),("Pagamento","Pagamento","OB")]:
                header = f"Código Unidade Gestora;Código {code};Data Emissão;Observação"
                rows = [
                    f"158459;158459264222024{kind}000001;02/01/2024;PESSOA",
                    f"158459;158459264222024{kind}000002;01/01/2024;OUTRO",
                    f"158459;158459264222023{kind}000003;31/12/2023;IGNORAR",
                    f"158125;158125264222024{kind}000004;02/01/2024;OUTRO ORGAO",
                ]
                z.writestr(f"20240102_Despesas_{suffix}.csv", ("\n".join([header]+rows)+"\n").encode("latin-1"))
        data.seek(0)
        result = inspect_archive(data, "2024-01-02", {("158459264222024NE000001","2024-01-02",1)})
        self.assertEqual(result["Empenho"]["sameIssueDate"],1)
        self.assertEqual(result["Empenho"]["otherIssueDate"],1)
        self.assertEqual(result["Empenho"]["outsideCutoff"],1)
        self.assertEqual(result["Empenho"]["knownDocuments"],1)
        self.assertNotIn("PESSOA",str(result))
        self.assertNotIn("15845926422",str(result))

    def test_reject_size(self):
        self.assertEqual(download_sample("2024-01-02",{"status":200,"bytes":CAP+1})["status"],"not_downloaded_size_or_http")


from src.probe_rap_csv import canonical_index, choose_dates, inspect_rap_archive, cents_value

class RapCsvTests(unittest.TestCase):
    ne = "158459264222024NE000001"
    ob = "158459264222025OB000001"
    ns = "158459264222025NS000001"
    day = "2025-01-11"

    def fixture(self):
        event = {"date": self.day, "operation": "INSCRICAO EM RP",
                 "quantity": "1", "unitPrice": "100.00", "cents": 10000}
        c = {"rowCount": 1, "repeatedRows": 0, "liquidatedCents": 0,
             "paidCents": 0, "rpInscribedCents": 0, "rpCancelledCents": 0, "rpPaidCents": 10000}
        return canonical_index([
            {"unit": "158459", "month": "2024-12",
             "documents": [{"id": self.ne, "phase": 1, "itemsDetailVersion": 2}],
             "itemsByDocument": {self.ne: [{"seq": 1, "historyChecked": True, "movements": [event, event]}]}},
            {"unit": "158459", "month": "2025-01",
             "documents": [{"id": self.ob, "phase": 3, "date": self.day, "paymentLinksChecked": True}],
             "relations": [{"from": self.ob, "to": self.ne, "impactComponents": c}]}])

    def archive(self, entries):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            for suffix, body in entries.items():
                z.writestr("20250111_Despesas_" + suffix + ".csv", body.encode("latin-1"))
        data.seek(0)
        return data

    def test_match_history_multiplicity_and_impact_by_full_identity(self):
        row = f"{self.ne};1;11/01/2025;INSCRIÇÃO EM RP;1;100,00;100,00;PESSOA\n"
        a = self.archive({
            "ItemEmpenhoHistorico": "Código Empenho;Sequencial;Data Operação;Operação;Quantidade;Valor Unitário;Valor Total;Observação\n" + row + row,
            "Pagamento_EmpenhosImpactados": f"Código Pagamento;Código Empenho;Subitem;Valor Liquidado;Valor Pago;Valor Resto Inscrito;Valor Resto Cancelado;Valor Resto Pago\n{self.ob};{self.ne};01;0,00;0,00;0,00;0,00;100,00\n",
        })
        result = inspect_rap_archive(a, self.day, self.fixture())
        history = result["ItemEmpenhoHistorico"]
        self.assertEqual(history["sameMultisetItems"], 1)
        self.assertEqual(history["archiveRepeatedOccurrences"], 1)
        self.assertEqual(history["matchedOccurrences"], 2)
        impact = result["Pagamento_EmpenhosImpactados"]
        self.assertEqual(impact["fields"]["rpPaidCents"]["equal"], 1)
        self.assertEqual(impact["fields"]["rpCancelledCents"]["zero"], 1)
        self.assertEqual(result["Liquidacao_EmpenhosImpactados"]["status"], "missing_member")
        self.assertNotIn(self.ne, str(result))
        self.assertNotIn("PESSOA", str(result))

    def test_join_with_official_internal_ids_and_ambiguity(self):
        row = "1;2;01;100,00\n"
        a = self.archive({
            "Empenho": f"Id Empenho;Código Empenho\n2;{self.ne}\n",
            "Pagamento": f"Id Pagamento;Código Pagamento\n1;{self.ob}\n",
            "Pagamento_EmpenhosImpactados": "Id Pagamento;Id Empenho;Subitem;Valor Resto Pago\n" + row + row,
        })
        result = inspect_rap_archive(a, self.day, self.fixture())["Pagamento_EmpenhosImpactados"]
        self.assertEqual(result["knownPairs"], 1)
        self.assertEqual(result["ambiguousPairs"], 1)
        self.assertEqual(result["fields"]["rpPaidCents"]["unavailable"], 1)
        self.assertEqual(result["fields"]["rpPaidCents"]["compared"], 0)

    def test_partial_fields_and_explicit_zero(self):
        a = self.archive({
            "Pagamento_EmpenhosImpactados": f"Código Pagamento;Código Empenho;Valor Resto Pago;Valor Resto Cancelado\n{self.ob};{self.ne};0,00;\n",
        })
        result = inspect_rap_archive(a, self.day, self.fixture())["Pagamento_EmpenhosImpactados"]
        self.assertEqual(result["fields"]["rpPaidCents"]["different"], 1)
        self.assertEqual(result["fields"]["rpCancelledCents"]["unavailable"], 1)
        self.assertEqual(result["fields"]["rpInscribedCents"]["compared"], 0)
        self.assertEqual(cents_value("1.234,56"), 123456)
        self.assertIsNone(cents_value("1,001"))

    def test_schema_ambiguity_and_absence_not_zero(self):
        a = self.archive({"ItemEmpenhoHistorico": "Código Empenho;Sequencial;Sequencial Item;Operação\n"})
        result = inspect_rap_archive(a, self.day, self.fixture())
        self.assertEqual(result["ItemEmpenhoHistorico"]["status"], "schema_unavailable")
        self.assertEqual(result["ItemEmpenhoHistorico"]["targetItemsForArchiveDate"], 1)
        self.assertEqual(choose_dates(self.fixture()), [self.day])
        with self.assertRaises(ValueError):
            choose_dates(self.fixture(), "2023-12-31")


    def test_targeted_date_rotation_and_2025_search(self):
        ne25 = "158459264222025NE000010"
        ob26 = "158459264222026OB000010"
        event = {"date": self.day, "operation": "INSCRICAO EM RP",
                 "quantity": "1", "unitPrice": "100.00", "cents": 10000}
        idx = canonical_index([
            {"unit": "158459", "month": "2024-12",
             "documents": [{"id": self.ne, "phase": 1, "date": "2024-12-03", "itemsDetailVersion": 2}],
             "itemsByDocument": {self.ne: [{"seq": 1, "historyChecked": True, "movements": [event]}]}},
            {"unit": "158459", "month": "2025-12",
             "documents": [{"id": ne25, "phase": 1, "date": "2025-12-12"}],
             "commitmentObservations": [{"id": self.ne, "date": "2025-12-19"}]},
            {"unit": "158459", "month": "2026-11",
             "documents": [{"id": ob26, "phase": 3, "date": "2026-11-16", "paymentLinksChecked": True}],
             "relations": [{"from": ob26, "to": ne25, "cents": 10000}]}])
        self.assertEqual(choose_dates(idx, window=0), ["2024-12-03", "2026-11-16"])
        self.assertEqual(choose_dates(idx, window=1), ["2025-12-12", "2026-11-16"])
        self.assertEqual(choose_dates(idx, window=2)[0], "2025-12-19")
        self.assertEqual(choose_dates(idx, "2025-01-11", window=3), [self.day])
        self.assertEqual(len(choose_dates(idx, window=500)), 2)

    def test_history_presence_different_from_inscription_and_cancel_hint(self):
        idx = self.fixture()
        idx["historyTargets"][self.day].add((self.ne, 1))
        idx["origin2025Targets"][self.day].add("158459264222025NE000010")
        a = self.archive({
            "ItemEmpenhoHistorico": "Código Empenho;Sequencial;Data Operação;Operação;Quantidade;Valor Unitário;Valor Total\n"
                + f"{self.ne};1;11/01/2025;INCLUSAO;1;100,00;100,00\n"
                + "158459264222025NE000010;1;11/01/2025;CANCELAMENTO;1;100,00;100,00\n",
            "Pagamento_EmpenhosImpactados": "Código Pagamento;Código Empenho;Valor Resto Pago;Valor Anulado\n"
                + f"{self.ob};{self.ne};100,00;0,00\n",
        })
        result = inspect_rap_archive(a, self.day, idx)
        history = result["ItemEmpenhoHistorico"]
        self.assertEqual(history["targetItemsSeenInHistory"], 1)
        self.assertEqual(history["targetItemsWithInscription"], 0)
        self.assertEqual(history["search2025NotesSeen"], 1)
        self.assertEqual(history["search2025NotesWithInscription"], 0)
        self.assertEqual(history["operationHints"]["cancellation"], 1)
        self.assertEqual(result["Pagamento_EmpenhosImpactados"]["cancellationHeaderCandidates"], 1)
        self.assertFalse(result["Pagamento_EmpenhosImpactados"]["recognizedFields"]["rpCancelledCents"])
        self.assertNotIn(self.ne, str(result))


    def test_target_handoff_bounded_and_no_personal_fields(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        idx["pairs"][(self.ob, self.ne)] = None
        idx["histories"] = {}
        a = self.archive({
            "ItemEmpenhoHistorico": "Código Empenho;Sequencial;Data Operação;Operação;Quantidade;Valor Unitário;Valor Total;Observação\n"
                + f"{self.ne};1;11/01/2025;INSCRIÇÃO EM RP;1;100,00;100,00;PESSOA\n",
            "Pagamento_EmpenhosImpactados": "Código Pagamento;Código Empenho;Valor Resto Pago;Valor de Restos a Pagar Cancelados\n"
                + f"{self.ob};{self.ne};100,00;0,00\n",
        })
        targets = {"histories": [], "impacts": []}
        summary = inspect_rap_archive(a, self.day, idx, targets)
        plan = bounded_targets(targets)
        self.assertEqual(len(plan["histories"]), 1)
        self.assertEqual(len(plan["impacts"]), 1)
        self.assertEqual(plan["impacts"][0]["components"]["rpCancelledCents"], 0)
        self.assertNotIn("PESSOA", str(plan))
        self.assertNotIn(self.ne, str(summary))
        # Snapshots conflitantes não podem ser mesclados.
        targets["histories"].append({**plan["histories"][0], "events": []})
        self.assertEqual(bounded_targets(targets)["histories"], [])


    def test_missing_positive_payment_candidates_and_focus(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        missing_ob = "158459264222025OB000002"
        unknown_ne = "158459264222024NE000002"
        a = self.archive({
            "Pagamento_EmpenhosImpactados": "Código Pagamento;Código Empenho;Valor Pago;Valor Resto Inscrito;Valor Resto Cancelado;Valor Resto Pago\n"
                + f"{self.ob};{unknown_ne};0,00;0,00;0,00;100,00\n"
                + f"{missing_ob};{self.ne};0,00;0,00;0,00;200,00\n",
        })
        targets = {"histories": [], "impacts": []}
        report = inspect_rap_archive(a, self.day, idx, targets)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(report["missingPairSourcePresent"], 1)
        self.assertEqual(report["missingPairSourceAbsent"], 1)
        self.assertEqual(report["missingPaymentCandidates"], 2)
        self.assertEqual(len(bounded_targets(targets, idx)["impacts"]), 2)
        self.assertNotIn(missing_ob, str(report))
        idx["storedPairs"].add((self.ob, unknown_ne))
        targets = {"histories": [], "impacts": []}
        report = inspect_rap_archive(self.archive({
            "Pagamento_EmpenhosImpactados": "Código Pagamento;Código Empenho;Valor Pago;Valor Resto Inscrito;Valor Resto Cancelado;Valor Resto Pago\n"
                + f"{self.ob};{unknown_ne};0,00;0,00;0,00;100,00\n",
        }), self.day, idx, targets)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(report["unmatchedButStored"], 1)
        self.assertEqual(targets["impacts"], [])
        self.assertEqual(choose_dates(idx, window=0, focus="2025-02-11"),
                         [self.day, "2025-02-11"])
        self.assertEqual(choose_dates(idx, self.day, focus="2025-02-11"), [self.day])


    def test_companions_only_for_missing_positive_interannual_seed(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        idx["pairs"] = {}
        idx["storedPairs"] = set()
        current = "158459264222025NE000007"
        other = "158459264222025OB000008"
        header = "Código Pagamento;Código Empenho;Valor Pago;Valor Resto Inscrito;Valor Resto Cancelado;Valor Resto Pago\n"
        csv = header + f"{self.ob};{self.ne};0,00;0,00;0,00;100,00\n"
        csv += f"{self.ob};{current};20,00;0,00;0,00;0,00\n"
        csv += f"{other};{current};50,00;0,00;0,00;0,00\n"
        targets = {"histories": [], "impacts": []}
        result = inspect_rap_archive(self.archive({"Pagamento_EmpenhosImpactados": csv}), self.day, idx, targets)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(result["pairs"], 1)
        self.assertEqual(result["companionPairs"], 1)
        self.assertEqual({r["ne"] for r in bounded_targets(targets, idx)["impacts"]}, {self.ne, current})
        self.assertNotIn(self.ob, str(result))


    def test_directed_cancellation_dates_and_comparison(self):
        c = {"rowCount": 1, "repeatedRows": 0, "liquidatedCents": 0,
             "paidCents": 0, "rpInscribedCents": 0, "rpCancelledCents": 12345, "rpPaidCents": 0}
        notes = ["158459264222024NE" + str(i).zfill(6) for i in range(1, 6)]
        ids = ["158459264222025NS" + str(i).zfill(6) for i in range(1, 6)]
        idx = canonical_index([{"unit": "158459", "month": "2025-01",
             "documents": [{"id": id, "phase": 2, "date": self.day, "liquidationLinksChecked": True} for id in ids],
             "relations": [{"from": id, "to": ne, "impactComponents": c} for id, ne in zip(ids, notes)]}])
        self.assertEqual(len(idx["cancellationDays"][self.day]), 5)
        self.assertIn(self.day, choose_dates(idx, prioritize_cancellations=True))
        self.assertEqual(choose_dates(idx, "2025-02-11", prioritize_cancellations=True), ["2025-02-11"])
        header = "Código Liquidação;Código Empenho;Valor Liquidado;Valor Resto Cancelado\n"
        body = "".join(f"{ids[i]};{notes[i]};0,00;{v}\n" for i, v in enumerate(["123,45", "10,00", "0,00", ""]))
        result = inspect_rap_archive(self.archive({"Liquidacao_EmpenhosImpactados": header + body}), self.day, idx)
        self.assertEqual(result["Liquidacao_EmpenhosImpactados"]["targetedCancellations"],
                         {"planned": 5, "seen": 4, "equal": 1, "differentNonzero": 1,
                          "explicitZero": 1, "unavailable": 1, "notLocated": 1})
        self.assertNotIn(self.ne, str(result))
        self.assertNotIn("12345", str(result))

    def test_cancellation_missing_or_partial_archive_never_counts_absence(self):
        idx = self.fixture()
        key = (self.ob, self.ne)
        idx["cancellationDays"][self.day].add(key)
        idx["pairs"][key]["rpCancelledCents"] = 100
        missing = inspect_rap_archive(self.archive({}), self.day, idx)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(missing["targetedCancellations"]["planned"], 1)
        self.assertIsNone(missing["targetedCancellations"]["notLocated"])
        result = inspect_rap_archive(self.archive({"Pagamento_EmpenhosImpactados":
            "Código Pagamento;Código Empenho;Valor Resto Cancelado;Subitem\n"
            + f"{self.ob};{self.ne};1,00\n"}), self.day, idx)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(result["status"], "partial_invalid_rows")
        self.assertIsNone(result["targetedCancellations"]["notLocated"])
        self.assertEqual(result["targetedCancellations"]["equal"], 0)
        ambiguous = inspect_rap_archive(self.archive({"Pagamento_EmpenhosImpactados":
            "Código Pagamento;Código Empenho;Valor Resto Cancelado\n"
            + f"{self.ob};{self.ne};1,00\n" * 2}), self.day, idx)["Pagamento_EmpenhosImpactados"]
        self.assertEqual(ambiguous["targetedCancellations"]["unavailable"], 1)
        self.assertEqual(ambiguous["targetedCancellations"]["equal"], 0)


    def test_expanded_existing_payment_targets_prioritize_focus_and_preserve_groups(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        ids = ["158459264222025OB" + str(i).zfill(6) for i in range(20, 42)]
        focus = "2025-03-18"
        idx["sourceOwners"].update({id: 1 for id in ids[:20]})
        idx["sourceDates"].update({id: focus if id in ids[2:20] else self.day for id in ids})
        c = {"paidCents": 0, "liquidatedCents": None, "rpInscribedCents": 0,
             "rpCancelledCents": 0, "rpPaidCents": 100}
        rows = [{"id": id, "ne": self.ne, "phase": 3, "components": c} for id in ids]
        rows.append({"id": ids[2], "ne": "158459264222025NE000010", "phase": 3,
                     "components": {**c, "rpPaidCents": 0, "paidCents": 50}})
        targets = {"histories": [], "impacts": rows}
        normal = bounded_targets(targets, idx)
        expanded = bounded_targets(targets, idx, expand_existing_payments=True, focus_days={focus})
        self.assertEqual(len({r["id"] for r in normal["impacts"]}), 6)
        self.assertEqual({r["id"] for r in expanded["impacts"]}, set(ids[2:20]))
        self.assertEqual(len(expanded["impacts"]), 19)
        self.assertEqual(sum(r["id"] == ids[2] for r in expanded["impacts"]), 2)
        self.assertNotIn(ids[20], {r["id"] for r in expanded["impacts"]})

    def test_expanded_batch_never_adds_ordinary_or_ambiguous_sources_beyond_limit(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        c = {"paidCents": 0, "liquidatedCents": None, "rpInscribedCents": 0,
             "rpCancelledCents": 0, "rpPaidCents": 100}
        ids = ["158459264222025OB" + str(i).zfill(6) for i in range(50, 60)]
        idx["sourceOwners"].update({id: 2 for id in ids})
        targets = {"histories": [], "impacts": [
            {"id": id, "ne": self.ne, "phase": 3, "components": c} for id in ids]}
        expanded = bounded_targets(targets, idx, expand_existing_payments=True)
        self.assertEqual(len(expanded["impacts"]), 6)
        idx["sourceOwners"].update({id: 1 for id in ids})
        for id in ids:
            for n in range(2, 8):
                targets["impacts"].append({"id": id, "ne": "158459264222024NE" + str(n).zfill(6),
                                           "phase": 3, "components": c})
        expanded = bounded_targets(targets, idx, expand_existing_payments=True)
        self.assertLessEqual(len(expanded["impacts"]), 48)
        from collections import Counter
        counts = Counter(r["id"] for r in expanded["impacts"])
        self.assertTrue(counts and all(n == 7 for n in counts.values()))


    def test_impact_date_rotation_balances_discovery_and_cancellation_controls(self):
        idx = self.fixture()
        idx["historyTargets"] = {"2024-12-04": {(self.ne, 1)}}
        idx["origin2025Targets"] = {"2025-12-18": {"158459264222025NE000010"}}
        idx["pendingImpactDays"] = {"2026-01-10": {1, 2}, "2026-02-10": {3},
                                    "2026-03-10": {4}, "2026-04-10": {5}}
        idx["cancellationDays"] = {"2025-03-18": {(self.ns, self.ne)},
                                   "2025-04-18": {(self.ns, self.ne)}}
        idx["paymentGapDays"] = {"2025-05-10": {self.ob}, "2025-06-10": {self.ob}}
        kwargs = {"prioritize_cancellations": True, "rotate_impact_dates": True}
        actual = [choose_dates(idx, window=n, **kwargs) for n in range(8)]
        self.assertEqual([days[1] for days in actual],
                         ["2025-03-18", "2026-01-10", "2025-05-10", "2026-02-10",
                          "2025-04-18", "2026-03-10", "2025-06-10", "2026-04-10"])
        self.assertEqual([days[0] for days in actual],
                         ["2024-12-04", "2025-12-18"] * 4)
        self.assertEqual(choose_dates(idx, window=1, focus="2025-07-10", **kwargs),
                         ["2025-12-18", "2025-07-10"])
        self.assertEqual(choose_dates(idx, explicit="2025-08-10", **kwargs),
                         ["2025-08-10"])

    def test_payment_gap_date_index_excludes_ambiguous_or_checked_linked_documents(self):
        ids = ["158459264222025OB" + str(i).zfill(6) for i in range(1, 6)]
        docs = [{"id": id, "phase": 3, "date": self.day,
                 "paymentLinksChecked": i != 1} for i, id in enumerate(ids)]
        docs.append(dict(docs[4]))
        docs[3]["phase"] = 2
        m = {"unit": "158459", "month": "2025-01", "documents": docs,
             "relations": [{"from": ids[0], "to": self.ne}, {"from": ids[1], "to": self.ne}]}
        idx = canonical_index([m])
        self.assertEqual(idx["paymentGapDays"][self.day], {ids[1], ids[2]})
        kwargs = {"prioritize_cancellations": True, "rotate_impact_dates": True}
        self.assertEqual(choose_dates(idx, window=0, **kwargs), [self.day])
        self.assertEqual(choose_dates(idx, window=2, **kwargs), [self.day])
        idx["historyTargets"][self.day].add((self.ne, 1))
        idx["paymentGapDays"]["2025-01-12"].add(ids[2])
        self.assertEqual(choose_dates(idx, window=2, **kwargs), [self.day, "2025-01-12"])


    def test_adaptive_history_batch_only_without_impacts_and_prioritizes_recoverable_notes(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        ids = ["158459264222024NE" + str(i).zfill(6) for i in range(10, 24)]
        first2025 = "158459264222025NE000010"
        unknown = "158459264222025NE000011"
        checked = self.ne
        idx["historyRecoverableNotes"].update(ids + [first2025])
        rows = [{"id": id, "seq": 1, "events": []} for id in ids + [first2025, unknown, checked]]
        targets = {"histories": rows, "impacts": []}
        normal = bounded_targets(targets, idx)
        self.assertEqual(len(normal["histories"]), 4)
        expanded = bounded_targets(targets, idx, expand_histories=True, window=1)
        self.assertEqual(len(expanded["histories"]), 12)
        self.assertEqual(expanded["histories"][0]["id"], first2025)
        self.assertNotIn(unknown, {h["id"] for h in expanded["histories"]})
        self.assertNotIn(checked, {h["id"] for h in expanded["histories"]})
        c = {"paidCents": 0, "liquidatedCents": None, "rpInscribedCents": 0,
             "rpCancelledCents": 0, "rpPaidCents": 100}
        targets["impacts"] = [{"id": self.ob, "ne": self.ne, "phase": 3, "components": c}]
        mixed = bounded_targets(targets, idx, expand_histories=True)
        self.assertEqual(len(mixed["histories"]), 4)
        self.assertEqual(len(mixed["impacts"]), 1)

    def test_history_expansion_does_not_fill_extra_slots_with_unrecoverable_targets(self):
        from src.probe_rap_csv import bounded_targets
        idx = self.fixture()
        ids = ["158459264222024NE" + str(i).zfill(6) for i in range(30, 40)]
        idx["historyRecoverableNotes"].update(ids[:2])
        rows = [{"id": id, "seq": 1, "events": []} for id in ids]
        selected = bounded_targets({"histories": rows, "impacts": []}, idx, expand_histories=True)
        self.assertEqual(len(selected["histories"]), 4)
        self.assertEqual({h["id"] for h in selected["histories"][:2]}, set(ids[:2]))


    def test_discovery_first_defers_only_known_component_gaps(self):
        from src.probe_rap_csv import discovery_targets, bounded_targets
        idx = self.fixture()
        incomplete = "158459264222025NS000010"
        partial = "158459264222025NS000011"
        divergent = "158459264222025NS000012"
        new = "158459264222025OB000010"
        new_ne = "158459264222024NE000010"
        companion = "158459264222025NE000020"
        c = {"paidCents": 0, "liquidatedCents": 0, "rpInscribedCents": 0,
             "rpCancelledCents": 0, "rpPaidCents": 100}
        idx["storedPairs"].update((id, self.ne) for id in (incomplete, partial, divergent))
        idx["pairs"][(incomplete, self.ne)] = None
        idx["pairs"][(partial, self.ne)] = {**c, "rpPaidCents": None}
        idx["pairs"][(divergent, self.ne)] = {**c, "rpCancelledCents": 200}
        rows = [{"id": id, "ne": self.ne, "phase": 2, "components": c}
                for id in (incomplete, partial, divergent)]
        rows.extend([{"id": new, "ne": ne, "phase": 3, "components": c}
                     for ne in (new_ne, companion)])
        histories = [{"id": self.ne, "seq": 2, "events": []}]
        targets = {"histories": histories, "impacts": rows}
        result = discovery_targets(targets, idx)
        self.assertEqual(result["histories"], histories)
        self.assertEqual({r["id"] for r in result["impacts"]}, {new, divergent})
        self.assertEqual(sum(r["id"] == new for r in result["impacts"]), 2)
        self.assertEqual(len(targets["impacts"]), 5)
        self.assertEqual(len(bounded_targets(targets, idx)["impacts"]), 5)
        self.assertEqual(len(bounded_targets(result, idx)["impacts"]), 3)

    def test_discovery_first_keeps_known_rows_of_document_with_new_pair(self):
        from src.probe_rap_csv import discovery_targets
        idx = self.fixture()
        c = {"paidCents": 0, "liquidatedCents": 0, "rpInscribedCents": 0,
             "rpCancelledCents": 0, "rpPaidCents": 100}
        idx["pairs"][(self.ob, self.ne)] = None
        rows = [{"id": self.ob, "ne": self.ne, "phase": 3, "components": c},
                {"id": self.ob, "ne": "158459264222024NE000002",
                 "phase": 3, "components": c}]
        self.assertEqual(discovery_targets({"histories": [], "impacts": rows}, idx)["impacts"], rows)
        self.assertEqual(discovery_targets({"histories": [], "impacts": rows[:1]}, idx)["impacts"], [])
