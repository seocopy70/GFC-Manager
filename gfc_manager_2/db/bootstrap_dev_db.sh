#!/usr/bin/env bash
# Run on the PostgreSQL DB VM only. Creates a NEW database; refuses to overwrite.
set -euo pipefail
DB_NAME="gfc2_development_db"
DB_ROLE="gfc2_dev"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
MIGRATION="${SCRIPT_DIR}/migrations/001_crm_baseline.sql"

if [[ ! -f "$MIGRATION" ]]; then
  echo "Migration file not found: $MIGRATION" >&2
  exit 1
fi
if sudo -u postgres psql -X -Atqc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -qx 1; then
  echo "ABORT: database $DB_NAME already exists. No changes made." >&2
  exit 2
fi

sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres <<'SQL'
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gfc2_dev') THEN
    CREATE ROLE gfc2_dev LOGIN;
  END IF;
END
$role$;
ALTER ROLE gfc2_dev LOGIN;
SQL
echo "Set a strong, unique password for $DB_ROLE (not the legacy DB password)."
echo "At the postgres=# prompt, enter: \\password $DB_ROLE"
echo "Enter the password twice, then enter: \\q"
sudo -u postgres psql -X -d postgres
sudo -u postgres createdb --owner="$DB_ROLE" "$DB_NAME"
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" -f "$MIGRATION"
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" <<SQL
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA crm
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO $DB_ROLE;
SQL

echo "PASS: created $DB_NAME and applied CRM migration."
echo "No legacy database or legacy application tables were modified."
