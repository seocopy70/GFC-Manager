"""PostgreSQL-backed integration tests. Enabled only with GFC2_TEST_DATABASE_URL."""
import hashlib
import os
import unittest
from pathlib import Path
from uuid import UUID

import psycopg2

TEST_DSN = os.getenv("GFC2_TEST_DATABASE_URL")
if TEST_DSN:
    os.environ["GFC2_DATABASE_URL"] = TEST_DSN
    os.environ["GFC2_AUTH_DATABASE_URL"] = TEST_DSN
os.environ.setdefault("GFC2_SECRET_KEY", "integration-test-secret-key-longer-than-32-chars")
os.environ.setdefault("GFC2_APP_ORIGIN", "https://gfc2-test.example")

from app import create_app, csrf

USER1 = "cb424ef9-225d-427f-9641-2ec67e0db939"
USER2 = "d5eafc55-8c45-45ab-a49a-53b9f66d62c3"
TOKEN1 = "integration-user-one-session-token"
TOKEN2 = "integration-user-two-session-token"


@unittest.skipUnless(TEST_DSN, "GFC2_TEST_DATABASE_URL is not configured")
class PostgresCrmIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        conn = psycopg2.connect(TEST_DSN)
        conn.autocommit = True
        try:
            with conn.cursor() as cur:
                cur.execute("DROP SCHEMA IF EXISTS crm CASCADE")
                cur.execute("DROP TABLE IF EXISTS public.app_sessions")
                cur.execute("DROP TABLE IF EXISTS public.app_users")
                cur.execute("""
                    CREATE TABLE public.app_users (
                        id UUID PRIMARY KEY,
                        username TEXT NOT NULL,
                        email TEXT NOT NULL,
                        is_active BOOLEAN NOT NULL DEFAULT TRUE
                    )
                """)
                cur.execute("""
                    CREATE TABLE public.app_sessions (
                        token_hash TEXT PRIMARY KEY,
                        user_id UUID NOT NULL,
                        revoked_at TIMESTAMPTZ,
                        expires_at TIMESTAMPTZ NOT NULL
                    )
                """)
                cur.execute("""
                    INSERT INTO public.app_users(id,username,email)
                    VALUES (%s,'user-one','one@example.test'),(%s,'user-two','two@example.test')
                """, (USER1, USER2))
                cur.execute("""
                    INSERT INTO public.app_sessions(token_hash,user_id,expires_at)
                    VALUES (%s,%s,now()+interval '1 day'),(%s,%s,now()+interval '1 day')
                """, (
                    hashlib.sha256(TOKEN1.encode()).hexdigest(), USER1,
                    hashlib.sha256(TOKEN2.encode()).hexdigest(), USER2,
                ))
                migration = Path(__file__).resolve().parents[2] / "db/migrations/001_crm_baseline.sql"
                cur.execute(migration.read_text(encoding="utf-8"))
        finally:
            conn.close()

    def setUp(self):
        conn = psycopg2.connect(TEST_DSN)
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("TRUNCATE crm.consultations,crm.customer_phones,crm.customers CASCADE")
        finally:
            conn.close()
        self.client = self.make_client(TOKEN1)
        self.headers = self.make_headers(TOKEN1)

    def make_client(self, token):
        client = create_app().test_client()
        client.set_cookie("gfc_session", token)
        return client

    def make_headers(self, token):
        return {
            "Origin": os.environ["GFC2_APP_ORIGIN"],
            "X-CSRF-Token": csrf(token),
        }

    def create_customer(self, client=None, headers=None, name="테스트 고객", phone="010-1234-5678"):
        client = client or self.client
        headers = headers or self.headers
        response = client.post(
            "/api/customers",
            json={"name": name, "phone": phone},
            headers=headers,
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        return response.get_json()["customer"]

    def test_create_list_update_and_consultation(self):
        customer = self.create_customer()
        listed = self.client.get("/api/customers").get_json()["customers"]
        self.assertEqual([row["id"] for row in listed], [customer["id"]])

        updated = self.client.patch(
            f"/api/customers/{customer['id']}",
            json={"name": "수정된 고객"},
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.get_json()["customer"]["name"], "수정된 고객")

        added = self.client.post(
            f"/api/customers/{customer['id']}/consultations",
            json={"content": "첫 상담 기록"},
            headers=self.headers,
        )
        self.assertEqual(added.status_code, 201)
        history = self.client.get(
            f"/api/customers/{customer['id']}/consultations"
        ).get_json()["consultations"]
        self.assertEqual(history[0]["content"], "첫 상담 기록")

    def test_api_rejects_resident_registration_number_fields(self):
        response = self.client.post(
            "/api/customers",
            json={"name": "개인정보 테스트", "resident_registration_no": "must-not-be-stored"},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/customers").get_json()["customers"], [])

    def test_customer_data_is_isolated_by_owner(self):
        customer = self.create_customer()
        other = self.make_client(TOKEN2)
        self.assertEqual(other.get(f"/api/customers/{customer['id']}").status_code, 404)
        self.assertEqual(other.get("/api/customers").get_json()["customers"], [])

    def test_historical_phone_is_returned_as_duplicate_candidate(self):
        customer = self.create_customer(name="기존 고객", phone="010-9876-5432")
        detail = self.client.get(f"/api/customers/{customer['id']}").get_json()
        phone_id = detail["phones"][0]["id"]
        ended = self.client.post(
            f"/api/customers/{customer['id']}/phones/{phone_id}/end",
            json={},
            headers=self.headers,
        )
        self.assertEqual(ended.status_code, 200)

        candidates = self.client.get(
            "/api/customers/duplicate-candidates?name=새로운%20고객&phone=010-9876-5432"
        ).get_json()["candidates"]
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0]["match_reason"], "historical_phone")

    def test_duplicate_name_and_historical_phone_are_distinguished(self):
        customer = self.create_customer(name="동일 이름", phone="010-5555-1111")
        phone_id = self.client.get(
            f"/api/customers/{customer['id']}"
        ).get_json()["phones"][0]["id"]
        self.client.post(
            f"/api/customers/{customer['id']}/phones/{phone_id}/end",
            json={},
            headers=self.headers,
        )
        candidates = self.client.get(
            "/api/customers/duplicate-candidates?name=동일%20이름&phone=010-5555-1111"
        ).get_json()["candidates"]
        self.assertEqual(candidates[0]["match_reason"], "name_and_historical_phone")


if __name__ == "__main__":
    unittest.main()
