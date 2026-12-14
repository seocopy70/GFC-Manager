# GFC Manager 2.0 — 독립 통합앱

기존 루트 앱 파일은 수정하지 않는다. 신규 구현은 이 디렉터리에서만 진행한다.

## 구성
- backend/app.py: 독립 고객·전화번호·상담 API
- backend/tests/test_customers.py: 기본 DB 비의존 테스트
- db/migrations/001_crm_baseline.sql: CRM 스키마

## 데이터 원칙
- crm.customers: 불변 UUID와 owner_id. 이름 UNIQUE 금지(동명이인 허용).
- crm.customer_phones: 번호 이력. 가족 간 공유 허용, 고객별 현재 번호 중복 방지, 대표번호 최대 1개.
- crm.consultations: 고객별 상담 이력.
- 과거 번호 검색 및 중복 후보 안내. 자동 고객 병합 금지.
- 주민등록번호는 수집·입력·조회·검색·저장하지 않음.

## 인증/권한
기존 public.app_sessions / public.app_users 세션 검증. 쿠키 기본값 gfc_session.
쓰기 요청은 GFC2_APP_ORIGIN 및 X-CSRF-Token 검증.
모든 CRM API는 인증 사용자 owner_id로 범위 제한. 자식 테이블은 (customer_id,owner_id) 복합 FK 사용.

## 개발 실행
```bash
cd gfc_manager_2/backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export GFC2_SECRET_KEY='development-only-change-this-key-32chars'
export GFC2_DATABASE_URL='postgresql://.../dedicated_development_db'
export GFC2_APP_ORIGIN='http://localhost:5174'
python -m unittest discover -s tests -v
flask --app app run
```
운영 DB URL을 사용하지 않는다. 개발 DB의 public.app_users와 세션 테이블 구조/권한을 확인한 뒤 migration을 적용한다.

## API
GET /api/customers?q= · POST /api/customers · GET /api/customers/duplicate-candidates?name=&phone=
GET/PATCH /api/customers/{id} · POST /api/customers/{id}/phones
POST /api/customers/{id}/phones/{phone_id}/end
GET/POST /api/customers/{id}/consultations
GET /api/auth/session · GET /api/health

## 검증 상태
- PASS-REPO: 독립 CRM API, migration, 기본 테스트, 문서 생성
- PASS-STATIC: API 쿼리 owner 범위 적용 및 하위 데이터 복합 FK
- OPEN-DB: 개발 DB migration과 실제 세션 호환성 미검증
- OPEN-TEST: Python/PostgreSQL 실행 테스트 미실행
- NOT RUN: 운영 DB 변경, 이관, 배포, 컷오버
고객 데이터 이관은 별도 allowlist 추출·개인정보 정제 절차로 수행한다. 계약 원본은 gfc_manager_db.public.contracts 하나만 유지.
