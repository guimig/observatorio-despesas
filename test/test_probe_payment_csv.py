import io
import unittest
import zipfile

from src.probe_payment_csv import build_index, plan_sample, inspect_payment_archive

DAY = "2024-10-16"
PAY = "158459000012024OB000001"
CONTROL = "158459000012024DF000002"
NE = "158459000012024NE000001"
OTHER_NE = "158459000012024NE000002"


def group():
    return {
        PAY: {"checked": False, "pairs": {}, "valid": True},
        CONTROL: {"checked": True, "pairs": {NE: 1200}, "valid": True},
    }


def archive(rows, header="Codigo Pagamento;Codigo Empenho;Subitem;Valor Pago;Valor Resto Pago"):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("20241016_Despesas_Pagamento_EmpenhosImpactados.csv",
                   header + "\n" + "\n".join(rows) + "\n")
    buf.seek(0)
    return buf


class PaymentPilotTests(unittest.TestCase):
    def test_plan_prioritizes_pending_not_checked_and_excludes_duplicate_owners(self):
        months = [{
            "unit": "158459", "month": "2024-10", "relations": [],
            "documents": [
                {"id": PAY, "date": DAY, "phase": 3},
                {"id": CONTROL, "date": DAY, "phase": 3, "paymentLinksChecked": True},
            ],
        }]
        result = plan_sample(build_index(months))
        self.assertEqual(result["date"], DAY)
        self.assertEqual((result["pending"], result["checked"]), (1, 1))
        months[0]["documents"].append(months[0]["documents"][0])
        self.assertIsNone(plan_sample(build_index(months))["date"])

    def test_same_year_and_rap_values_and_exact_control(self):
        rows = [f"{PAY};{NE};1;1,50;2,50", f"{PAY};{NE};2;3,00;0,00",
                f"{CONTROL};{NE};1;10,00;2,00"]
        result = inspect_payment_archive(archive(rows), DAY, group())
        self.assertEqual(result["pendingCandidates"], 1)
        self.assertEqual(result["candidatePairs"], 1)
        self.assertEqual(result["checkedExact"], 1)
        self.assertNotIn(PAY, str(result))
        self.assertNotIn(NE, str(result))

    def test_duplicate_subitem_rejects_entire_group(self):
        rows = [f"{PAY};{NE};1;1,50;2,50", f"{PAY};{NE};1;3,00;0,00",
                f"{PAY};{OTHER_NE};1;4,00;0,00"]
        result = inspect_payment_archive(archive(rows), DAY, group())
        self.assertEqual(result["pendingCandidates"], 0)
        self.assertEqual(result["rejectedGroups"], 1)

    def test_missing_rows_and_schema_are_not_zero_or_complete(self):
        result = inspect_payment_archive(archive([f"{CONTROL};{NE};1;10,00;2,00"]), DAY, group())
        self.assertEqual(result["pendingObserved"], 0)
        self.assertEqual(result["pendingTargeted"], 1)
        self.assertEqual(inspect_payment_archive(archive([], "Codigo Pagamento"), DAY, group())["status"], "schema_unavailable")

    def test_bad_amount_rejects_entire_document(self):
        rows = [f"{PAY};{NE};1;10,00;0,00", f"{PAY};{OTHER_NE};2;;0,00"]
        result = inspect_payment_archive(archive(rows), DAY, group())
        self.assertEqual(result["pendingCandidates"], 0)
        self.assertEqual(result["rejectedRows"], 1)

    def test_preserves_preexisting_pair_and_detects_control_divergence(self):
        targets = group()
        targets[PAY]["pairs"][NE] = 1500
        rows = [f"{PAY};{NE};1;10,00;0,00", f"{CONTROL};{NE};1;11,00;0,00"]
        result = inspect_payment_archive(archive(rows), DAY, targets)
        self.assertEqual(result["pendingCandidates"], 0)
        self.assertEqual(result["checkedDifferent"], 1)

    def test_unrelated_payment_is_not_target(self):
        rows = [f"158459000012024OB000099;{NE};1;10,00;0,00"]
        result = inspect_payment_archive(archive(rows), DAY, group())
        self.assertEqual(result["pendingObserved"], 0)
        self.assertEqual(result["checkedObserved"], 0)


if __name__ == "__main__":
    unittest.main()
