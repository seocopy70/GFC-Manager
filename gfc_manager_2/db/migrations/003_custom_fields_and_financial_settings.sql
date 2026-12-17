-- GFC2 custom-field controls and per-user financial dashboard settings.
-- Apply only to gfc2_development_db. Safe to re-run.
BEGIN;
ALTER TABLE crm.custom_fields
  ADD COLUMN IF NOT EXISTS show_in_form BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_in_list BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS crm.user_financial_settings (
  owner_id UUID PRIMARY KEY,
  join_date VARCHAR(7) NOT NULL DEFAULT '2025-01',
  club_tier VARCHAR(20) NOT NULL DEFAULT 'club_350',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gfc2_dev') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON crm.user_financial_settings TO gfc2_dev;
  END IF;
END
$grant$;
COMMIT;
