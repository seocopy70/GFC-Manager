-- Extend CRM to preserve the legacy mydb customer model.
-- Apply only to gfc2_development_db. Safe to re-run.
BEGIN;

ALTER TABLE crm.customers
  ADD COLUMN IF NOT EXISTS memo TEXT,
  ADD COLUMN IF NOT EXISTS consent_essential BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS consent_marketing BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS crm.custom_fields (
  id UUID PRIMARY KEY,
  owner_id UUID NOT NULL,
  field_name VARCHAR(200) NOT NULL,
  field_type VARCHAR(40) NOT NULL,
  options TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_crm_custom_fields_id_owner UNIQUE (id, owner_id)
);

CREATE TABLE IF NOT EXISTS crm.custom_field_values (
  owner_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  field_id UUID NOT NULL,
  field_value TEXT,
  PRIMARY KEY (customer_id, field_id),
  CONSTRAINT fk_crm_field_value_customer_owner
    FOREIGN KEY (customer_id, owner_id)
    REFERENCES crm.customers(id, owner_id) ON DELETE CASCADE,
  CONSTRAINT fk_crm_field_value_field_owner
    FOREIGN KEY (field_id, owner_id)
    REFERENCES crm.custom_fields(id, owner_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_crm_custom_fields_owner_sort
  ON crm.custom_fields(owner_id, sort_order, field_name);
CREATE INDEX IF NOT EXISTS ix_crm_custom_field_values_owner_customer
  ON crm.custom_field_values(owner_id, customer_id);

-- Durable source-to-target crosswalk; contains IDs only, never customer PII.
CREATE TABLE IF NOT EXISTS crm.migration_source_map (
  source_system VARCHAR(40) NOT NULL,
  source_table VARCHAR(80) NOT NULL,
  source_id VARCHAR(100) NOT NULL,
  target_id UUID NOT NULL,
  owner_id UUID NOT NULL,
  migrated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source_system, source_table, source_id),
  UNIQUE (source_system, source_table, target_id)
);

DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gfc2_dev') THEN
    GRANT USAGE ON SCHEMA crm TO gfc2_dev;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA crm TO gfc2_dev;
  END IF;
END
$grant$;

COMMIT;
