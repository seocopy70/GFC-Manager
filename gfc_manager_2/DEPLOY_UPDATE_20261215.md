# GFC Manager 2.0 — 2026-12-15 개발분 적용 절차

> 적용 대상은 반드시 `gfc2_development_db`와 GFC2 개발 서비스뿐이다. 기존 GFC 운영 앱/DB와 mydb 운영 앱/DB에는 적용하지 않는다.

## 1. DB VM에서 개발 DB migration 적용

DB VM `db-server`에서 실행:

```bash
curl -fsSL "https://raw.githubusercontent.com/seocopy70/GFC-Manager/feature/gfc-manager-2.0/gfc_manager_2/db/migrations/003_custom_fields_and_financial_settings.sql" \
| sudo -u postgres psql -X -P pager=off -v ON_ERROR_STOP=1 -d gfc2_development_db
```

예상 결과: `ALTER TABLE`, `CREATE TABLE`, `DO`, `COMMIT`.

확인:

```bash
sudo -u postgres psql -X -P pager=off -d gfc2_development_db -c "
SELECT column_name
FROM information_schema.columns
WHERE table_schema='crm' AND table_name='custom_fields'
  AND column_name IN ('show_in_form','show_in_list')
ORDER BY column_name;

SELECT to_regclass('crm.user_financial_settings') AS financial_settings_table;
"
```

기대: show_in_form/show_in_list 2개 열과 crm.user_financial_settings 존재.

## 2. App VM에서 브랜치 업데이트

App VM `instance-20260924-1524`에서 실행:

```bash
cd /opt/gfc-manager-2
git status --short
git fetch origin
git pull --ff-only origin feature/gfc-manager-2.0

python -m py_compile gfc_manager_2/backend/app.py
node --check gfc_manager_2/backend/static/app.js
node --check gfc_manager_2/backend/static/js/financial-engine.js
node gfc_manager_2/tests/financial-engine.test.js
```

Git status에 사용자가 보존해야 할 변경이 있다면 pull을 강행하지 말고 먼저 상태를 확인한다.

## 3. 개발 서비스 재시작 및 헬스 확인

```bash
sudo systemctl restart gfc-manager-2.service
sudo systemctl --no-pager --full status gfc-manager-2.service
curl -fsS http://127.0.0.1:8003/api/health
curl -fsS https://gfc-man.duckdns.org/gfc2/api/health
```

## 4. 브라우저 검증

`https://gfc-man.duckdns.org/gfc2/` 접속 후:

1. 기본 진입 화면이 수지관리 대시보드인지 확인.
2. 계약 수, 진성/자기 구분, 당월 수입·지출·순손익 표시 확인.
3. 12/24/36개월 및 전체/자기계약 현금흐름 전환 확인.
4. 자기계약 안전선 및 16회차 손익 표 확인.
5. 고객 관리 메뉴에서 고객목록·상세·상담·전화번호 이력 확인.
6. 고객 항목 설정에서 추가/이름 변경/숨김/순서/삭제 및 입력창·목록 표시 확인.
7. 고객 상세에서 사용자 정의 값 저장 후 목록 열에 반영되는지 확인.
8. 계약 관리에서 기존 계약 원본이 계속 조회 전용인지 확인.

## 5. 현재 검증 범위

- GitHub Actions run 86 (commit e14027f): Python unit tests, JavaScript syntax, 7 financial-engine fixtures, migrations 001–003, read-only grants, PostgreSQL CRM integration tests — PASS.
- PostgreSQL integration tests include custom-field creation/rename/value persistence/display flags/delete, per-owner financial settings, invalid dates and RRN-label rejection.
- Frontend structural checks include dashboard KPI, cashflow chart, safety chart, self-contract analysis, forecast range and premium recommendation controls — PASS.
- Dashboard layout now follows the original GFC information hierarchy: left stacked KPI cards + main cashflow chart; lower safety analysis + 16th-month self-contract analysis. Historical months and future forecast range are included.
- Cashflow chart uses the original GFC engine outputs: genuine-contract income, self-contract income, self-contract premium expense and monthly net profit; self-only tab and 12/24/36-month ranges.
- Safety analysis includes new/senior thresholds, average-window ratio, monthly premium headroom estimate and forward ratio trend.
- Choice field options are editable; single-select and multi-select controls are supported.
- Latest code commit tested by run 86: `e14027f3996b9cf046a194559ac0212c78835406`.
- App VM actual service/browser verification — not yet performed; requires deployment on the Oracle App VM.
- Numeric parity against the live original GFC application using real contract data — OPEN. The source calculation engine is reused, but live-output parity has not been established.
- Detailed KPI income/expense modal drill-down and the original self-contract verdict/detail modal are not yet fully ported; current self-contract cards expand to show calculation components.
- Production cutover remains prohibited until live comparison and explicit approval.

실제 운영 전환은 별도 승인과 데이터/계산 결과 대조가 끝난 뒤에만 진행한다.


## Contract workspace, archive/restore, and top navigation update

- Added migration `004_gfc2_contract_workspace.sql` for the GFC2-owned `crm.contracts` working copy.
- First contract-list load imports missing active legacy GFC contracts by source ID. Repeated sync is idempotent and does not overwrite GFC2 edits.
- Existing GFC contract DB remains read-only. Contract edits, archive and restore operate only on `gfc2_development_db.crm.contracts`; no write permission was added to legacy GFC.
- Added owner-scoped contract PATCH, archive and restore APIs. Archived contracts are excluded from active lists/dashboard inputs and can be restored from the archive tab.
- Contract UI includes editable contract/customer/product/type/company/status/date/premium/payment years/TP/16th-round surrender value/promotions/memo fields, archive action and restore action.
- Replaced the left sidebar with top navigation tabs 홈 / 고객 / 계약 and a separate 설정 button.
- Added PostgreSQL integration tests for contract edit, archive, restore, invalid amounts and cross-owner access denial.
- The outdated direct-read-only contract unit test was updated for the GFC2-owned contract workspace. GitHub Actions run 130 (`49437497262`) — Python unit tests, Python/JS/shell syntax, migrations 001–005, legacy read-only grant checks, PostgreSQL integration tests (including local login/logout, contract edit/archive/restore/owner isolation), and runtime legacy-DB-dependency assertions — PASS.
- Migrations 004 and 005 have not yet been applied to the Oracle development DB. Apply them before deploying this branch and before running the one-time data import.
- Production GFC and mydb remain untouched.


## Independent GFC2 authentication and data cutover

The completed GFC2 application is designed to run without the legacy GFC app, legacy GFC database, or mydb app/database at runtime. Legacy systems are used only as one-time migration sources. Existing production systems remain intact and continue to operate independently.

### New local components
- `auth.users` and `auth.sessions` in the GFC2 development database provide local accounts and sessions.
- The GFC2 cookie is isolated as `gfc2_session`; it does not reuse the legacy GFC login cookie.
- `crm.contracts` is the only contract workspace used by the app. Runtime APIs no longer connect to `gfc_manager_db`.
- Existing migrated CRM customer data stays in GFC2. Owner UUIDs are preserved across customer, contract and local account records.
- Password hashes are intentionally NOT copied from legacy authentication. A new GFC2 password must be set for each imported account.

### One-time migration sequence (development DB only)
1. Apply migrations 004 and 005 after migrations 001–003:
   - `004_gfc2_contract_workspace.sql`
   - `005_local_auth.sql`
2. On the App VM, load the GFC2 environment and run `gfc_manager_2/db/bootstrap_local_data.py`. It reads only explicit allowlisted columns from legacy `app_users` and `contracts`, and writes local account identities and contract rows to GFC2. It does not read password hashes or resident-registration-number data. It is idempotent and does not overwrite existing GFC2 contract edits.
3. Run `gfc_manager_2/db/migrate_mydb_customers.py` once more as the final CRM data sync. It reads the current mydb customer/memo/custom-field data and now validates the owner against the local `auth.users` table. This is also idempotent and updates the existing deterministic customer IDs.
4. Set a new local password with `gfc_manager_2/backend/set_local_password.py --username <username-or-email>`.
5. Verify imported account, contract and customer counts and sign in to GFC2.
6. Remove `GFC2_AUTH_DATABASE_URL`, `GFC2_GFC_DATABASE_URL`, and `GFC2_MYDB_SOURCE_URL` from the GFC2 service environment. Rotate `GFC2_SECRET_KEY` to a new random value and keep `GFC2_DATABASE_URL` pointed only at `gfc2_development_db`.
7. Restart GFC2. At this point the app has no runtime connection to either legacy database or the mydb app/database.

### Dashboard drill-down
- Home now has clickable monthly income, self-contract expense and net-profit KPI cards.
- The detail dialog supports month selection across the loaded historical period and forecast horizon.
- Income details break down contract commission, promotion, clawback, employment-insurance deduction and planner-level settlement fee, performance/club bonus, retention bonus, education payment and bonus clawback.
- Expense details list each active self-contract premium and payment round.
- Net details show monthly income/expense/net and cumulative totals from the earliest relevant month.
- The calculation uses the extracted legacy `GfcAdvancedEngine` schedule and aggregation functions; no formulas were intentionally changed.
- This is a code-level port. Numerical parity against the original live GFC app remains OPEN until compared with the same real contract snapshot.

### Current safety boundary
- No production GFC, mydb, or legacy database schema/data is modified by these changes.
- Do not switch the existing production apps or DNS to GFC2 until one-time migration, local password setup, CI, Oracle dev verification and financial parity review all pass.


### Suggested one-time import commands

On DB VM `db-server`, apply migrations 004 and 005 to the development database:

```bash
for migration in 004_gfc2_contract_workspace.sql 005_local_auth.sql; do
  curl -fsSL "https://raw.githubusercontent.com/seocopy70/GFC-Manager/feature/gfc-manager-2.0/gfc_manager_2/db/migrations/$migration" \
  | sudo -u postgres psql -X -P pager=off -v ON_ERROR_STOP=1 -d gfc2_development_db
done
```

Then on App VM `instance-20260924-1524`, run the one-time imports. These commands import into `gfc2_development_db` only; do not point `GFC2_DATABASE_URL` at a production database.

```bash
cd /opt/gfc-manager-2
sudo bash -lc 'set -a; source /etc/gfc-manager-2/gfc-manager-2.env; set +a; /opt/gfc-manager-2/venv/bin/python /opt/gfc-manager-2/gfc_manager_2/db/bootstrap_local_data.py'
sudo bash -lc 'set -a; source /etc/gfc-manager-2/gfc-manager-2.env; set +a; /opt/gfc-manager-2/venv/bin/python /opt/gfc-manager-2/gfc_manager_2/db/migrate_mydb_customers.py'
sudo bash -lc 'set -a; source /etc/gfc-manager-2/gfc-manager-2.env; set +a; /opt/gfc-manager-2/venv/bin/python /opt/gfc-manager-2/gfc_manager_2/backend/set_local_password.py --username your_login_id'
```

Replace `your_login_id` with the imported GFC username or email. The password command prompts interactively; do not put the password on the command line or in shell history.

Before removing the three one-time source DSNs, verify the imported rows on the DB VM:

```sql
SELECT count(*) AS local_accounts FROM auth.users;
SELECT count(*) AS active_contracts FROM crm.contracts WHERE archived_at IS NULL;
SELECT count(*) AS archived_contracts FROM crm.contracts WHERE archived_at IS NOT NULL;
SELECT count(*) AS customers FROM crm.customers WHERE deleted_at IS NULL;
SELECT count(*) AS consultations FROM crm.consultations;
SELECT count(*) AS custom_fields FROM crm.custom_fields;
```

The counts should be compared to the latest source counts at the time of the final sync, not treated as fixed expected totals.

After confirming the counts, edit the GFC2 service environment:

```bash
sudoedit /etc/gfc-manager-2/gfc-manager-2.env
```

Remove the one-time source variables `GFC2_AUTH_DATABASE_URL`, `GFC2_GFC_DATABASE_URL`, and `GFC2_MYDB_SOURCE_URL`. Keep `GFC2_DATABASE_URL` pointing only to `gfc2_development_db`; keep `GFC2_APP_ORIGIN`; set `GFC2_COOKIE_SECURE=1`. Replace `GFC2_SECRET_KEY` with a newly generated independent value (generate with `openssl rand -hex 32`; paste it into the env file without sharing it in chat). The application now uses its own fixed `gfc2_session` cookie and local `auth` schema.

Then restart and verify:

```bash
sudo systemctl restart gfc-manager-2.service
sudo systemctl --no-pager --full status gfc-manager-2.service
curl -fsS http://127.0.0.1:8003/api/health
curl -fsS https://gfc-man.duckdns.org/gfc2/api/health
```

Open `https://gfc-man.duckdns.org/gfc2/` and sign in using the new GFC2 password. Only after this succeeds should the GFC2 app environment be considered detached from the legacy systems. The original GFC and mydb applications remain running independently; this does not delete or shut them down.


## Latest verification snapshot

- GitHub Actions run 130: PASS (all steps completed successfully).
- Run covered current dashboard detail modal and planner bonus breakdown static assertions, local auth unit/integration tests, contract archive/edit/restore tests, SQL migrations 001–005, read-only legacy grant validation, and financial-engine baseline fixtures.
- Latest application code tested by run 130 commit: `0523ecc75e70f4996fef65397ba92e76ab64deef`. It includes the restored customer detail/modal/phone-history click handlers and contract-restore cache refresh.
- Oracle development DB migration/import/deploy and browser-level validation remain NOT YET PERFORMED.
- Live numerical parity with original GFC using the same real contract snapshot remains OPEN.
