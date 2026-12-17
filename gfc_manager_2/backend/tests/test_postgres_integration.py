"""PostgreSQL-backed integration tests. Enabled only with GFC2_TEST_DATABASE_URL."""
import hashlib
import os
import unittest
from pathlib import Path
from uuid import UUID
from werkzeug.security import generate_password_hash

import psycopg2

TEST_DSN = os.getenv("GFC2_TEST_DATABASE_URL")
if TEST_DSN:
    os.environ["GFC2_DATABASE_URL"] = TEST_DSN
os.environ.setdefault("GFC2_SECRET_KEY", "integration-test-secret-key-longer-than-32-chars")
os.environ.setdefault("GFC2_APP_ORIGIN", "https://gfc2-test.example")
os.environ.setdefault("GFC2_COOKIE_SECURE", "0")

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
                cur.execute("DROP SCHEMA IF EXISTS auth CASCADE")
                cur.execute("DROP SCHEMA IF EXISTS crm CASCADE")
                migration_dir = Path(__file__).resolve().parents[2] / "db/migrations"
                for migration_name in (
                    "001_crm_baseline.sql",
                    "002_preserve_mydb_customer_data.sql",
                    "003_custom_fields_and_financial_settings.sql",
                    "004_gfc2_contract_workspace.sql",
                    "005_local_auth.sql",
                ):
                    cur.execute((migration_dir / migration_name).read_text(encoding="utf-8"))
                cur.execute("""
                    INSERT INTO auth.users(id,username,email,is_active,password_hash)
                    VALUES (%s,'user-one','one@example.test',TRUE,%s),
                           (%s,'user-two','two@example.test',TRUE,%s)
                """, (USER1, generate_password_hash("user-one-password-123"),
                      USER2, generate_password_hash("user-two-password-123")))
                cur.execute("""
                    INSERT INTO auth.sessions(token_hash,user_id,expires_at)
                    VALUES (%s,%s,now()+interval '1 day'),(%s,%s,now()+interval '1 day')
                """, (
                    hashlib.sha256(TOKEN1.encode()).hexdigest(), USER1,
                    hashlib.sha256(TOKEN2.encode()).hexdigest(), USER2,
                ))
        finally:
            conn.close()

    def setUp(self):
        conn = psycopg2.connect(TEST_DSN)
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("TRUNCATE crm.contracts,crm.consultations,crm.customer_phones,crm.customers CASCADE")
        finally:
            conn.close()
        self.client = self.make_client(TOKEN1)
        self.headers = self.make_headers(TOKEN1)

    def make_client(self, token):
        client = create_app().test_client()
        client.set_cookie("gfc2_session", token)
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

    def test_local_login_session_and_logout(self):
        client = create_app().test_client()
        login = client.post(
            "/api/auth/login",
            json={"identity": "one@example.test", "password": "user-one-password-123"},
            headers={"Origin": os.environ["GFC2_APP_ORIGIN"]},
        )
        self.assertEqual(login.status_code, 200, login.get_data(as_text=True))
        self.assertEqual(login.get_json()["user"]["id"], USER1)
        self.assertTrue(client.get("/api/auth/session").get_json()["user"])
        headers = {"Origin": os.environ["GFC2_APP_ORIGIN"],
                   "X-CSRF-Token": login.get_json()["csrfToken"]}
        logged_out = client.post("/api/auth/logout", json={}, headers=headers)
        self.assertEqual(logged_out.status_code, 200)
        self.assertIsNone(client.get("/api/auth/session").get_json()["user"])

    def test_login_rejects_wrong_origin(self):
        client = create_app().test_client()
        response = client.post(
            "/api/auth/login",
            json={"identity": "user-one", "password": "user-one-password-123"},
            headers={"Origin": "https://attacker.invalid"},
        )
        self.assertEqual(response.status_code, 403)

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



    def test_contract_edit_archive_restore_and_owner_scope(self):
        conn = psycopg2.connect(TEST_DSN)
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """INSERT INTO crm.contracts(owner_id,contract_type,status,client,title,premium)
                           VALUES(%s,'자기계약','정상유지','계약 고객','테스트 상품',120000)
                           RETURNING id""",
                        (USER1,),
                    )
                    contract_id = str(cur.fetchone()[0])
        finally:
            conn.close()

        updated = self.client.patch(
            f"/api/contracts/{contract_id}",
            json={"title": "수정 상품", "premium": 150000, "memo": "계약 내용 수정"},
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200, updated.get_data(as_text=True))
        self.assertEqual(updated.get_json()["contract"]["title"], "수정 상품")
        self.assertEqual(updated.get_json()["contract"]["premium"], 150000)

        other = self.make_client(TOKEN2)
        other_headers = self.make_headers(TOKEN2)
        self.assertEqual(
            other.patch(f"/api/contracts/{contract_id}", json={"title": "침해"}, headers=other_headers).status_code,
            404,
        )

        archived = self.client.post(
            f"/api/contracts/{contract_id}/archive", json={}, headers=self.headers
        )
        self.assertEqual(archived.status_code, 200)
        self.assertEqual(
            self.client.patch(f"/api/contracts/{contract_id}", json={"title": "수정"}, headers=self.headers).status_code,
            404,
        )
        self.assertEqual(
            other.post(f"/api/contracts/{contract_id}/restore", json={}, headers=other_headers).status_code,
            404,
        )

        restored = self.client.post(
            f"/api/contracts/{contract_id}/restore", json={}, headers=self.headers
        )
        self.assertEqual(restored.status_code, 200)

        conn = psycopg2.connect(TEST_DSN)
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT title,premium,archived_at FROM crm.contracts WHERE id=%s AND owner_id=%s",
                            (contract_id, USER1))
                row = cur.fetchone()
        finally:
            conn.close()
        self.assertEqual(row[0], "수정 상품")
        self.assertEqual(float(row[1]), 150000)
        self.assertIsNone(row[2])

    def test_contract_update_rejects_invalid_amounts(self):
        conn = psycopg2.connect(TEST_DSN)
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "INSERT INTO crm.contracts(owner_id,contract_type,status) VALUES(%s,'진성계약','정상유지') RETURNING id",
                        (USER1,),
                    )
                    contract_id = str(cur.fetchone()[0])
        finally:
            conn.close()
        response = self.client.patch(
            f"/api/contracts/{contract_id}",
            json={"premium": -1},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 400)

    def test_custom_field_crud_values_and_display_controls(self):
        customer = self.create_customer()
        created = self.client.post(
            "/api/custom-fields",
            json={
                "field_name": "상담등급",
                "field_type": "select",
                "options": ["A", "B"],
                "show_in_form": True,
                "show_in_list": True,
            },
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201, created.get_data(as_text=True))
        field = created.get_json()["custom_field"]
        self.assertTrue(field["show_in_form"])
        self.assertTrue(field["show_in_list"])

        saved = self.client.put(
            f"/api/customers/{customer['id']}/custom-field-values",
            json={"values": {field["id"]: "A"}},
            headers=self.headers,
        )
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))

        detail = self.client.get(
            f"/api/customers/{customer['id']}/custom-field-values"
        ).get_json()["fields"]
        self.assertEqual(next(x for x in detail if x["id"] == field["id"])["field_value"], "A")

        listed = self.client.get("/api/custom-field-list-values").get_json()
        self.assertIn(field["id"], [x["id"] for x in listed["fields"]])
        self.assertEqual(next(x for x in listed["values"] if x["field_id"] == field["id"])["field_value"], "A")

        renamed = self.client.patch(
            f"/api/custom-fields/{field['id']}",
            json={"field_name": "상담유형", "show_in_form": False, "show_in_list": False, "sort_order": 5},
            headers=self.headers,
        )
        self.assertEqual(renamed.status_code, 200, renamed.get_data(as_text=True))
        self.assertEqual(renamed.get_json()["custom_field"]["field_name"], "상담유형")
        self.assertFalse(renamed.get_json()["custom_field"]["show_in_form"])
        self.assertFalse(renamed.get_json()["custom_field"]["show_in_list"])
        self.assertNotIn(field["id"], [x["id"] for x in self.client.get("/api/custom-field-list-values").get_json()["fields"]])

        deleted = self.client.delete(
            f"/api/custom-fields/{field['id']}",
            headers=self.headers,
        )
        self.assertEqual(deleted.status_code, 200, deleted.get_data(as_text=True))

    def test_financial_dashboard_settings_are_per_owner(self):
        response = self.client.get("/api/settings/financial-dashboard")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["settings"]["join_date"], "2025-01")

        saved = self.client.put(
            "/api/settings/financial-dashboard",
            json={"join_date": "2020-07", "club_tier": "club_150"},
            headers=self.headers,
        )
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.assertEqual(saved.get_json()["settings"]["club_tier"], "club_150")

        other = self.make_client(TOKEN2)
        self.assertEqual(other.get("/api/settings/financial-dashboard").get_json()["settings"]["join_date"], "2025-01")

        invalid = self.client.put(
            "/api/settings/financial-dashboard",
            json={"join_date": "2020-13", "club_tier": "club_150"},
            headers=self.headers,
        )
        self.assertEqual(invalid.status_code, 400)

    def test_custom_field_api_rejects_resident_registration_number_label(self):
        response = self.client.post(
            "/api/custom-fields",
            json={"field_name": "주민등록번호", "field_type": "text"},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 400)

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
