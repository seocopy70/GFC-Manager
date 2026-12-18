"""Independent GFC Manager 2.0 CRM API. No legacy app imports."""
import os, re, hmac, hashlib, json, secrets
from datetime import date as date_type
from contextlib import contextmanager
from functools import wraps
from uuid import UUID, uuid4
import psycopg2
from psycopg2.extras import RealDictCursor, Json
from flask import Flask, g, jsonify, request, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

COOKIE = "gfc2_session"
FIELDS = {"name", "email", "address", "category", "source", "consent_essential", "consent_marketing"}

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
        elif isinstance(v,UUID): d[k]=str(v)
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


def valid_origin():
    origin=request.headers.get("Origin","").rstrip("/")
    expected=os.getenv("GFC2_APP_ORIGIN","").rstrip("/")
    return bool(expected and origin and hmac.compare_digest(origin,expected))

def login_required(write=False):
    def deco(fn):
        @wraps(fn)
        def wrapped(*args,**kwargs):
            token=request.cookies.get(COOKIE)
            if not token: return jsonify(error="로그인이 필요합니다."),401
            with db() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cur:
                    cur.execute("""SELECT u.id,u.username,u.email FROM auth.sessions s
                      JOIN auth.users u ON u.id=s.user_id
                      WHERE s.token_hash=%s AND s.revoked_at IS NULL
                        AND s.expires_at>now() AND u.is_active=TRUE LIMIT 1""",(sha(token),))
                    user=cur.fetchone()
            if not user: return jsonify(error="로그인 세션이 만료되었습니다."),401
            if write:
                if not valid_origin():
                    return jsonify(error="요청 출처를 확인할 수 없습니다."),403
                supplied=request.headers.get("X-CSRF-Token","")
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

    @app.get("/manifest.webmanifest")
    def pwa_manifest():
        response=send_from_directory(app.static_folder,"manifest.webmanifest",mimetype="application/manifest+json")
        response.headers["Cache-Control"]="no-cache"
        return response

    @app.get("/sw.js")
    def pwa_service_worker():
        response=send_from_directory(app.static_folder,"sw.js",mimetype="application/javascript")
        response.headers["Service-Worker-Allowed"]="/gfc2/"
        response.headers["Cache-Control"]="no-cache"
        return response

    @app.get("/api/health")
    def health(): return jsonify(status="ok",application="gfc-manager-2.0",database="not_checked")

    @app.post("/api/auth/login")
    def login():
        if not valid_origin(): return jsonify(error="요청 출처를 확인할 수 없습니다."),403
        d=data()
        identity=str(d.get("identity") or "").strip()
        password=str(d.get("password") or "")
        if not identity or not password: return jsonify(error="아이디 또는 이메일과 비밀번호를 입력해주세요."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,username,email,password_hash,is_active FROM auth.users
                    WHERE lower(username)=lower(%s) OR lower(email)=lower(%s) LIMIT 1""",(identity,identity))
                user=cur.fetchone()
            if not user or not user["is_active"] or not user["password_hash"]:
                return jsonify(error="로그인 정보를 확인해주세요. 최초 로그인 계정은 GFC2 비밀번호 설정이 필요합니다."),401
            try: valid=check_password_hash(user["password_hash"],password)
            except (ValueError,TypeError): valid=False
            if not valid: return jsonify(error="로그인 정보를 확인해주세요."),401
            token=secrets.token_urlsafe(36)
            with conn.cursor() as cur:
                cur.execute("""INSERT INTO auth.sessions(token_hash,user_id,expires_at)
                    VALUES(%s,%s,now()+interval '14 days')""",(sha(token),user["id"]))
        response=jsonify(user={"id":str(user["id"]),"username":user["username"],"email":user["email"]},
                         csrfToken=csrf(token))
        response.set_cookie(COOKIE,token,max_age=14*24*60*60,httponly=True,
            secure=os.getenv("GFC2_COOKIE_SECURE","1")=="1",samesite="Lax",path="/")
        return response

    @app.post("/api/auth/logout")
    @login_required(True)
    def logout():
        token=request.cookies.get(COOKIE)
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("UPDATE auth.sessions SET revoked_at=now() WHERE token_hash=%s AND revoked_at IS NULL",(sha(token),))
        response=jsonify(ok=True)
        response.delete_cookie(COOKIE,path="/",secure=os.getenv("GFC2_COOKIE_SECURE","1")=="1",httponly=True,samesite="Lax")
        return response

    @app.post("/api/auth/register")
    def register():
        if not valid_origin(): return jsonify(error="요청 출처를 확인할 수 없습니다."),403
        d=data()
        email=str(d.get("email") or "").strip().lower()
        password=str(d.get("password") or "")
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+",email) or len(email)>320:
            return jsonify(error="올바른 이메일 주소를 입력해주세요."),400
        if len(password)<12 or len(password)>256:
            return jsonify(error="비밀번호는 12~256자로 설정해주세요."),400
        username=email.split("@",1)[0][:100] or "member"
        password_hash=generate_password_hash(password)
        token=secrets.token_urlsafe(36)
        try:
            with db() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cur:
                    cur.execute("SELECT 1 FROM auth.users WHERE lower(email)=lower(%s)",(email,))
                    if cur.fetchone(): return jsonify(error="이미 가입된 이메일입니다. 로그인해주세요."),409
                    candidate=username
                    while True:
                        cur.execute("SELECT 1 FROM auth.users WHERE lower(username)=lower(%s)",(candidate,))
                        if not cur.fetchone(): break
                        candidate=username[:88]+"_"+secrets.token_hex(4)
                    cur.execute("""INSERT INTO auth.users(id,username,email,password_hash,is_active)
                        VALUES(%s,%s,%s,%s,TRUE) RETURNING id,username,email""",
                        (str(uuid4()),candidate,email,password_hash))
                    user=cur.fetchone()
                    cur.execute("""INSERT INTO auth.sessions(token_hash,user_id,expires_at)
                        VALUES(%s,%s,now()+interval '14 days')""",(sha(token),user["id"]))
        except psycopg2.errors.UniqueViolation:
            return jsonify(error="이미 사용 중인 이메일 또는 계정입니다."),409
        response=jsonify(user={"id":str(user["id"]),"username":user["username"],"email":user["email"]},
                         csrfToken=csrf(token))
        response.set_cookie(COOKIE,token,max_age=14*24*60*60,httponly=True,
            secure=os.getenv("GFC2_COOKIE_SECURE","1")=="1",samesite="Lax",path="/")
        return response,201

    @app.get("/api/auth/session")
    def session():
        token=request.cookies.get(COOKIE)
        if not token: return jsonify(user=None,csrfToken=None)
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT u.id,u.username,u.email FROM auth.sessions s
                  JOIN auth.users u ON u.id=s.user_id WHERE s.token_hash=%s
                  AND s.revoked_at IS NULL AND s.expires_at>now() AND u.is_active=TRUE LIMIT 1""",(sha(token),))
                u=cur.fetchone()
        return jsonify(user=({"id":str(u["id"]),"username":u["username"],"email":u["email"]} if u else None),
                       csrfToken=(csrf(token) if u else None))

    def contract_out(row):
        item=out(row)
        for key in ("premium","tp","surrender_value_16"):
            if item.get(key) is not None: item[key]=float(item[key])
        item["promotions"]=item.get("promotions") or []
        item["is_archived"]=bool(item.get("archived_at"))
        return item

    @app.get("/api/contracts")
    @login_required()
    def list_contracts():
        archived=request.args.get("archived","false").lower() in ("1","true","yes")
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,source_contract_id,contract_type,status,termination_month,product_group,
                    client,company,title,start_date,premium,payment_years,tp,surrender_value_16,promotions,
                    memo,created_at,updated_at,archived_at
                    FROM crm.contracts WHERE owner_id=%s AND
                    ((%s=TRUE AND archived_at IS NOT NULL) OR (%s=FALSE AND archived_at IS NULL))
                    ORDER BY COALESCE(archived_at,updated_at) DESC,id""",
                    (g.user["id"],archived,archived))
                rows=[contract_out(x) for x in cur.fetchall()]
        return jsonify(contracts=rows,source="gfc2_contract_workspace",legacy_source=None,
                       legacy_access="none",archived=archived)

    @app.post("/api/contracts")
    @login_required(True)
    def create_contract():
        d=data()
        allowed={"contract_type","status","termination_month","product_group","client","company","title","start_date","premium","payment_years","tp","surrender_value_16","promotions","memo"}
        values={k:d.get(k) for k in allowed}
        for key in ("contract_type","status","termination_month","product_group","client","company","title"):
            if values[key] is not None:
                values[key]=str(values[key]).strip()
                if len(values[key])>300: return jsonify(error="입력값이 너무 깁니다."),400
        if values["start_date"] in ("",None): values["start_date"]=None
        else:
            try: values["start_date"]=date_type.fromisoformat(str(values["start_date"]))
            except (ValueError,TypeError): return jsonify(error="계약일을 확인해주세요."),400
        for key in ("premium","tp","surrender_value_16"):
            try: values[key]=float(values[key] or 0)
            except (TypeError,ValueError): return jsonify(error="금액은 숫자로 입력해주세요."),400
            if values[key]<0 or values[key]>999999999999: return jsonify(error="금액 범위를 확인해주세요."),400
        try: values["payment_years"]=int(values["payment_years"] or 20)
        except (TypeError,ValueError): return jsonify(error="납입기간을 확인해주세요."),400
        if not 1<=values["payment_years"]<=100: return jsonify(error="납입기간은 1~100년입니다."),400
        if not isinstance(values["promotions"],list) or len(values["promotions"])>100:
            return jsonify(error="프로모션 입력 형식이 올바르지 않습니다."),400
        values["promotions"]=Json(values["promotions"])
        if values["memo"] is not None and len(str(values["memo"]))>20000: return jsonify(error="메모는 20,000자 이내로 입력해주세요."),400
        cols=sorted(values)
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("INSERT INTO crm.contracts(owner_id,"+",".join(cols)+") VALUES(%s,"+",".join(["%s"]*len(cols))+") RETURNING id,source_contract_id,contract_type,status,termination_month,product_group,client,company,title,start_date,premium,payment_years,tp,surrender_value_16,promotions,memo,created_at,updated_at,archived_at",
                    (g.user["id"],*[values[k] for k in cols]))
                row=cur.fetchone()
        return jsonify(contract=contract_out(row)),201

    @app.patch("/api/contracts/<contract_id>")
    @login_required(True)
    def update_contract(contract_id):
        cid=as_uuid(contract_id); d=data()
        if not cid: return jsonify(error="계약 ID 형식이 올바르지 않습니다."),400
        allowed={"contract_type","status","termination_month","product_group","client","company",
                 "title","start_date","premium","payment_years","tp","surrender_value_16","promotions","memo"}
        values={k:d[k] for k in allowed if k in d}
        if not values: return jsonify(error="수정할 항목이 없습니다."),400
        for key in ("contract_type","status","product_group","client","company","title","termination_month"):
            if key in values and values[key] is not None:
                values[key]=str(values[key]).strip()
                if len(values[key])>300: return jsonify(error="입력값이 너무 깁니다."),400
        if "start_date" in values:
            v=values["start_date"]
            if v in ("",None): values["start_date"]=None
            elif not re.fullmatch(r"\d{4}-\d{2}-\d{2}",str(v)):
                return jsonify(error="계약일 형식을 확인해주세요."),400
            else:
                try: date_type.fromisoformat(str(v))
                except ValueError: return jsonify(error="실제 달력 날짜를 입력해주세요."),400
        for key in ("premium","tp","surrender_value_16"):
            if key in values:
                try: values[key]=float(values[key])
                except (TypeError,ValueError): return jsonify(error="금액은 숫자로 입력해주세요."),400
                if values[key]<0 or values[key]>999999999999: return jsonify(error="금액 범위를 확인해주세요."),400
        if "payment_years" in values:
            try: values["payment_years"]=int(values["payment_years"])
            except (TypeError,ValueError): return jsonify(error="납입기간을 확인해주세요."),400
            if not 1<=values["payment_years"]<=100: return jsonify(error="납입기간은 1~100년입니다."),400
        if "promotions" in values:
            if not isinstance(values["promotions"],list) or len(values["promotions"])>100:
                return jsonify(error="프로모션 입력 형식이 올바르지 않습니다."),400
            values["promotions"]=Json(values["promotions"])
        if "memo" in values and values["memo"] is not None and len(str(values["memo"]))>20000:
            return jsonify(error="메모는 20,000자 이내로 입력해주세요."),400
        cols=sorted(values)
        sets=", ".join(f"{k}=%s" for k in cols)
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(f"""UPDATE crm.contracts SET {sets},updated_at=now()
                    WHERE id=%s AND owner_id=%s AND archived_at IS NULL
                    RETURNING id,source_contract_id,contract_type,status,termination_month,product_group,
                    client,company,title,start_date,premium,payment_years,tp,surrender_value_16,
                    promotions,memo,created_at,updated_at,archived_at""",
                    (*[values[k] for k in cols],cid,g.user["id"]))
                row=cur.fetchone()
        if not row: return jsonify(error="활성 계약을 찾을 수 없습니다."),404
        return jsonify(contract=contract_out(row))

    @app.post("/api/contracts/<contract_id>/archive")
    @login_required(True)
    def archive_contract(contract_id):
        cid=as_uuid(contract_id)
        if not cid: return jsonify(error="계약 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE crm.contracts SET archived_at=now(),updated_at=now()
                    WHERE id=%s AND owner_id=%s AND archived_at IS NULL RETURNING id""",(cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="보관할 활성 계약을 찾을 수 없습니다."),404
        return jsonify(ok=True)

    @app.post("/api/contracts/<contract_id>/restore")
    @login_required(True)
    def restore_contract(contract_id):
        cid=as_uuid(contract_id)
        if not cid: return jsonify(error="계약 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE crm.contracts SET archived_at=NULL,updated_at=now()
                    WHERE id=%s AND owner_id=%s AND archived_at IS NOT NULL RETURNING id""",(cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="복원할 보관 계약을 찾을 수 없습니다."),404
        return jsonify(ok=True)

    @app.get("/api/customers")
    @login_required()
    def list_customers():
        q=str(request.args.get("q") or "").strip()
        view=str(request.args.get("view") or "active").strip().lower()
        if view == "deleted":
            deleted_filter = "c.deleted_at IS NOT NULL"
        else:
            # 일반 목록에는 잠재·보유뿐 아니라 보류·거절 고객도 모두 포함한다.
            deleted_filter = "c.deleted_at IS NULL"
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT c.id,c.name,c.email,c.address,c.category,c.source,c.consent_essential,c.consent_marketing,c.created_at,c.updated_at,c.deleted_at,
                  p.phone_number AS primary_phone, lc.content AS latest_consultation_content, lc.consulted_at AS latest_consulted_at FROM crm.customers c
                  LEFT JOIN LATERAL (SELECT phone_number FROM crm.customer_phones
                    WHERE customer_id=c.id AND owner_id=c.owner_id AND valid_to IS NULL AND is_primary LIMIT 1) p ON TRUE
                  LEFT JOIN LATERAL (SELECT content,consulted_at FROM crm.consultations
                    WHERE customer_id=c.id AND owner_id=c.owner_id ORDER BY consulted_at DESC,created_at DESC LIMIT 1) lc ON TRUE
                  WHERE c.owner_id=%s AND {deleted_filter}
                    AND (%s='' OR c.name ILIKE %s OR COALESCE(c.email,'') ILIKE %s OR (%s<>'' AND EXISTS
                    (SELECT 1 FROM crm.customer_phones ph WHERE ph.customer_id=c.id AND ph.owner_id=c.owner_id
                     AND ph.phone_normalized LIKE %s)))
                  ORDER BY c.updated_at DESC LIMIT 200""".format(deleted_filter=deleted_filter),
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
                cur.execute("""INSERT INTO crm.customers(owner_id,name,email,address,category,source,consent_essential,consent_marketing)
                  VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id,name,email,address,category,source,consent_essential,consent_marketing,created_at""",
                  (g.user["id"],name,d.get("email"),d.get("address"),d.get("category"),d.get("source"),d.get("consent_essential") is True,d.get("consent_marketing") is True))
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

    @app.delete("/api/customers/<customer_id>")
    @login_required(True)
    def delete_customer(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE crm.customers SET deleted_at=now(),updated_at=now()
                    WHERE id=%s AND owner_id=%s AND deleted_at IS NULL RETURNING id""",(cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="삭제할 고객을 찾을 수 없습니다."),404
        return jsonify(ok=True)

    @app.post("/api/customers/<customer_id>/restore")
    @login_required(True)
    def restore_customer(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE crm.customers SET deleted_at=NULL,updated_at=now()
                    WHERE id=%s AND owner_id=%s AND deleted_at IS NOT NULL RETURNING id""",(cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="복원할 삭제 고객을 찾을 수 없습니다."),404
        return jsonify(ok=True)

    @app.get("/api/customers/<customer_id>")
    @login_required()
    def get_customer(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,name,email,address,category,source,consent_essential,consent_marketing,created_at,updated_at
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
        for flag in ("consent_essential","consent_marketing"):
            if flag in values: values[flag] = values[flag] is True
        if not values: return jsonify(error="수정할 항목이 없습니다."),400
        if "name" in values:
            values["name"]=str(values["name"] or "").strip()
            if not values["name"] or len(values["name"])>200: return jsonify(error="고객 이름을 확인해주세요."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cols=sorted(values); sets=", ".join(f"{k}=%s" for k in cols)
                cur.execute(f"UPDATE crm.customers SET {sets},updated_at=now() WHERE id=%s AND owner_id=%s RETURNING id,name,email,address,category,source,consent_essential,consent_marketing,updated_at",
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
        if not content or len(content)>20000: return jsonify(error="메모를 입력해주세요. (최대 20,000자)"),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""INSERT INTO crm.consultations(owner_id,customer_id,content)
                  VALUES(%s,%s,%s) RETURNING id,content,consulted_at,created_at""",(g.user["id"],cid,content))
                row=out(cur.fetchone())
                cur.execute("UPDATE crm.customers SET updated_at=now() WHERE id=%s AND owner_id=%s",(cid,g.user["id"]))
        return jsonify(consultation=row),201

    @app.delete("/api/customers/<customer_id>/consultations/<consultation_id>")
    @login_required(True)
    def delete_consultation(customer_id, consultation_id):
        cid=as_uuid(customer_id); mid=as_uuid(consultation_id)
        if not cid or not mid: return jsonify(error="메모 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("DELETE FROM crm.consultations WHERE id=%s AND customer_id=%s AND owner_id=%s RETURNING id",(mid,cid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="메모를 찾을 수 없습니다."),404
                cur.execute("UPDATE crm.customers SET updated_at=now() WHERE id=%s AND owner_id=%s",(cid,g.user["id"]))
        return jsonify(ok=True)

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

    
    @app.get("/api/custom-fields")
    @login_required()
    def list_custom_fields():
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,field_name,field_type,options,sort_order,is_visible,
                    show_in_form,show_in_list,created_at FROM crm.custom_fields
                    WHERE owner_id=%s ORDER BY sort_order,created_at,field_name""",(g.user["id"],))
                rows=cur.fetchall()
        return jsonify(custom_fields=[out(x) for x in rows])

    @app.post("/api/custom-fields")
    @login_required(True)
    def create_custom_field():
        d=data(); name=str(d.get("field_name") or "").strip()
        kind=str(d.get("field_type") or "text")
        normalized_name=re.sub(r"[^a-z0-9가-힣]","",name.lower())
        if "주민등록번호" in normalized_name or "rrn" in normalized_name or "residentregistration" in normalized_name:
            return jsonify(error="주민등록번호 관련 항목은 지원하지 않습니다."),400
        if not name or len(name)>200: return jsonify(error="항목 이름을 1~200자로 입력해주세요."),400
        if kind not in ("text","number","date","select","multiselect","textarea","checkbox"):
            return jsonify(error="지원하지 않는 항목 유형입니다."),400
        options=d.get("options") or []
        if not isinstance(options,list) or len(options)>100 or any(not isinstance(x,str) or len(x)>100 for x in options):
            return jsonify(error="선택 항목 설정이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""INSERT INTO crm.custom_fields
                    (id,owner_id,field_name,field_type,options,sort_order,is_visible,show_in_form,show_in_list)
                    VALUES(%s,%s,%s,%s,%s,COALESCE((SELECT MAX(sort_order)+1 FROM crm.custom_fields WHERE owner_id=%s),0),TRUE,%s,%s)
                    RETURNING id,field_name,field_type,options,sort_order,is_visible,show_in_form,show_in_list""",
                    (str(uuid4()),g.user["id"],name,kind,"\n".join(options),g.user["id"],bool(d.get("show_in_form",True)),bool(d.get("show_in_list",True))))
                row=out(cur.fetchone())
        return jsonify(custom_field=row),201

    @app.patch("/api/custom-fields/<field_id>")
    @login_required(True)
    def update_custom_field(field_id):
        fid=as_uuid(field_id); d=data()
        if not fid: return jsonify(error="항목 ID 형식이 올바르지 않습니다."),400
        allowed={"field_name","field_type","options","sort_order","is_visible","show_in_form","show_in_list"}
        values={k:d[k] for k in allowed if k in d}
        if not values: return jsonify(error="수정할 항목이 없습니다."),400
        if "field_name" in values:
            values["field_name"]=str(values["field_name"] or "").strip()
            normalized_name=re.sub(r"[^a-z0-9가-힣]","",values["field_name"].lower())
            if "주민등록번호" in normalized_name or "rrn" in normalized_name or "residentregistration" in normalized_name:
                return jsonify(error="주민등록번호 관련 항목은 지원하지 않습니다."),400
            if not values["field_name"] or len(values["field_name"])>200: return jsonify(error="항목 이름을 확인해주세요."),400
        if "field_type" in values and values["field_type"] not in ("text","number","date","select","multiselect","textarea","checkbox"):
            return jsonify(error="지원하지 않는 항목 유형입니다."),400
        if "options" in values:
            if not isinstance(values["options"],list) or len(values["options"])>100: return jsonify(error="선택 항목 설정이 올바르지 않습니다."),400
            values["options"]="\n".join(str(x)[:100] for x in values["options"])
        if "sort_order" in values: values["sort_order"]=int(values["sort_order"])
        cols=sorted(values); sets=", ".join(f"{k}=%s" for k in cols)
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(f"UPDATE crm.custom_fields SET {sets} WHERE id=%s AND owner_id=%s RETURNING id,field_name,field_type,options,sort_order,is_visible,show_in_form,show_in_list",
                    (*[values[k] for k in cols],fid,g.user["id"]))
                row=cur.fetchone()
        if not row: return jsonify(error="항목을 찾을 수 없습니다."),404
        return jsonify(custom_field=out(row))

    @app.delete("/api/custom-fields/<field_id>")
    @login_required(True)
    def delete_custom_field(field_id):
        fid=as_uuid(field_id)
        if not fid: return jsonify(error="항목 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM crm.custom_fields WHERE id=%s AND owner_id=%s RETURNING id",(fid,g.user["id"]))
                if not cur.fetchone(): return jsonify(error="항목을 찾을 수 없습니다."),404
        return jsonify(ok=True)


    @app.get("/api/custom-field-list-values")
    @login_required()
    def list_custom_field_values():
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT id,field_name,sort_order,is_visible,show_in_list FROM crm.custom_fields
                    WHERE owner_id=%s AND is_visible=TRUE AND show_in_list=TRUE
                    ORDER BY sort_order,created_at,field_name""",(g.user["id"],))
                fields=[out(x) for x in cur.fetchall()]
                cur.execute("""SELECT v.customer_id,v.field_id,v.field_value
                    FROM crm.custom_field_values v JOIN crm.custom_fields f
                      ON f.id=v.field_id AND f.owner_id=v.owner_id
                    JOIN crm.customers c ON c.id=v.customer_id AND c.owner_id=v.owner_id
                    WHERE v.owner_id=%s AND c.deleted_at IS NULL
                      AND f.is_visible=TRUE AND f.show_in_list=TRUE""",(g.user["id"],))
                values=[out(x) for x in cur.fetchall()]
        return jsonify(fields=fields,values=values)

    @app.get("/api/customers/<customer_id>/custom-field-values")
    @login_required()
    def get_custom_field_values(customer_id):
        cid=as_uuid(customer_id)
        if not cid: return jsonify(error="고객 ID 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                cur.execute("""SELECT f.id,f.field_name,f.field_type,f.options,f.sort_order,
                    f.is_visible,f.show_in_form,f.show_in_list,COALESCE(v.field_value,'') AS field_value
                    FROM crm.custom_fields f LEFT JOIN crm.custom_field_values v
                    ON v.field_id=f.id AND v.customer_id=%s AND v.owner_id=%s
                    WHERE f.owner_id=%s ORDER BY f.sort_order,f.created_at,f.field_name""",
                    (cid,g.user["id"],g.user["id"]))
                rows=[out(x) for x in cur.fetchall()]
        return jsonify(fields=rows)

    @app.put("/api/customers/<customer_id>/custom-field-values")
    @login_required(True)
    def put_custom_field_values(customer_id):
        cid=as_uuid(customer_id); d=data(); values=d.get("values")
        if not cid or not isinstance(values,dict): return jsonify(error="요청 형식이 올바르지 않습니다."),400
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if not owns(cur,cid): return jsonify(error="고객을 찾을 수 없습니다."),404
                for key,value in values.items():
                    fid=as_uuid(key)
                    if not fid or not isinstance(value,(str,int,float,bool)) or len(str(value))>5000:
                        return jsonify(error="항목 값 형식이 올바르지 않습니다."),400
                    cur.execute("""INSERT INTO crm.custom_field_values(owner_id,customer_id,field_id,field_value)
                        SELECT %s,%s,id,%s FROM crm.custom_fields WHERE id=%s AND owner_id=%s
                        ON CONFLICT(customer_id,field_id) DO UPDATE SET field_value=EXCLUDED.field_value""",
                        (g.user["id"],cid,str(value),fid,g.user["id"]))
                    if cur.rowcount==0: return jsonify(error="접근할 수 없는 사용자 정의 항목입니다."),403
        return jsonify(ok=True)

    @app.get("/api/settings/financial-dashboard")
    @login_required()
    def get_financial_settings():
        with db() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("""SELECT join_date,club_tier FROM crm.user_financial_settings WHERE owner_id=%s""",(g.user["id"],))
                row=cur.fetchone()
        return jsonify(settings=out(row) if row else {"join_date":"2025-01","club_tier":"club_350"})

    @app.put("/api/settings/financial-dashboard")
    @login_required(True)
    def put_financial_settings():
        d=data(); join_date=str(d.get("join_date") or "")
        club=str(d.get("club_tier") or "club_350")
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])",join_date): return jsonify(error="위촉 연월을 확인해주세요."),400
        if club not in ("consultant","club_30","club_50","club_70","club_100","club_150","club_230","club_350"):
            return jsonify(error="Club 등급을 확인해주세요."),400
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("""INSERT INTO crm.user_financial_settings(owner_id,join_date,club_tier)
                    VALUES(%s,%s,%s) ON CONFLICT(owner_id) DO UPDATE SET
                    join_date=EXCLUDED.join_date,club_tier=EXCLUDED.club_tier,updated_at=now()""",
                    (g.user["id"],join_date,club))
        return jsonify(ok=True,settings={"join_date":join_date,"club_tier":club})

    return app

app=create_app()
