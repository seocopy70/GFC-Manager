# GFC Manager 2.0 — Oracle VM 배포 준비서

> 목적: 기존 GFC 운영 앱을 그대로 둔 채, 같은 도메인의 `/gfc2/` 경로에 독립 CRM 앱을 추가한다.
> 현재 문서는 준비 문서다. 아래 명령은 사용자가 검토한 뒤 직접 실행해야 하며, 이 문서 작성만으로 서버·DB·Caddy가 변경되지는 않는다.

## 고정값 및 경계

| 항목 | 값 |
|---|---|
| DB VM | `10.0.0.50` |
| 앱 VM | `10.0.0.58` |
| CRM DB | `gfc2_development_db` (새 DB만 생성) |
| CRM DB 역할 | `gfc2_dev` |
| 기존 인증 DB | `gfc_manager_db` |
| 인증 전용 역할 | `gfc2_auth_ro` |
| 앱 포트 | `127.0.0.1:8003` |
| 서비스 | `gfc-manager-2.service` |
| URL | 기존 GFC 도메인의 `/gfc2/` |
| 저장소/브랜치 | `seocopy70/GFC-Manager` / `feature/gfc-manager-2.0` |

절대 금지:
- 기존 루트 GFC 앱 파일 수정·교체
- `mydb`, `gfc_manager_db`에 CRM migration 적용
- 운영 고객·계약 데이터 복제/이관
- 주민등록번호 필드·값 수집 또는 이관
- PostgreSQL 5432 포트를 인터넷 전체에 공개
- 비밀번호, `SECRET_KEY`, DB URL이 포함된 env 파일을 GitHub에 커밋하거나 채팅에 붙여넣기

## A. DB VM — 신규 CRM 개발 DB 만들기

DB VM(`10.0.0.50`)에 SSH 접속한 상태에서 실행한다.

### A1. 코드 가져오기 및 bootstrap 실행

```bash
cd ~
git clone --branch feature/gfc-manager-2.0 https://github.com/seocopy70/GFC-Manager.git gfc-manager-2-deploy
cd ~/gfc-manager-2-deploy/gfc_manager_2/db
bash bootstrap_dev_db.sh
```

스크립트는 아래 작업만 한다.
1. `gfc2_development_db`가 이미 있으면 중단한다.
2. `gfc2_dev` 역할이 없으면 만들고 LOGIN 속성을 보장한다.
3. 새 비밀번호를 대화형으로 설정한다.
4. 새 `gfc2_development_db`를 만든다.
5. `migrations/001_crm_baseline.sql`만 새 DB에 적용한다.

기존 DB에 migration을 적용하는 명령은 없다. 스크립트가 이미 DB가 있다고 중단하면 삭제하거나 덮어쓰지 말고 결과를 공유한다.

### A2. 결과 확인

```bash
sudo -u postgres psql -X -P pager=off -d gfc2_development_db -c "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema='crm' ORDER BY table_name;"
sudo -u postgres psql -X -P pager=off -d gfc2_development_db -c "SELECT schemaname, tablename, tableowner FROM pg_tables WHERE schemaname='crm' ORDER BY tablename;"
```

첫 명령에서 `customers`, `customer_phones`, `consultations` 세 테이블이 보여야 한다.

## B. DB VM — 앱 VM 접속 허용

기존 운영 앱이 이미 앱 VM에서 DB에 접속하고 있더라도 신규 역할은 별도 허용이 필요할 수 있다.

먼저 DB VM에서 현재 설정을 확인한다.

```bash
sudo -u postgres psql -X -P pager=off -d postgres -c "SHOW hba_file;"
sudo -u postgres psql -X -P pager=off -d postgres -c "SHOW listen_addresses;"
sudo -u postgres psql -X -P pager=off -d postgres -c "SHOW port;"
```

실제 `pg_hba.conf` 경로에 다음 두 줄을 추가한다. 이미 같은 규칙이 있으면 중복 추가하지 않는다.

```text
host    gfc2_development_db    gfc2_dev       10.0.0.58/32    scram-sha-256
host    gfc_manager_db         gfc2_auth_ro   10.0.0.58/32    scram-sha-256
```

DB가 앱 VM의 private IP에서 접속 가능하도록 PostgreSQL이 DB VM의 private interface에서 수신 중인지 확인한다. 공인 IP 전체에 5432를 개방하지 않는다. Oracle VCN 보안 목록/NSG 및 OS 방화벽도 source `10.0.0.58/32`만 허용한다.

설정 변경 후 문법 검사와 reload:

```bash
sudo -u postgres psql -X -P pager=off -d postgres -c "SELECT line_number, error FROM pg_hba_file_rules WHERE error IS NOT NULL;"
sudo pg_ctlcluster 16 main reload
```

위 검사의 결과가 0행인지 확인한다. `listen_addresses` 변경이 필요한 경우 reload만으로 적용되지 않을 수 있으므로 임의 재시작하지 말고 현재 설정을 먼저 공유한다.

## C. 기존 GFC DB — 읽기 전용 세션 검증 권한

이 단계는 기존 `gfc_manager_db`에 **전용 로그인 역할과 최소 SELECT 권한만** 추가한다. 기존 테이블·행·비밀번호 컬럼은 수정하지 않는다.

### C1. 권한 SQL 실행

DB VM에서:

```bash
cd ~/gfc-manager-2-deploy/gfc_manager_2/db
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d gfc_manager_db < grant_auth_readonly.sql
sudo -u postgres psql -X -d postgres
```

psql 대화형 화면에서:

```text
\\password gfc2_auth_ro
\\q
```

새롭고 강한 비밀번호를 설정한다. 이 비밀번호는 CRM DB의 `gfc2_dev` 비밀번호와 달라야 한다.

이 역할이 읽는 컬럼은 다음뿐이다.
- `app_users.id, username, email, is_active`
- `app_sessions.token_hash, user_id, revoked_at, expires_at`

앱의 인증 DB 연결도 PostgreSQL READ ONLY 모드로 동작한다. `password_hash`, 계약, 고객, 프로필 등은 권한에 포함하지 않는다.

## C2. 기존 GFC DB — 계약 조회 전용 권한

기존 GFC 계약 원본 `gfc_manager_db.public.contracts`를 GFC2에서 읽기 전용으로 조회하기 위한 별도 역할이다. 기존 세션 검증 역할 `gfc2_auth_ro`와 분리한다.

DB VM에서 아래 SQL을 실행한다.

```bash
cd ~/gfc-manager-2-deploy/gfc_manager_2/db
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d gfc_manager_db < grant_gfc_data_readonly.sql
sudo -u postgres psql -X -d postgres
```

psql 안에서 별도 강한 비밀번호를 설정한다.

```text
\\password gfc2_data_ro
\\q
```

이 역할은 `public.contracts`의 명시된 계약 표시 컬럼만 SELECT 할 수 있다. INSERT/UPDATE/DELETE, 다른 테이블 조회 권한은 부여하지 않는다. 애플리케이션 연결도 READ ONLY로 고정한다.

권한 확인:

```bash
sudo -u postgres psql -X -P pager=off -d gfc_manager_db -c "SELECT has_table_privilege('gfc2_data_ro','public.contracts','SELECT') AS table_select, has_column_privilege('gfc2_data_ro','public.contracts','premium','SELECT') AS premium_select, has_column_privilege('gfc2_data_ro','public.contracts','user_id','SELECT') AS user_id_select, has_table_privilege('gfc2_data_ro','public.contracts','INSERT') AS insert_allowed, has_table_privilege('gfc2_data_ro','public.contracts','UPDATE') AS update_allowed;"
```

주의: 컬럼 단위 SELECT 권한이므로 `table_select`가 false여도 정상일 수 있다. `premium_select`와 `user_id_select`는 true, INSERT/UPDATE는 false여야 한다.

## D. 앱 VM — 앱 설치

앱 VM(`10.0.0.58`)에서 실행한다. 기존 GFC 서비스 디렉터리와 파일을 덮어쓰지 않는다.

```bash
sudo mkdir -p /opt/gfc-manager-2
sudo chown ubuntu:ubuntu /opt/gfc-manager-2
cd /opt
git clone --branch feature/gfc-manager-2.0 https://github.com/seocopy70/GFC-Manager.git gfc-manager-2
cd /opt/gfc-manager-2/gfc_manager_2/backend
python3 -m venv /opt/gfc-manager-2/venv
/opt/gfc-manager-2/venv/bin/pip install --upgrade pip
/opt/gfc-manager-2/venv/bin/pip install -r requirements.txt
```

## E. 앱 VM — 환경변수 설정

```bash
sudo install -d -o root -g root -m 700 /etc/gfc-manager-2
sudoedit /etc/gfc-manager-2/gfc-manager-2.env
sudo chown root:root /etc/gfc-manager-2/gfc-manager-2.env
sudo chmod 600 /etc/gfc-manager-2/gfc-manager-2.env
```

파일에는 다음 항목을 작성한다. 실제 값은 이 서버의 편집기 안에서만 입력한다.

```dotenv
GFC2_SECRET_KEY=<기존 GFC의 SECRET_KEY와 정확히 같은 값>
GFC2_SESSION_COOKIE=gfc_session
GFC2_APP_ORIGIN=https://<기존 GFC 도메인>
GFC2_AUTH_DATABASE_URL=postgresql://gfc2_auth_ro:<인코딩된_비밀번호>@10.0.0.50:5432/gfc_manager_db
GFC2_GFC_DATABASE_URL=postgresql://gfc2_data_ro:<인코딩된_비밀번호>@10.0.0.50:5432/gfc_manager_db
GFC2_DATABASE_URL=postgresql://gfc2_dev:<인코딩된_비밀번호>@10.0.0.50:5432/gfc2_development_db
```

주의:
- 기존 GFC `SECRET_KEY`를 새로 생성하거나 변경하지 않는다. 기존 GFC의 env 파일을 서버에서 직접 확인해 동일하게 옮긴다. 값은 화면 캡처·채팅·로그에 노출하지 않는다.
- `GFC2_APP_ORIGIN`은 실제 기존 GFC 도메인의 scheme+host만 쓴다. 뒤에 `/gfc2`를 붙이지 않는다.
- DB 비밀번호에 URL 예약문자가 있다면 URL 인코딩한다. 영문·숫자로 된 64자리 hex 비밀번호를 쓰면 인코딩 문제가 줄어든다.
- env 파일은 GitHub에 올리지 않는다.

## F. 앱 VM — systemd 서비스 등록

```bash
sudo install -m 644 /opt/gfc-manager-2/gfc_manager_2/deploy/gfc-manager-2.service.example /etc/systemd/system/gfc-manager-2.service
sudo systemctl daemon-reload
sudo systemctl enable --now gfc-manager-2
sudo systemctl status gfc-manager-2 --no-pager
```

로컬 health 확인:

```bash
curl -fsS http://127.0.0.1:8003/api/health
```

정상 응답은 `status=ok`, `application=gfc-manager-2.0`이다. 이 health endpoint는 DB 연결까지 검사하지 않으므로 DB 검증은 다음 단계에서 따로 한다.

## G. 앱 VM — Caddy 경로 추가

기존 Caddyfile을 백업한 뒤 기존 GFC 도메인의 site block **안쪽**에 `deploy/Caddyfile.snippet` 내용을 추가한다. 기존 handler를 교체하거나 Caddyfile 전체를 덮어쓰지 않는다.

```bash
sudo cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-gfc2
sudoedit /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

이후 브라우저에서 `https://<기존 GFC 도메인>/gfc2/`로 접속한다. 쿠키를 공유하려면 반드시 기존 GFC와 동일한 scheme/host를 사용해야 한다.

## H. 최종 확인 순서

1. 기존 GFC 주소에서 로그인한다.
2. 같은 브라우저에서 `/gfc2/`에 접속한다.
3. 사용자 정보가 표시되는지 확인한다.
4. 테스트용 고객 1명과 전화번호를 등록한다.
5. 고객 상세, 전화번호 이력, 상담기록을 확인한다.
6. 고객 이름만 같은 다른 고객 등록이 허용되는지 확인한다.
7. 전화번호 변경 후 과거 번호가 중복 후보로 안내되는지 확인한다.
8. 다른 계정으로 로그인해 첫 계정의 고객이 보이지 않는지 확인한다.
9. 기존 GFC 앱의 로그인·계약·수수료 화면이 이전과 동일하게 작동하는지 확인한다.

## 중단/롤백

문제가 생기면 우선 신규 서비스만 중지한다.

```bash
sudo systemctl disable --now gfc-manager-2
```

Caddy 변경이 원인이면 백업본을 복구하고 validate 후 reload한다. 기존 GFC 서비스는 중지하거나 재시작하지 않는다. CRM 개발 DB는 조사 전까지 삭제하지 않는다.

## 현재 준비 상태

- PASS-CI: GitHub Actions에서 PostgreSQL 16 migration 및 API 통합 테스트 통과 (최신 CI #31).
- PASS-STATIC: migration 경로, DB/인증 역할 분리, 하위 경로 reverse proxy 구조 확인.
- PASS-DB-DEV: Oracle DB VM에 `gfc2_development_db` 및 CRM 3개 테이블 생성 확인 (2026-12-14).\n- OPEN-ORACLE: 앱 VM 네트워크·pg_hba·인증 읽기 권한·서비스·Caddy는 아직 적용/검증하지 않음.
- NOT RUN: 운영 고객/계약 데이터 이관, 기존 앱 교체, 컷오버.
