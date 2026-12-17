import os
import unittest
from pathlib import Path
from contextlib import contextmanager
from unittest.mock import patch

os.environ.setdefault("GFC2_SECRET_KEY", "test-secret-key-that-is-long-enough-123456")
os.environ.setdefault("GFC2_APP_ORIGIN", "https://gfc2-test.example")

import app as crm_app
from app import create_app, digits, valid_phone


class FakeCursor:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, *args, **kwargs):
        pass

    def fetchone(self):
        return {
            "id": "cb424ef9-225d-427f-9641-2ec67e0db939",
            "username": "tester",
            "email": "tester@example.test",
        }


class FakeConnection:
    def cursor(self, *args, **kwargs):
        return FakeCursor()


@contextmanager
def fake_auth_db():
    yield FakeConnection()


class FakeGfcCursor:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, query, params=None):
        self.query = query
        self.params = params

    def fetchall(self):
        return [{
            "id": "contract-1",
            "user_id": "cb424ef9-225d-427f-9641-2ec67e0db939",
            "contract_type": "진성계약",
            "status": "정상유지",
            "termination_month": 0,
            "product_group": "건강/상해보험",
            "client": "테스트 고객",
            "company": "삼성생명",
            "title": "테스트 상품",
            "start_date": None,
            "premium": 100000,
            "payment_years": 20,
            "tp": 0,
            "surrender_value_16": 0,
            "promotions": [],
            "memo": "",
            "is_deleted": False,
            "created_at": None,
            "deleted_at": None,
        }]


class FakeGfcConnection:
    def cursor(self, *args, **kwargs):
        return FakeGfcCursor()


@contextmanager
def fake_gfc_data_db():
    yield FakeGfcConnection()


class FakeContractCursor(FakeGfcCursor):
    def fetchall(self):
        return [{
            "id": "9f85cdb2-6c0e-4c83-8d6d-4e0a5ef01f19",
            "source_contract_id": "contract-1",
            "contract_type": "진성계약",
            "status": "정상유지",
            "termination_month": "0",
            "product_group": "건강/상해보험",
            "client": "테스트 고객",
            "company": "삼성생명",
            "title": "테스트 상품",
            "start_date": None,
            "premium": 100000.0,
            "payment_years": 20,
            "tp": 0.0,
            "surrender_value_16": 0.0,
            "promotions": [],
            "memo": "",
            "created_at": None,
            "updated_at": None,
            "archived_at": None,
        }]


class FakeContractConnection:
    def cursor(self, *args, **kwargs):
        return FakeContractCursor()


@contextmanager
def fake_contract_db():
    yield FakeContractConnection()


class CustomerApiTests(unittest.TestCase):
    def setUp(self):
        self.client = create_app().test_client()

    def test_health_without_db(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["database"], "not_checked")

    def test_frontend_is_served(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        body = response.get_data(as_text=True)
        response.close()
        self.assertIn("GFC Manager 2.0", body)

    def test_static_assets_are_served(self):
        response = self.client.get("/assets/app.js")
        self.assertEqual(response.status_code, 200)
        body = response.get_data(as_text=True)
        response.close()
        self.assertIn("loadCustomers", body)
        self.assertIn("openDashboardDetail", body)
        self.assertIn("renderDashboardDetail", body)
        self.assertIn("buildPlannerBonusRows", body)
        self.assertIn('[data-open-customer]', body)
        self.assertIn('[data-close]', body)
        self.assertIn('[data-tab]', body)
        self.assertIn('[data-end-phone]', body)
        self.assertIn('data-detail="income"', self.client.get("/").get_data(as_text=True))
        self.assertIn('data-detail="expense"', self.client.get("/").get_data(as_text=True))
        self.assertIn('data-detail="net"', self.client.get("/").get_data(as_text=True))


    def test_dashboard_preserves_original_gfc_sections(self):
        html = self.client.get("/").get_data(as_text=True)
        self.assertIn('id="dash-contract-count"', html)
        self.assertIn('id="cashflowChart"', html)
        self.assertIn('id="safetyRatioChart"', html)
        self.assertIn('id="self-contract-analysis"', html)
        self.assertIn('id="chart-range"', html)
        self.assertIn('id="safety-new-premium"', html)
        self.assertIn('data-view="dashboard"', html)
        self.assertIn('data-view="customers"', html)
        self.assertIn('data-view="contracts"', html)
        self.assertIn('data-view="settings"', html)
        self.assertIn('id="toggle-contract-archive"', html)
        self.assertIn('id="contract-edit-form"', html)
        self.assertIn('id="contract-edit-dialog"', html)
        self.assertIn('id="dashboard-detail-dialog"', html)
        self.assertIn('data-detail="income"', html)
        self.assertIn('data-detail="expense"', html)
        self.assertIn('data-detail="net"', html)
        self.assertIn('id="login-dialog"', html)

    def test_contract_route_requires_login(self):
        self.assertEqual(self.client.get("/api/contracts").status_code, 401)

    def test_contract_route_reads_only_current_users_contracts(self):
        self.client.set_cookie("gfc2_session", "test-session-token")
        with patch.object(crm_app, "db", side_effect=[fake_auth_db(), fake_contract_db()]):
            response = self.client.get("/api/contracts")
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["source"], "gfc2_contract_workspace")
        self.assertEqual(payload["legacy_access"], "none")
        self.assertEqual(len(payload["contracts"]), 1)
        self.assertEqual(payload["contracts"][0]["source_contract_id"], "contract-1")
        self.assertEqual(payload["contracts"][0]["premium"], 100000.0)

    def test_customer_routes_require_login(self):
        self.assertEqual(self.client.get("/api/customers").status_code, 401)
        self.assertEqual(
            self.client.post("/api/customers", json={"name": "테스트"}).status_code,
            401,
        )

    def test_runtime_has_no_legacy_database_dependencies(self):
        source = Path(crm_app.__file__).read_text(encoding="utf-8")
        self.assertNotIn("GFC2_AUTH_DATABASE_URL", source)
        self.assertNotIn("GFC2_GFC_DATABASE_URL", source)
        self.assertNotIn("GFC2_MYDB_SOURCE_URL", source)
        self.assertIn('COOKIE = "gfc2_session"', source)

    def test_session_endpoint_without_cookie_does_not_query_auth_db(self):
        response = self.client.get("/api/auth/session")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json()["user"])
        self.assertIsNone(response.get_json()["csrfToken"])

    def test_write_requires_matching_origin(self):
        self.client.set_cookie("gfc2_session", "test-session-token")
        with patch.object(crm_app, "db", fake_auth_db):
            response = self.client.post(
                "/api/customers",
                json={"name": "테스트"},
                headers={"Origin": "https://attacker.example"},
            )
        self.assertEqual(response.status_code, 403)
        self.assertIn("출처", response.get_json()["error"])

    def test_write_requires_csrf_token(self):
        self.client.set_cookie("gfc2_session", "test-session-token")
        with patch.object(crm_app, "db", fake_auth_db):
            response = self.client.post(
                "/api/customers",
                json={"name": "테스트"},
                headers={"Origin": os.environ["GFC2_APP_ORIGIN"]},
            )
        self.assertEqual(response.status_code, 403)
        self.assertIn("보안 토큰", response.get_json()["error"])

    def test_phone_normalization(self):
        self.assertEqual(digits("010-1234-5678"), "01012345678")
        self.assertTrue(valid_phone("010-1234-5678"))
        self.assertFalse(valid_phone("abc"))

    def test_frontend_has_no_rrn_input_or_field(self):
        html = self.client.get("/").get_data(as_text=True).lower()
        js = self.client.get("/assets/app.js").get_data(as_text=True).lower()
        self.assertNotIn("rrn", html)
        self.assertNotIn("resident_registration_number", html)
        self.assertNotIn("rrn", js)
        self.assertNotIn("resident_registration_number", js)



class CustomerFieldRegressionTests(unittest.TestCase):
    def test_original_non_rrn_customer_fields_are_preserved(self):
        source = Path(crm_app.__file__).read_text(encoding="utf-8")
        self.assertIn('"consent_essential"', source)
        self.assertIn('"consent_marketing"', source)
        self.assertIn("consent_essential,consent_marketing", source)
        static_js = Path(crm_app.__file__).parent.joinpath("static", "app.js").read_text(encoding="utf-8")
        self.assertIn("initial_memo", static_js)


if __name__ == "__main__":
    unittest.main()
