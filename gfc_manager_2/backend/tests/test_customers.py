import os, unittest
os.environ.setdefault("GFC2_SECRET_KEY","test-secret-key-that-is-long-enough-123456")
from app import create_app, digits, valid_phone
class CustomerApiTests(unittest.TestCase):
 def setUp(self): self.client=create_app().test_client()
 def test_health_without_db(self):
  r=self.client.get("/api/health"); self.assertEqual(r.status_code,200)
  self.assertEqual(r.get_json()["database"],"not_checked")
 def test_frontend_is_served(self):
  r=self.client.get("/")
  self.assertEqual(r.status_code,200)
  self.assertIn("GFC Manager 2.0",r.get_data(as_text=True))
 def test_static_assets_are_served(self):
  r=self.client.get("/assets/app.js")
  self.assertEqual(r.status_code,200)
  self.assertIn("loadCustomers",r.get_data(as_text=True))
 def test_customer_routes_require_login(self):
  self.assertEqual(self.client.get("/api/customers").status_code,401)
  self.assertEqual(self.client.post("/api/customers",json={"name":"테스트"}).status_code,401)
 def test_phone_normalization(self):
  self.assertEqual(digits("010-1234-5678"),"01012345678")
  self.assertTrue(valid_phone("010-1234-5678")); self.assertFalse(valid_phone("abc"))
if __name__=="__main__": unittest.main()
