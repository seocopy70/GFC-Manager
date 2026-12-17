-- Restore the two consent flags from the original MyDB customer record.
-- Apply only to gfc2_development_db. Safe to re-run; existing customers default to not consented.
BEGIN;
ALTER TABLE crm.customers
  ADD COLUMN IF NOT EXISTS consent_essential BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS consent_marketing BOOLEAN NOT NULL DEFAULT FALSE;
COMMIT;
