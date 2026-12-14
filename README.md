# GFC-Manager (삼성생명 GFC 프리미엄 수입지출 관리 시스템)

GFC 플래너의 계약 관리, 성과 보너스 계산, 자기계약 수지 분석 및 현금흐름 예측 시스템입니다.

## 운영 상태 (2026-12-14 확인)

- 통합 작업 브랜치: `feature/unified-db`
- 운영 앱: `https://gfc-man.duckdns.org`
- App VM: `instance-20260924-1524` (Ubuntu, 사설 IP `10.0.0.58`)
- DB VM: `db-server` (사설 IP `10.0.0.50`, PostgreSQL 16)
- 통합 데이터베이스: `mydb`
- GFC DB 계정: `gfc_app`
- 서비스: `gfc-manager.service`, Gunicorn `127.0.0.1:8011`
- 앱 경로: `/home/ubuntu/GFC-Manager`
- 운영 환경 파일: `/etc/gfc-manager/gfc-manager.env`
- systemd 유닛: `backend/gfc-manager.service`

2026-12-14 통합 DB 전환 후 GFC 서비스를 재시작했고 Gunicorn master/worker 기동을 확인했습니다. 브라우저에서 로그인, 계약 목록 조회 및 mydb 고객 선택 기능이 정상임을 확인했습니다.

## 기술 구성

- Frontend: HTML5, Tailwind CSS, Chart.js, Lucide Icons
- Backend: Flask + Gunicorn
- Database: Oracle Cloud VM의 PostgreSQL 16
- Authentication: 서버 세션 쿠키(HttpOnly) + CSRF 토큰
- Reverse proxy: Caddy, HTTPS, same-origin `/api`
- Service manager: systemd

## PostgreSQL 통합 구조

**GFC 계약의 원본은 이 앱입니다.** 두 앱은 데이터베이스 `mydb`를 공유하지만 앱별 테이블은 스키마로 분리합니다.

```text
PostgreSQL database: mydb
|
+-- public schema (mydb 앱)
|   +-- customers (+ owner_id)
|   +-- gfc_contracts_v (GFC 계약을 mydb에서 조회하는 VIEW)
|   +-- contracts_legacy (통합 전 mydb 자체 계약 보관본)
|
+-- gfc schema (GFC-Manager 앱)
    +-- app_users
    +-- app_sessions
    +-- profiles
    +-- contracts (+ customer_id)
    +-- invites
```

- `gfc.app_users`, `gfc.app_sessions`, `gfc.profiles`, `gfc.contracts`, `gfc.invites`가 GFC의 운영 테이블입니다.
- GFC의 인증·프로필·계약 CRUD는 `gfc` 스키마를 사용합니다.
- `gfc.contracts.customer_id`는 `public.customers.id`를 참조하는 nullable FK입니다.
- 계약 등록/수정 시 고객 연결 값이 전달되면 서버는 해당 고객의 `owner_id`가 로그인한 GFC 사용자 ID와 같고 `deleted_at IS NULL`인지 확인합니다. 조건에 맞지 않으면 연결을 거부합니다.
- GFC 고객 선택 API는 `public.customers`에서 `id, name, phone, category`만 읽고, 로그인 사용자 소유의 미삭제 고객만 반환합니다(최대 2,000건).
- 고객 목록에 없는 계약자명은 기존처럼 텍스트로 계약에 저장할 수 있으며 이 경우 `customer_id`는 NULL입니다. mydb 고객 화면에는 연결된 계약만 표시됩니다.
- 계약의 등록·수정·삭제·복원은 GFC에서 수행합니다. mydb는 `public.gfc_contracts_v`를 통한 읽기 전용 소비자입니다.
- mydb의 기존 계약은 `public.contracts_legacy`에 보관되어 있으며 GFC 계약으로 자동 병합하지 않았습니다.

## DB 계정과 권한 경계

| 계정 | 접속 DB | 허용 범위 |
|---|---|---|
| `gfc_app` | `mydb` | `gfc` 스키마의 GFC 테이블 CRUD 및 필요한 최소 고객 컬럼 SELECT |
| `mydb_app` | `mydb` | mydb의 `public` 객체 및 GFC 계약 조회 뷰 SELECT |

- GFC 앱 계정은 `public.customers`의 `id, name, phone, category, owner_id, deleted_at`만 SELECT할 수 있습니다.
- GFC 앱 계정은 고객의 주민등록번호, 메모, 이메일, 주소 등 나머지 컬럼을 읽지 못하도록 컬럼 권한을 제한했습니다.
- GFC 앱 계정에는 `gfc` 스키마의 사용 권한과 해당 테이블 CRUD, 시퀀스 사용 권한이 있습니다.
- GFC 앱은 mydb 앱의 고객 테이블을 수정하지 않습니다.
- DB VM의 `pg_hba.conf`는 App VM의 사설 IP `10.0.0.58/32`에서 필요한 DB·계정 조합만 허용합니다. 규칙은 첫 번째 일치 항목이 적용되므로 허용 규칙이 포괄적 reject 규칙보다 먼저 와야 합니다.

## 운영 환경 변수

운영 환경 파일은 `/etc/gfc-manager/gfc-manager.env`입니다. 실제 파일은 Git에 커밋하지 않습니다.

통합 구성의 핵심 예시:

```dotenv
DATABASE_URL=postgresql://gfc_app:<DB_PASSWORD>@10.0.0.50:5432/mydb
SECRET_KEY=<at-least-32-random-characters>
APP_ORIGIN=https://gfc-man.duckdns.org
SESSION_COOKIE_NAME=gfc_session
SESSION_DAYS=30
COOKIE_SECURE=true
ADMIN_EMAIL=seongkyos@naver.com
```

- `DATABASE_URL`의 DB 경로는 반드시 `/mydb`여야 합니다. 통합 전 `/gfc_manager_db`를 사용하던 설정에서 변경되었습니다.
- DB 사용자·비밀번호·호스트는 운영 비밀정보이므로 문서나 로그에 실제 값을 기록하지 않습니다.
- `ADMIN_EMAIL`은 관리자 기능(초대코드 발급 등)의 이메일 기준입니다. 현재 운영 관리자 이메일은 `seongkyos@naver.com`입니다.
- `SECRET_KEY`는 충분히 긴 임의 비밀값이어야 하며 변경 시 세션/초대코드 처리에 영향이 있을 수 있으므로 임의 교체하지 않습니다.
- 환경 파일을 변경한 뒤에는 `gfc-manager.service`를 재시작해야 합니다.

예제 파일: [backend/gfc-manager.env.example](backend/gfc-manager.env.example)

## 서비스 운영 / 배포

systemd 서비스 설정은 [backend/gfc-manager.service](backend/gfc-manager.service)를 기준으로 합니다.

- User/Group: `ubuntu`
- WorkingDirectory: `/home/ubuntu/GFC-Manager/backend`
- EnvironmentFile: `/etc/gfc-manager/gfc-manager.env`
- 실행: Gunicorn 1 worker, 4 threads, `127.0.0.1:8011`
- Caddy가 HTTPS 도메인에서 API를 same-origin `/api` 경로로 프록시합니다.

일반 코드 업데이트:

```bash
cd /home/ubuntu/GFC-Manager
git status --short
git fetch origin
git checkout feature/unified-db
git pull --ff-only origin feature/unified-db

sudo systemctl restart gfc-manager
sudo systemctl status gfc-manager --no-pager -l
sudo journalctl -u gfc-manager -n 80 --no-pager
```

DB 연결이나 고객 선택이 의심되면 앱 로그와 DB 권한을 함께 확인합니다. 인증 없는 API 호출의 401은 인증이 적용된 정상 응답일 수 있습니다. 최종 검증은 브라우저에서 로그인한 상태로 수행합니다.

## 최초 설치 / 로컬 실행

1. Python 가상환경을 만들고 `pip install -r backend/requirements.txt`를 실행합니다.
2. `backend/gfc-manager.env.example`을 참고해 환경 변수를 설정합니다. 운영 비밀값은 저장소에 올리지 않습니다.
3. 로컬 PostgreSQL에 통합 스키마와 권한이 준비되어 있어야 고객 연동 기능이 동작합니다.
4. 백엔드는 `python backend/app.py` 또는 서비스와 같은 Gunicorn 실행 구성을 사용합니다.
5. 프런트엔드/API는 동일 origin에서 제공되도록 개발 프록시 또는 리버스 프록시를 구성합니다.

## 사용자 / 초대 정책

- 가입은 관리자가 발급한 이메일별 초대코드가 필요합니다.
- 관리자 계정은 `ADMIN_EMAIL`과 로그인 이메일을 비교해 판별합니다.
- 초대코드는 이메일에 결합한 HMAC-SHA256 해시로 저장하며 원문은 DB에 저장하지 않습니다.
- 초대코드는 발급 시 응답으로만 제공되며 코드 자체의 메일 발송은 구현되어 있지 않습니다. 관리자가 별도 채널로 전달해야 합니다.
- 초대코드 생성은 관리자 전용이며, 같은 이메일의 미사용 코드는 새 코드 발급 시 폐기됩니다.

## 통합 마이그레이션 기록 및 검증 (2026-12-14)

통합 작업 브랜치 `feature/unified-db`에서 수행했습니다. 세부 SQL과 실행 순서는 mydb 저장소의 [db/unify/README.md](https://github.com/seocopy70/mydb/blob/feature/unified-db/db/unify/README.md)를 기준으로 합니다.

완료된 작업:

1. 통합 전 `mydb`와 `gfc_manager_db`를 각각 custom-format `pg_dump`로 백업하고 `pg_restore -l`로 검증했습니다.
2. 두 앱 서비스를 중지한 상태에서 원본 `gfc_manager_db`의 데이터를 `mydb.gfc` 스키마로 복사했습니다. 원본 DB는 그대로 보존했습니다.
3. 복사 당시 행 수: `app_sessions 12`, `app_users 3`, `contracts 11`, `invites 1`, `profiles 3`. 각 테이블의 원본/복사본 행 수가 일치했습니다.
4. 기존 mydb 고객 32건에 관리자 `owner_id`를 설정했습니다.
5. 기존 GFC 계약 중 자동 연결 기준을 만족하는 8건이 mydb 고객에 연결됐고, 통합 보고서의 활성 계약 미연결 건수는 0이었습니다.
6. GFC 서비스 환경 파일의 `DATABASE_URL`을 `mydb`로 변경했습니다. DB 사용자·비밀번호·호스트는 유지하고 DB 이름만 전환했습니다.
7. GFC 서비스 `gfc-manager.service`를 재시작해 Gunicorn master와 worker가 정상 기동하는 것을 확인했습니다.
8. 브라우저에서 기존 계정 로그인, 계약 목록 조회, 계약 등록 화면의 mydb 고객 선택 기능이 정상임을 확인했습니다.

복사 당시 GFC 계약 테이블 총 11행에는 삭제 상태 데이터가 포함될 수 있습니다. 보고서의 활성 계약 연결 건수 8과 테이블 전체 행 수 11은 서로 다른 기준이므로 혼동하지 않습니다. 이후 운영 데이터가 바뀌면 현재 건수도 달라집니다.

## 데이터 보존 및 롤백 주의

- 원본 DB `gfc_manager_db`는 통합 이후에도 즉시 삭제하지 않고 보관합니다.
- 통합 전 백업은 DB VM의 `~/mydb-unify-backup`에 보관했습니다. 실제 백업 파일은 민감정보를 포함하므로 접근 권한을 제한합니다.
- 통합 이후 GFC에서 생성·수정한 데이터는 `mydb.gfc`에 기록됩니다. 과거 `gfc_manager_db`는 통합 이후 변경분을 자동 반영하지 않습니다.
- 롤백하면 통합 이후 새로 입력된 GFC 데이터가 원본 `gfc_manager_db`에 자동으로 되돌아가는 것은 아닙니다. 롤백 전에 최신 통합 DB 백업 및 변경분 대조·이관 계획이 필요합니다.
- mydb 저장소의 `db/unify/99_rollback.sql`은 `gfc` 스키마를 제거하는 파괴적 작업을 포함할 수 있습니다. 최신 백업, 두 앱 중지, 통합 후 신규 데이터 확인 없이 실행하지 않습니다.
- `02_unify.sql`은 운영 DB에 이미 적용했습니다. 운영 중 README만 보고 재실행하지 말고, 변경 목적·SQL 영향·백업·트랜잭션 계획을 먼저 검토합니다.

## 관련 문서

- 통합 실행 및 롤백: [mydb db/unify/README.md](https://github.com/seocopy70/mydb/blob/feature/unified-db/db/unify/README.md)
- 통합 SQL 및 복사 스크립트: [mydb db/unify](https://github.com/seocopy70/mydb/tree/feature/unified-db/db/unify)
- GFC 서비스 유닛: [backend/gfc-manager.service](backend/gfc-manager.service)
- 환경변수 예제: [backend/gfc-manager.env.example](backend/gfc-manager.env.example)
