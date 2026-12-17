-- GFC2-owned contract workspace.
-- Legacy GFC contract records are copied in as a local working snapshot.
-- All edits/archive/restore operations apply only to this table; legacy DB stays read-only.
BEGIN;
CREATE TABLE IF NOT EXISTS crm.contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL,
  source_contract_id VARCHAR(100),
  contract_type VARCHAR(80) NOT NULL DEFAULT '',
  status VARCHAR(80) NOT NULL DEFAULT '',
  termination_month VARCHAR(40),
  product_group VARCHAR(160),
  client VARCHAR(200),
  company VARCHAR(160),
  title VARCHAR(300),
  start_date DATE,
  premium NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (premium >= 0),
  payment_years INTEGER NOT NULL DEFAULT 20 CHECK (payment_years BETWEEN 1 AND 100),
  tp NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tp >= 0),
  surrender_value_16 NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (surrender_value_16 >= 0),
  promotions JSONB NOT NULL DEFAULT '[]'::jsonb,
  memo TEXT,
  source_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  CONSTRAINT uq_gfc2_contract_id_owner UNIQUE(id,owner_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gfc2_contract_source_owner
  ON crm.contracts(owner_id,source_contract_id) WHERE source_contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_gfc2_contract_owner_active
  ON crm.contracts(owner_id,created_at DESC,id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_gfc2_contract_owner_archived
  ON crm.contracts(owner_id,archived_at DESC) WHERE archived_at IS NOT NULL;
DO $grant$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gfc2_dev') THEN
  GRANT USAGE ON SCHEMA crm TO gfc2_dev;
  GRANT SELECT,INSERT,UPDATE,DELETE ON crm.contracts TO gfc2_dev;
 END IF;
END
$grant$;
COMMIT;
