import os
import unittest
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

    def test_customer_routes_require_login(self):
        self.assertEqual(self.client.get("/api/customers").status_code, 401)
        self.assertEqual(
            self.client.post("/api/customers", json={"name": "테스트"}).status_code,
            401,
        )

    def test_session_endpoint_without_cookie_does_not_query_auth_db(self):
        response = self.client.get("/api/auth/session")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json()["user"])
        self.assertIsNone(response.get_json()["csrfToken"])

    def test_write_requires_matching_origin(self):
        self.client.set_cookie("gfc_session", "test-session-token")
        with patch.object(crm_app, "auth_db", fake_auth_db):
            response = self.client.post(
                "/api/customers",
                json={"name": "테스트"},
                headers={"Origin": "https://attacker.example"},
            )
        self.assertEqual(response.status_code, 403)
        self.assertIn("출처", response.get_json()["error"])

    def test_write_requires_csrf_token(self):
        self.client.set_cookie("gfc_session", "test-session-token")
        with patch.object(crm_app, "auth_db", fake_auth_db):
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


if __name__ == "__main__":
    unittest.main()
