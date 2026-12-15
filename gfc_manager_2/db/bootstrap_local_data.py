#!/usr/bin/env python3
"""One-time import of GFC account identities and contracts into the isolated GFC2 DB.

Reads only explicit allowlisted columns from legacy GFC. Password hashes are NOT copied.
After this script and local password setup complete, GFC2 has no runtime legacy DB dependency.
"""
import json
import os
from contextlib import contextmanager
from datetime import datetime, timezone
import psycopg2
from psycopg2.extras import RealDictCursor, Json

@contextmanager
def connect(name, readonly=False):
    dsn=os.getenv(name,"")
    if not dsn: raise RuntimeError(f"{name} is required for this one-time import")
    conn=psycopg2.connect(dsn,connect_timeout=8,application_name="gfc2-one-time-import")
    if readonly: conn.set_session(readonly=True,autocommit=True)
    try:
        yield conn
        if not readonly: conn.commit()
    except Exception:
        if not readonly: conn.rollback()
        raise
    finally: conn.close()

def main():
    with connect("GFC2_AUTH_DATABASE_URL",True) as auth, connect("GFC2_GFC_DATABASE_URL",True) as legacy, connect("GFC2_DATABASE_URL") as target:
        with auth.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""SELECT id,username,email,is_active
                           FROM public.app_users ORDER BY id""")
            users=cur.fetchall()
        with target.cursor() as cur:
            for u in users:
                cur.execute("""INSERT INTO auth.users(id,username,email,is_active)
                    VALUES(%s,%s,%s,%s)
                    ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username,
                      email=EXCLUDED.email,is_active=EXCLUDED.is_active,updated_at=now()""",
                    (u["id"],u["username"],u["email"],u["is_active"]))
        with legacy.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""SELECT id,user_id,contract_type,status,termination_month,product_group,
                client,company,title,start_date,premium,payment_years,tp,surrender_value_16,
                promotions,memo,is_deleted,deleted_at,created_at
                FROM public.contracts ORDER BY user_id,created_at,id""")
            contracts=cur.fetchall()
        inserted=0
        with target.cursor() as cur:
            for c in contracts:
                promo=c.get("promotions") or []
                if isinstance(promo,str):
                    try: promo=json.loads(promo)
                    except (ValueError,TypeError): promo=[]
                if not isinstance(promo,list): promo=[]
                archived_at=(c.get("deleted_at") or datetime.now(timezone.utc)) if c.get("is_deleted") else None
                cur.execute("""INSERT INTO crm.contracts
                    (owner_id,source_contract_id,contract_type,status,termination_month,product_group,
                     client,company,title,start_date,premium,payment_years,tp,surrender_value_16,
                     promotions,memo,source_created_at,archived_at)
                    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT(owner_id,source_contract_id) WHERE source_contract_id IS NOT NULL
                    DO NOTHING""",(
                    c["user_id"],str(c["id"]),c.get("contract_type") or "",c.get("status") or "",
                    str(c["termination_month"]) if c.get("termination_month") is not None else None,
                    c.get("product_group"),c.get("client"),c.get("company"),c.get("title"),c.get("start_date"),
                    c.get("premium") or 0,int(c.get("payment_years") or 20),c.get("tp") or 0,
                    c.get("surrender_value_16") or 0,Json(promo),c.get("memo"),c.get("created_at"),archived_at))
                inserted+=cur.rowcount
        print(f"Imported account identities: {len(users)}")
        print(f"Legacy contracts read: {len(contracts)}")
        print(f"New GFC2 contract rows inserted: {inserted}")
        print("Password hashes were not copied. Set a new GFC2 password for each account.")
        print("Re-running is safe: existing GFC2 contract edits are never overwritten.")

if __name__=="__main__": main()
