# GFC Manager 2.0 — 독립 통합앱

기존 루트의 GFC 앱 파일은 수정하지 않는다. 신규 구현은 이 디렉터리에서만 진행한다.

## 구성
- backend/app.py: 독립 고객·전화번호·상담 API 및 프론트엔드 서빙
- backend/static/: 고객 관리 화면(HTML/CSS/JavaScript)
- backend/tests/: 기본 DB 비의존 보안/화면 테스트 및 PostgreSQL 통합 테스트
- db/migrations/001_crm_baseline.sql: CRM 스키마
- db/bootstrap_dev_db.sh: 전용 개발 DB 생성 스크립트
- db/grant_auth_readonly.sql: 기존 GFC 세션 검증용 최소 읽기 권한 SQL
- deploy/: systemd 및 Caddy 참고 템플릿
- DEPLOYMENT_RUNBOOK.md: Oracle DB VM/앱 VM 순서별 배포 절차
- .env.example: 비밀값을 제외한 환경변수 예시

## 데이터 원칙
- crm.customers: 불변 UUID와 owner_id. 이름 UNIQUE 금지(동명이인 허용).
- crm.customer_phones: 번호 이력. 가족 간 공유 허용, 고객별 현재 번호 중복 방지, 대표번호 최대 1개.
- crm.consultations: 고객별 상담 이력.
- 과거 번호 검색 및 중복 후보 안내. 자동 고객 병합 금지.
- 주민등록번호는 수집·입력·조회·검색·저장하지 않음.
- 계약 원본은 gfc_manager_db.public.contracts 하나만 유지. 이 단계에서는 계약 데이터를 조회/복제하지 않음.

## 인증/권한
기존 public.app_sessions / public.app_users 세션을 별도 인증 DB 연결로 검증한다. 쿠키 기본값은 gfc_session.
GFC2_SECRET_KEY는 기존 GFC 백엔드의 SECRET_KEY와 정확히 같아야 기존 세션의 CSRF 토큰과 일치한다. GFC2_APP_ORIGIN은 scheme+host만 지정한다(경로 제외). 쓰기 요청은 Origin 및 X-CSRF-Token을 검증한다.
- GFC2_AUTH_DATABASE_URL: 기존 gfc_manager_db의 세션 검증 전용 읽기 계정.
- GFC2_GFC_DATABASE_URL: 기존 gfc_manager_db의 계약 표시 전용 읽기 계정(gfc2_data_ro). 계약 원본 public.contracts만 명시적 컬럼 allowlist로 조회하며 연결은 PostgreSQL READ ONLY로 설정한다.
- GFC2_DATABASE_URL: 새 gfc2_development_db의 gfc2_dev 계정. CRM 업무 데이터 읽기/쓰기는 이 DB에서만 수행한다.
두 DB를 분리하므로 기존 운영 DB의 고객·계약 데이터나 테이블은 건드리지 않는다.

## 개발 DB 준비 (DB VM에서만 실행)
1. 저장소의 gfc_manager_2/db 디렉터리를 DB VM에 준비한다.
2. 아래 명령으로 신규 개발 DB만 생성한다.

```bash
cd gfc_manager_2/db
bash bootstrap_dev_db.sh
```

스크립트는 gfc2_development_db가 이미 있으면 중단한다. 새 DB와 gfc2_dev 역할을 만들고 CRM migration을 적용한다. gfc2_dev에 새 비밀번호를 대화형으로 설정한다. 기존 DB 비밀번호와 재사용하지 않는다.
이 스크립트는 기존 gfc_manager_db의 테이블·데이터·권한을 변경하지 않는다.

## 기존 GFC 로그인 세션 확인 권한 — 별도 승인 필요
grant_auth_readonly.sql은 기존 gfc_manager_db에 gfc2_auth_ro 역할과 최소 컬럼 SELECT 권한을 추가한다. 운영 DB에 대한 권한 변경이므로 별도 승인 전에는 실행하지 않는다.
승인 후 역할을 만든 다음 psql에서 다음 명령으로 비밀번호를 별도 설정한다.

```sql
\password gfc2_auth_ro
```

이 역할은 app_users(id,username,email,is_active) 및 app_sessions(token_hash,user_id,revoked_at,expires_at) 컬럼만 읽는다. 애플리케이션도 연결 자체를 READ ONLY로 설정한다.

## 앱 VM 배치 준비
- .env.example을 참고해 /etc/gfc-manager-2/gfc-manager-2.env를 작성한다. 실제 비밀값은 GitHub에 올리지 않는다.
- GFC2_SECRET_KEY는 기존 GFC의 SECRET_KEY와 정확히 같아야 한다. 키를 채팅이나 로그에 붙여넣지 않는다.
- GFC2_AUTH_DATABASE_URL은 기존 인증 DB의 읽기 전용 계정, GFC2_DATABASE_URL은 새 개발 DB의 gfc2_dev 계정을 사용한다.
- DB VM의 PostgreSQL pg_hba.conf와 네트워크 규칙에서 앱 VM(10.0.0.58/32)의 연결을 필요한 DB·역할에 한해 허용해야 한다. 현재 파일은 이를 자동 변경하지 않는다.
- deploy/gfc-manager-2.service.example과 deploy/Caddyfile.snippet은 참고 템플릿일 뿐이며, 실제 서비스·Caddy 설정은 아직 적용하지 않았다.

## 앱 로컬 실행 / 테스트
```bash
cd gfc_manager_2/backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python -m unittest discover -s tests -v
node --check static/app.js
```

실제 서버에서는 Gunicorn을 systemd로 실행한다. 브라우저 URL은 https://기존-GFC-도메인/gfc2/이며 기존 앱과 같은 호스트여야 세션 쿠키를 공유한다.

## API
- GET /api/auth/session, GET /api/health
- GET /api/contracts: 기존 GFC 계약 원본의 로그인 사용자 소유 계약을 읽기 전용 조회
- GET /api/customers?q=, POST /api/customers
- GET /api/customers/duplicate-candidates?name=&phone=
- GET/PATCH /api/customers/{id}
- POST /api/customers/{id}/phones
- POST /api/customers/{id}/phones/{phone_id}/end
- GET/POST /api/customers/{id}/consultations

## 검증 상태
- PASS-REPO: 독립 CRM API, 반응형 고객 관리 UI, DB bootstrap, systemd/Caddy 템플릿, CI workflow 반영
- PASS-STATIC: API owner 범위, 하위 데이터 복합 FK, 상대경로 배포, 인증 연결 READ ONLY 설정, 현재/과거 전화번호 중복 후보 분기 확인. 개발 DB bootstrap의 migration 경로와 SQL heredoc도 수정
- PASS-CI: GitHub Actions #24 성공 — Python 단위 테스트 9개 통과(통합 테스트 5개는 별도 DB 단계에서 실행), PostgreSQL 통합 테스트 5개 통과, JavaScript 문법 검사, bootstrap shell 문법 검사, PostgreSQL 16 migration 2회 적용 및 핵심 인덱스 확인
- OPEN-TEST: 로컬 Oracle/브라우저 실행 테스트는 미실행. CI의 임시 PostgreSQL 16 환경에서 API·DB 통합 테스트는 PASS
- OPEN-DB: Oracle 개발 DB migration·실제 GFC 세션 호환성 미검증
- OPEN-ORACLE: 배포 명령서 작성 완료. 실제 Oracle VM 네트워크·pg_hba·권한·서비스·Caddy는 아직 적용/검증하지 않음
- NOT RUN: 운영 DB 권한 변경, 고객/계약 데이터 이관, Caddy 설정, 배포, 컷오버
고객 데이터 이관은 별도 allowlist 추출·개인정보 정제 절차로 수행한다.


## 기존 GFC 계약 연결 상태
- PASS-REPO: 별도 `GFC2_GFC_DATABASE_URL` 읽기 전용 연결과 `GET /api/contracts` 구현
- PASS-REPO: 계약 조회 전용 DB 역할 SQL(`db/grant_gfc_data_readonly.sql`) 추가
- OPEN-ORACLE: 운영 DB에 `gfc2_data_ro` 역할을 실제 생성하고 앱 VM env를 설정하기 전
- OPEN-TEST: Oracle 운영 DB에 대한 실제 계약 조회는 아직 검증하지 않음
- 보존 원칙: 계약 데이터는 `gfc_manager_db.public.contracts`만 원본으로 사용하며 mydb의 `gfc.contracts`는 조회/이관 원본으로 사용하지 않음

## 2026-12-18 최신 상태
- 최신 UI/배포 기록: [docs/GFC2_STATUS_20261218.md](docs/GFC2_STATUS_20261218.md)
- 모바일 고객/계약 목록은 전체 테이블 표시, 가로 스크롤 및 텍스트 생략 방지 적용.
- 좁은 화면 필터 옵션 이름(분류·유입 / 계약·유지) 표시 및 상단 여백 정리.
- 최신 기록 기준 브랜치 커밋 `3283826`, CI PASS.
- Oracle GFC2 개발 서버 배포는 사용자 확인 보고 기준 PASS. 이번 반영은 정적 UI 변경으로 DB migration 없음.
- 기존 GFC/mydb 운영 환경과 DNS/운영 컷오버는 변경하지 않음. PR #1 Draft 유지.
