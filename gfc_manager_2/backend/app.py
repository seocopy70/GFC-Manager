"""Independent GFC Manager 2.0 CRM API. No legacy app imports."""
import os, re, hmac, hashlib
from contextlib import contextmanager
from functools import wraps
from uuid import UUID
import psycopg2
from psycopg2.extras import RealDictCursor
from flask import Flask, g, jsonify, request, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

COOKIE = os.getenv("GFC2_SESSION_COOKIE", "gfc_session")
FIELDS = {"name", "email", "address", "category", "source"}

@contextmanager
def db():
    dsn = os.getenv("GFC2_DATABASE_URL", "")
    if not dsn: raise RuntimeError("GFC2_DATABASE_URL is required")
    conn = psycopg2.connect(dsn, connect_timeout=5, application_name="gfc-manager-2")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@contextmanager
def gfc_data_db():
    """Read-only connection to the canonical legacy GFC contract database."""
    dsn = os.getenv("GFC2_GFC_DATABASE_URL", "")
    if not dsn:
        raise RuntimeError("GFC2_GFC_DATABASE_URL is required")
    conn = psycopg2.connect(dsn, connect_timeout=5, application_name="gfc-manager-2-gfc-readonly")
    conn.set_session(readonly=True, autocommit=True)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def auth_db():
    dsn = os.getenv("GFC2_AUTH_DATABASE_URL", "")
    if not dsn: raise RuntimeError("GFC2_AUTH_DATABASE_URL is required")
    conn = psycopg2.connect(dsn, connect_timeout=5, application_name="gfc-manager-2-auth-readonly")
    conn.set_session(readonly=True, autocommit=True)
    try:
        yield conn
    finally:
        conn.close()

def sha(token): return hashlib.sha256(token.encode()).hexdigest()
def csrf(token):
    return hmac.new(os.environ["GFC2_SECRET_KEY"].encode(), token.encode(), hashlib.sha256).hexdigest()
def digits(value): return re.sub(r"\D", "", str(value or ""))
def valid_phone(value): return bool(re.fullmatch(r"\d{7,15}", digits(value)))
def as_uuid(value):
    try: return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError): return None
def out(row):
    d = dict(row)
    for k,v in d.items():
        if hasattr(v,"isoformat"): d[k]=v.isoformat()
        elif k in ("id","owner_id") and v is not None: d[k]=str(v)
    return d
def data():
    x=request.get_json(silent=True)
    return x if isinstance(x,dict) else {}
def has_rrn_field(payload):
    for key in payload:
        normalized = re.sub(r"[^a-z0-9가-힣]", "", str(key).lower())
        if "rrn" in normalized or "residentregistration" in normalized or "주민등록번호" in normalized:
            return True
    return False


def login_required(write=False):
    def deco(fn):
        @wraps(fn)
        def wrapped(*args,**kwargs):
            token=request.cookies.get(COOKIE)
            if not token: return jsonify(error="로그인이 필요합니다."),401
            with auth_db() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cur:
                    cur.execute("""SELECT u.id,u.username,u.email FROM public.app_sessions s
                      JOIN public.app_users u ON u.id=s.user_id
                      WHERE s.token_hash=%s AND s.revoked_at IS NULL
                        AND s.expires_at>now() AND u.is_active=TRUE LIMIT 1""",(sha(token),))
                    user=cur.fetchone()
            if not user: return jsonify(error="로그인 세션이 만료되었습니다."),401
            if write:
                origin=request.headers.get("Origin","").rstrip("/")
                expected=os.getenv("GFC2_APP_ORIGIN","").rstrip("/")
                supplied=request.headers.get("X-CSRF-Token","")
                if not expected or not origin or not hmac.compare_digest(origin,expected):
                    return jsonify(error="요청 출처를 확인할 수 없습니다."),403
                if not supplied or not hmac.compare_digest(supplied,csrf(token)):
                    return jsonify(error="보안 토큰이 유효하지 않습니다."),403
            g.user={"id":str(user["id"]),"username":user["username"],"email":user["email"]}
            return fn(*args,**kwargs)
        return wrapped
    return deco

def owns(cur,cid):
    cur.execute("SELECT 1 FROM crm.customers WHERE id=%s AND owner_id=%s AND deleted_at IS NULL",(cid,g.user["id"]))
    return cur.fetchone() is not None

def create_app():
    secret=os.getenv("GFC2_SECRET_KEY","")
    if len(secret)<32: raise RuntimeError("GFC2_SECRET_KEY must contain at least 32 characters")
    app=Flask(__name__, static_folder="static", static_url_path="/assets")
    app.config.update(SECRET_KEY=secret,MAX_CONTENT_LENGTH=1024*1024)
    app.wsgi_app=ProxyFix(app.wsgi_app,x_for=1,x_proto=1,x_host=1)

    @app.after_request
    def headers(r):
        if request.path.startswith("/api/"):
            r.headers["Cache-Control"]="no-store"; r.headers["Pragma"]="no-cache"
        r.headers.update({"X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"same-origin"})
        return r

    @app.get("/")
    def frontend():
        return send_from_directory(app.static_folder, "index.html")

    @app.get("/api/health")
    def health(): return jsonify(status="ok",application="gfc-manager-2.0",database="not_checked")

    @app.get("/api/auth/session")
    def session():
        token=request.cookies.get(COOKIE)
        if not token: return jsonify(user=None,csrfToken=None)
        with auth_db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT u.id,u.username,u.email FROM public.app_sessions s
                  JOIN public.app_users u ON u.id=s.user_id WHERE s.token_hash=%s
                  AND s.revoked_at IS NULL AND s.expires_at>now() AND u.is_active=TRUE LIMIT 1""",(sha(token),))
                u=cur.fetchone()
        return jsonify(user=({"id":str(u["id"]),"username":u["username"],"email":u["email"]} if u else None),
                       csrfToken=(csrf(token) if u else None))

    @app.get("/api/contracts")
    @login_required()
    def list_legacy_contracts():
        """Read the canonical GFC contracts; never write to the legacy database."""
        with gfc_data_db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,user_id,contract_type,status,termination_month,product_group,
                    client,company,title,start_date,premium,payment_years,tp,surrender_value_16,
                    promotions,memo,is_deleted,created_at,deleted_at
                    FROM public.contracts
                    WHERE user_id=%s AND is_deleted=FALSE
                    ORDER BY created_at DESC,id""", (g.user["id"],))
                rows = cur.fetchall()
        contracts = []
        for row in rows:
            item = dict(row)
            for key in ("id", "user_id"):
                if item.get(key) is not None:
                    item[key] = str(item[key])
            for key in ("premium", "tp", "surrender_value_16"):
                if item.get(key) is not None:
                    item[key] = float(item[key])
            for key in ("start_date", "created_at", "deleted_at"):
                if item.get(key) is not None and hasattr(item[key], "isoformat"):
                    item[key] = item[key].isoformat()
            item["promotions"] = item.get("promotions") or []
            item["is_deleted"] = bool(item.get("is_deleted"))
            contracts.append(item)
        return jsonify(contracts=contracts, source="gfc_manager_db", access="read_only")

    @app.get("/api/customers")
    @login_required()
    def list_customers():
        q=str(request.args.get("q") or "").strip()
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT c.id,c.name,c.email,c.address,c.category,c.source,c.created_at,c.updated_at,
                  p.phone_number AS primary_phone FROM crm.customers c
                  LEFT JOIN LATERAL (SELECT phone_number FROM crm.customer_phones
                    WHERE customer_id=c.id AND owner_id=c.owner_id AND valid_to IS NULL AND is_primary LIMIT 1) p ON TRUE
                  WHERE c.owner_id=%s AND c.deleted_at IS NULL AND
                    (%s='' OR c.name ILIKE %s OR COALESCE(c.email,'') ILIKE %s OR (%s<>'' AND EXISTS
                    (SELECT 1 FROM crm.customer_phones ph WHERE ph.customer_id=c.id AND ph.owner_id=c.owner_id
                     AND ph.phone_normalized LIKE %s)))
                  ORDER BY c.updated_at DESC LIMIT 200""",
                  (g.user["id"],q,f"%{q}%",f"%{q}%",digits(q),f"%{digits(q)}%"))
                rows=cur.fetchall()
        return jsonify(customers=[out(x) for x in rows])

    @app.post("/api/customers")
    @login_required(True)
    def create_customer():
        d=data()
        if has_rrn_field(d):
            return jsonify(error="주민등록번호 관련 항목은 지원하지 않습니다."),400
        name=str(d.get("name") or "").strip(); phone=str(d.get("phone") or "").strip()
        if not name or len(name)>200: return jsonify(error="고객 이름을 입력해주세요."),400
        if phone and not valid_phone(phone): return jsonify(error="전화번호 형식을 확인해주세요."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""INSERT INTO crm.customers(owner_id,name,email,address,category,source)
                  VALUES(%s,%s,%s,%s,%s,%s) RETURNING id,name,email,address,category,source,created_at""",
                  (g.user["id"],name,d.get("email"),d.get("address"),d.get("category"),d.get("source")))
                customer=out(cur.fetchone())
                if phone:
                    cur.execute("""INSERT INTO crm.customer_phones(owner_id,customer_id,phone_number,phone_normalized,is_primary)
                      VALUES(%s,%s,%s,%s,TRUE)""",(g.user["id"],customer["id"],phone,digits(phone)))
        return jsonify(customer=customer),201

    @app.get("/api/customers/duplicate-candidates")
    @login_required()
    def duplicate_candidates():
        name=str(request.args.get("name") or "").strip(); phone=digits(request.args.get("phone"))
        if not name and not phone: return jsonify(candidates=[])
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT c.id,c.name,c.email,c.updated_at,
                  array_remove(array_agg(DISTINCT p.phone_number),NULL) AS phones,
                  CASE
                    WHEN lower(c.name)=lower(%s) AND EXISTS(SELECT 1 FROM crm.customer_phones x
                      WHERE x.customer_id=c.id AND x.owner_id=c.owner_id AND x.phone_normalized=%s AND x.valid_to IS NULL)
                      THEN 'name_and_current_phone'
                    WHEN lower(c.name)=lower(%s) AND EXISTS(SELECT 1 FROM crm.customer_phones x
                      WHERE x.customer_id=c.id AND x.owner_id=c.owner_id AND x.phone_normalized=%s AND x.valid_to IS NOT NULL)
                      THEN 'name_and_historical_phone'
                    WHEN lower(c.name)=lower(%s) THEN 'name_only'
                    WHEN EXISTS(SELECT 1 FROM crm.customer_phones x WHERE x.customer_id=c.id AND x.owner_id=c.owner_id
                      AND x.phone_normalized=%s AND x.valid_to IS NULL) THEN 'current_phone_only'
                    ELSE 'historical_phone' END AS match_reason
                  FROM crm.customers c LEFT JOIN crm.customer_phones p ON p.customer_id=c.id AND p.owner_id=c.owner_id
                  WHERE c.owner_id=%s AND c.deleted_at IS NULL AND
                    ((%s<>'' AND lower(c.name)=lower(%s)) OR (%s<>'' AND EXISTS(SELECT 1 FROM crm.customer_phones x
                    WHERE x.customer_id=c.id AND x.owner_id=c.owner_id AND x.phone_normalized=%s)))
                  GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 30""",
                  (name,phone,name,phone,name,phone,g.user["id"],name,name,phone,phone))
                rows=cur.fetchall()
        return jsonify(candidates=[out(x) for x in rows])

    @app.get("/api/customers/<customer_id>")
    @login_required()
    def get_customer(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,name,email,address,category,source,created_at,updated_at
                  FROM crm.customers WHERE id=%s AND owner_id=%s AND deleted_at IS NULL""",(cid,g.user["id"]))
                row=cur.fetchone()
                if not row: return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""SELECT id,phone_number,is_primary,valid_from,valid_to FROM crm.customer_phones
                  WHERE customer_id=%s AND owner_id=%s ORDER BY valid_to NULLS FIRST,is_primary DESC,valid_from DESC""",
                  (cid,g.user["id"]))
                phones=[out(x) for x in cur.fetchall()]
        return jsonify(customer=out(row),phones=phones)

    @app.patch("/api/customers/<customer_id>")
    @login_required(True)
    def update_customer(customer_id):
        cid=as_uuid(customer_id); d=data()
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        if has_rrn_field(d):
            return jsonify(error="주민등록번호 관련 항목은 지원하지 않습니다."),400
        values={k:d[k] for k in FIELDS if k in d}
        if not values: return jsonify(error="수정할 항목이 없습니다."),400
        if "name" in values:
            values["name"]=str(values["name"] or "").strip()
            if not values["name"] or len(values["name"])>200: return jsonify(error="고객 이름을 확인해주세요."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cols=sorted(values); sets=", ".join(f"{k}=%s" for k in cols)
                cur.execute(f"UPDATE crm.customers SET {sets},updated_at=now() WHERE id=%s AND owner_id=%s RETURNING id,name,email,address,category,source,updated_at",
                            (*[values[k] for k in cols],cid,g.user["id"]))
                row=out(cur.fetchone())
        return jsonify(customer=row)

    @app.post("/api/customers/<customer_id>/phones")
    @login_required(True)
    def add_phone(customer_id):
        cid=as_uuid(customer_id); d=data(); phone=str(d.get("phone") or "").strip()
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        if not valid_phone(phone): return jsonify(error="전화번호 형식을 확인해주세요."),400
        primary=bool(d.get("isPrimary",True))
        try:
            with db() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cur:
                    if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                    if primary:
                        cur.execute("UPDATE crm.customer_phones SET is_primary=FALSE WHERE customer_id=%s AND owner_id=%s AND valid_to IS NULL",(cid,g.user["id"]))
                    cur.execute("""INSERT INTO crm.customer_phones(owner_id,customer_id,phone_number,phone_normalized,is_primary)
                      VALUES(%s,%s,%s,%s,%s) RETURNING id,phone_number,is_primary,valid_from,valid_to""",
                      (g.user["id"],cid,phone,digits(phone),primary))
                    row=out(cur.fetchone())
        except psycopg2.errors.UniqueViolation:
            return jsonify(error="이 고객에게 이미 등록된 현재 전화번호입니다."),409
        return jsonify(phone=row),201

    @app.post("/api/customers/<customer_id>/phones/<phone_id>/end")
    @login_required(True)
    def end_phone(customer_id,phone_id):
        cid,pid=as_uuid(customer_id),as_uuid(phone_id)
        if not cid or not pid: return jsonify(error="ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""UPDATE crm.customer_phones SET valid_to=now(),is_primary=FALSE
                  WHERE id=%s AND customer_id=%s AND owner_id=%s AND valid_to IS NULL RETURNING id""",
                  (pid,cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="현재 사용 중인 전화번호를 찾을 수 없습니다."),404
        return jsonify(ok=True)

    @app.get("/api/customers/<customer_id>/consultations")
    @login_required()
    def list_consultations(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""SELECT id,content,consulted_at,created_at FROM crm.consultations
                  WHERE customer_id=%s AND owner_id=%s ORDER BY consulted_at DESC,id DESC LIMIT 500""",
                  (cid,g.user["id"]))
                rows=[out(x) for x in cur.fetchall()]
        return jsonify(consultations=rows)

    @app.post("/api/customers/<customer_id>/consultations")
    @login_required(True)
    def add_consultation(customer_id):
        cid=as_uuid(customer_id); content=str(data().get("content") or "").strip()
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        if not content or len(content)>20000: return jsonify(error="상담 내용을 입력해주세요. (최대 20,000자)"),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""INSERT INTO crm.consultations(owner_id,customer_id,content)
                  VALUES(%s,%s,%s) RETURNING id,content,consulted_at,created_at""",(g.user["id"],cid,content))
                row=out(cur.fetchone())
                cur.execute("UPDATE crm.customers SET updated_at=now() WHERE id=%s AND owner_id=%s",(cid,g.user["id"]))
        return jsonify(consultation=row),201

    @app.get("/api/customers/<customer_id>/custom-fields")
    @login_required()
    def list_customer_custom_fields(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""SELECT f.id,f.field_name,f.field_type,f.options,f.sort_order,
                    f.is_visible,COALESCE(v.field_value,'') AS field_value
                    FROM crm.custom_fields f
                    LEFT JOIN crm.custom_field_values v
                      ON v.field_id=f.id AND v.customer_id=%s AND v.owner_id=%s
                    WHERE f.owner_id=%s AND f.is_visible=TRUE
                    ORDER BY f.sort_order,f.created_at,f.field_name""",
                    (cid,g.user["id"],g.user["id"]))
                rows=cur.fetchall()
        return jsonify(custom_fields=[out(x) for x in rows])

    return app

app=create_app()
