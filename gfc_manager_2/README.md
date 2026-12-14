# GFC Manager 2.0 — 독립 통합앱

기존 루트의 GFC 앱 파일은 수정하지 않는다. 신규 구현은 이 디렉터리에서만 진행한다.

## 구성
- backend/app.py: 독립 고객·전화번호·상담 API 및 프론트엔드 서빙
- backend/static/: 고객 관리 화면(HTML/CSS/JavaScript)
- backend/tests/: 기본 DB 비의존 테스트
- db/migrations/001_crm_baseline.sql: CRM 스키마

## 데이터 원칙
- crm.customers: 불변 UUID와 owner_id. 이름 UNIQUE 금지(동명이인 허용).
- crm.customer_phones: 번호 이력. 가족 간 공유 허용, 고객별 현재 번호 중복 방지, 대표번호 최대 1개.
- crm.consultations: 고객별 상담 이력.
- 과거 번호 검색 및 중복 후보 안내. 자동 고객 병합 금지.
- 주민등록번호는 수집·입력·조회·검색·저장하지 않음.
- 계약 원본은 gfc_manager_db.public.contracts 하나만 유지. 이 단계에서는 계약 데이터를 조회/복제하지 않음.

## 화면 기능
- 고객 검색(이름·이메일·현재/과거 전화번호), 목록 및 상세정보
- 고객 등록/수정 및 중복 후보 확인 후 별도 등록
- 전화번호 추가·대표번호 지정·사용 종료 및 이력 확인
- 상담 기록 추가 및 시간순 조회
- 기존 GFC 로그인 세션을 사용하며 별도 로그인·회원가입은 아직 구현하지 않음.

## 인증/권한
기존 public.app_sessions / public.app_users 세션을 별도 인증 DB 연결로 검증한다. 쿠키 기본값은 gfc_session.
중요: GFC2_SECRET_KEY는 기존 GFC 백엔드의 SECRET_KEY와 **동일한 값**이어야 기존 로그인 세션에서 발급한 CSRF 토큰과 일치한다. GFC2_APP_ORIGIN은 서비스의 scheme+host만 지정한다(경로 제외). 쓰기 요청은 Origin 및 X-CSRF-Token을 검증한다.
- GFC2_AUTH_DATABASE_URL: 기존 GFC 운영 DB를 가리키되, public.app_sessions와 public.app_users에 SELECT만 가능한 전용 읽기 전용 계정 사용. 인증 확인 외 UPDATE/INSERT/DELETE는 수행하지 않는다.
- GFC2_DATABASE_URL: crm 스키마가 생성될 별도 개발 DB. CRM 업무 데이터 읽기/쓰기는 이 DB에서만 수행한다.
두 DB를 분리하므로 기존 운영 DB의 고객·계약 데이터나 테이블을 변경하지 않고 로그인 세션만 읽어 확인한다.

## 같은 도메인 하위 경로로 시험 배치
기존 GFC 앱과 /api 경로가 충돌하지 않도록 별도 하위 경로로 제공한다. 예를 들어 Caddy에서 다음과 같이 설정한다.

```caddy
handle_path /gfc2/* {
    reverse_proxy 127.0.0.1:8003
}
```

브라우저 접속 경로는 `https://기존-GFC-도메인/gfc2/` 형태다. 하위 경로 prefix는 Caddy가 제거하며 프론트엔드는 상대경로로 API와 정적 파일을 호출한다. 기존 GFC와 같은 호스트를 사용해야 기존 host-only 세션 쿠키를 공유할 수 있다. 실제 Caddy 설정·포트는 아직 적용하지 않았다.

## 개발 실행
```bash
cd gfc_manager_2/backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export GFC2_SECRET_KEY='<기존 GFC SECRET_KEY와 동일한 값>'
export GFC2_AUTH_DATABASE_URL='postgresql://readonly_user:...@.../gfc_manager_db'
export GFC2_DATABASE_URL='postgresql://gfc2_dev:...@.../gfc2_development_db'
export GFC2_APP_ORIGIN='https://기존-GFC-도메인'
gunicorn --bind 127.0.0.1:8003 app:app
python -m unittest discover -s tests -v
```
인증 DB 계정은 public.app_users와 public.app_sessions에 SELECT 권한만 있어야 한다. CRM migration은 별도 개발 DB에만 적용한다. CRM DB에는 기존 auth 테이블이 필요하지 않으며 migration은 crm 스키마만 생성한다.

## API
- GET /api/auth/session, GET /api/health
- GET /api/customers?q=, POST /api/customers
- GET /api/customers/duplicate-candidates?name=&phone=
- GET/PATCH /api/customers/{id}
- POST /api/customers/{id}/phones
- POST /api/customers/{id}/phones/{phone_id}/end
- GET/POST /api/customers/{id}/consultations

## 검증 상태
- PASS-REPO: 독립 CRM API, 반응형 고객 관리 UI, migration, 기본 테스트, 문서 반영
- PASS-STATIC: Flask API와 화면의 경로·HTTP 메서드·요청/응답 필드 대조, 기존 GFC 세션 쿠키·SHA-256 세션 해시·HMAC-SHA256 CSRF 방식 대조, owner 범위·하위 데이터 복합 FK·상대경로 배포 구조 확인. 정적 점검 중 발견한 프론트엔드 오류(clearNotice의 단일 요소 조회 후 forEach 호출)는 수정 완료
- OPEN-TEST: Python/브라우저 실행 테스트 미실행
- OPEN-DB: 개발 DB migration·세션 호환성 미검증
- NOT RUN: 운영 DB 변경, 고객/계약 데이터 이관, Caddy 설정, 배포, 컷오버
고객 데이터 이관은 별도 allowlist 추출·개인정보 정제 절차로 수행한다.
