#!/usr/bin/env python3
"""One-way, idempotent allowlist migration from mydb.public into GFC2 CRM.

Required environment:
  GFC2_MYDB_SOURCE_URL  read-only connection to mydb
  GFC2_DATABASE_URL     gfc2_development_db / gfc2_dev
  GFC2_AUTH_DATABASE_URL existing GFC auth DB read-only (owner validation)

No RRN column is selected. Source values are never printed.
"""
import os, re, sys, uuid
from contextlib import closing
import psycopg2
from psycopg2.extras import RealDictCursor, execute_values

NAMESPACE = uuid.UUID("7f3d3e4e-2b0a-4c5f-a8a0-3dbdf9a2f4a1")
SOURCE = "mydb"
RRN_PATTERN = re.compile(r"(?<!\\d)(?:[0-9]{6})[- ]?[1-4][0-9]{6}(?!\\d)")

def stable_id(table, source_id):
    return str(uuid.uuid5(NAMESPACE, f"{SOURCE}:{table}:{source_id}"))

def norm_phone(value):
    return re.sub(r"\\D", "", str(value or ""))

def safe_text(value, label):
    value = value or ""
    if RRN_PATTERN.search(value):
        raise RuntimeError(f"Possible resident-registration-number pattern found in {label}; migration stopped.")
    return value

def connect(name):
    dsn = os.environ.get(name)
    if not dsn:
        raise RuntimeError(f"Required environment variable {name} is missing.")
    return psycopg2.connect(dsn, connect_timeout=10, application_name="gfc2-mydb-migration")

def main():
    with closing(connect("GFC2_MYDB_SOURCE_URL")) as src, closing(connect("GFC2_DATABASE_URL")) as dst, closing(connect("GFC2_AUTH_DATABASE_URL")) as auth:
        src.set_session(readonly=True, autocommit=True)
        auth.set_session(readonly=True, autocommit=True)
        dst.autocommit = False

        with src.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""SELECT id, name, phone, email, address, category, source, memo,
                                  consent_essential, consent_marketing, created_at, updated_at, deleted_at, owner_id
                           FROM public.customers ORDER BY id""")
            customers = cur.fetchall()
            cur.execute("""SELECT id, customer_id, content, created_at
                           FROM public.memos ORDER BY id""")
            memos = cur.fetchall()
            cur.execute("""SELECT id, field_name, field_type, options, sort_order, is_visible, created_at
                           FROM public.custom_fields ORDER BY id""")
            fields = cur.fetchall()
            cur.execute("""SELECT customer_id, field_id, field_value
                           FROM public.custom_field_values ORDER BY customer_id, field_id""")
            values = cur.fetchall()

        if not customers:
            raise RuntimeError("No source customers found; refusing empty migration.")
        owners = {str(row["owner_id"]) for row in customers}
        if len(owners) != 1:
            raise RuntimeError("Source customers have multiple owners; manual owner mapping is required.")
        owner_id = next(iter(owners))

        with auth.cursor() as cur:
            cur.execute("SELECT 1 FROM public.app_users WHERE id=%s AND is_active=TRUE", (owner_id,))
            if cur.fetchone() is None:
                raise RuntimeError("Source owner does not match an active GFC login account; migration stopped.")

        # Validate source relationships and sensitive free text before any target write.
        customer_ids = {row["id"] for row in customers}
        field_ids = {row["id"] for row in fields}
        if any(row["customer_id"] not in customer_ids for row in memos):
            raise RuntimeError("Orphan source memo detected.")
        if any(row["customer_id"] not in customer_ids or row["field_id"] not in field_ids for row in values):
            raise RuntimeError("Orphan source custom-field value detected.")
        for row in customers:
            safe_text(row["memo"], f"customer memo id={row['id']}")
        for row in memos:
            safe_text(row["content"], f"memo id={row['id']}")

        try:
            with dst.cursor(cursor_factory=RealDictCursor) as cur:
                # Owner identity is preserved, never inferred or rewritten.
                for row in customers:
                    cid = stable_id("customers", row["id"])
                    cur.execute("""INSERT INTO crm.customers
                      (id,owner_id,name,email,address,category,source,memo,consent_essential,consent_marketing,
                       created_at,updated_at,deleted_at)
                      VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                      ON CONFLICT (id) DO UPDATE SET
                        name=EXCLUDED.name,email=EXCLUDED.email,address=EXCLUDED.address,
                        category=EXCLUDED.category,source=EXCLUDED.source,memo=EXCLUDED.memo,
                        consent_essential=EXCLUDED.consent_essential,consent_marketing=EXCLUDED.consent_marketing,
                        updated_at=EXCLUDED.updated_at,deleted_at=EXCLUDED.deleted_at
                      WHERE crm.customers.owner_id=EXCLUDED.owner_id""",
                      (cid,owner_id,row["name"],row["email"],row["address"],row["category"],row["source"],
                       row["memo"],bool(row["consent_essential"]),bool(row["consent_marketing"]),
                       row["created_at"],row["updated_at"],row["deleted_at"]))
                    cur.execute("""INSERT INTO crm.migration_source_map
                      (source_system,source_table,source_id,target_id,owner_id)
                      VALUES (%s,'customers',%s,%s,%s)
                      ON CONFLICT (source_system,source_table,source_id) DO UPDATE
                      SET target_id=EXCLUDED.target_id,owner_id=EXCLUDED.owner_id,migrated_at=now()""",
                      (SOURCE,str(row["id"]),cid,owner_id))

                    phone = str(row["phone"] or "").strip()
                    normalized = norm_phone(phone)
                    if normalized:
                        if not re.fullmatch(r"[0-9]{7,15}", normalized):
                            raise RuntimeError(f"Invalid source phone format for customer id={row['id']}; migration stopped.")
                        pid = stable_id("customer_phones", row["id"])
                        cur.execute("""INSERT INTO crm.customer_phones
                          (id,owner_id,customer_id,phone_number,phone_normalized,is_primary,valid_from,created_at)
                          VALUES (%s,%s,%s,%s,%s,TRUE,%s,%s)
                          ON CONFLICT (id) DO UPDATE SET phone_number=EXCLUDED.phone_number,
                            phone_normalized=EXCLUDED.phone_normalized,valid_from=EXCLUDED.valid_from
                          WHERE crm.customer_phones.owner_id=EXCLUDED.owner_id
                            AND crm.customer_phones.customer_id=EXCLUDED.customer_id""",
                          (pid,owner_id,cid,phone,normalized,row["created_at"],row["created_at"]))

                for row in fields:
                    fid = stable_id("custom_fields", row["id"])
                    cur.execute("""INSERT INTO crm.custom_fields
                      (id,owner_id,field_name,field_type,options,sort_order,is_visible,created_at)
                      VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                      ON CONFLICT (id) DO UPDATE SET field_name=EXCLUDED.field_name,
                        field_type=EXCLUDED.field_type,options=EXCLUDED.options,sort_order=EXCLUDED.sort_order,
                        is_visible=EXCLUDED.is_visible
                      WHERE crm.custom_fields.owner_id=EXCLUDED.owner_id""",
                      (fid,owner_id,row["field_name"],row["field_type"],row["options"],
                       row["sort_order"],row["is_visible"],row["created_at"]))
                    cur.execute("""INSERT INTO crm.migration_source_map
                      (source_system,source_table,source_id,target_id,owner_id)
                      VALUES (%s,'custom_fields',%s,%s,%s)
                      ON CONFLICT (source_system,source_table,source_id) DO UPDATE
                      SET target_id=EXCLUDED.target_id,owner_id=EXCLUDED.owner_id,migrated_at=now()""",
                      (SOURCE,str(row["id"]),fid,owner_id))

                for row in memos:
                    mid = stable_id("consultations", row["id"])
                    cid = stable_id("customers", row["customer_id"])
                    cur.execute("""INSERT INTO crm.consultations
                      (id,owner_id,customer_id,content,consulted_at,created_at)
                      VALUES (%s,%s,%s,%s,%s,%s)
                      ON CONFLICT (id) DO UPDATE SET content=EXCLUDED.content,
                        consulted_at=EXCLUDED.consulted_at,created_at=EXCLUDED.created_at
                      WHERE crm.consultations.owner_id=EXCLUDED.owner_id
                        AND crm.consultations.customer_id=EXCLUDED.customer_id""",
                      (mid,owner_id,cid,row["content"],row["created_at"],row["created_at"]))
                    cur.execute("""INSERT INTO crm.migration_source_map
                      (source_system,source_table,source_id,target_id,owner_id)
                      VALUES (%s,'memos',%s,%s,%s)
                      ON CONFLICT (source_system,source_table,source_id) DO UPDATE
                      SET target_id=EXCLUDED.target_id,owner_id=EXCLUDED.owner_id,migrated_at=now()""",
                      (SOURCE,str(row["id"]),mid,owner_id))

                for row in values:
                    cid = stable_id("customers", row["customer_id"])
                    fid = stable_id("custom_fields", row["field_id"])
                    cur.execute("""INSERT INTO crm.custom_field_values(owner_id,customer_id,field_id,field_value)
                      VALUES (%s,%s,%s,%s)
                      ON CONFLICT (customer_id,field_id) DO UPDATE SET field_value=EXCLUDED.field_value
                      WHERE crm.custom_field_values.owner_id=EXCLUDED.owner_id""",
                      (owner_id,cid,fid,row["field_value"]))

                cur.execute("SELECT count(*) FROM crm.customers WHERE owner_id=%s",(owner_id,))
                target_customers = cur.fetchone()["count"]
                cur.execute("SELECT count(*) FROM crm.consultations WHERE owner_id=%s",(owner_id,))
                target_consultations = cur.fetchone()["count"]
                cur.execute("SELECT count(*) FROM crm.custom_fields WHERE owner_id=%s",(owner_id,))
                target_fields = cur.fetchone()["count"]
                cur.execute("SELECT count(*) FROM crm.custom_field_values WHERE owner_id=%s",(owner_id,))
                target_values = cur.fetchone()["count"]
                if target_customers < len(customers) or target_consultations < len(memos) or target_fields < len(fields) or target_values < len(values):
                    raise RuntimeError("Post-migration target counts are below source counts; transaction rolled back.")
            dst.commit()
        except Exception:
            dst.rollback()
            raise

        print("MIGRATION RESULT")
        print(f"source_customers={len(customers)}")
        print(f"source_memos={len(memos)}")
        print(f"source_custom_fields={len(fields)}")
        print(f"source_custom_field_values={len(values)}")
        print(f"target_customers_for_owner={target_customers}")
        print(f"target_consultations_for_owner={target_consultations}")
        print(f"target_custom_fields_for_owner={target_fields}")
        print(f"target_custom_field_values_for_owner={target_values}")
        print("source_contract_replica=NOT_READ")
        print("rrn_column=NOT_SELECTED")
        print("status=PASS" if target_customers >= len(customers) and target_consultations >= len(memos) and target_fields >= len(fields) and target_values >= len(values) else "status=FAIL")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
