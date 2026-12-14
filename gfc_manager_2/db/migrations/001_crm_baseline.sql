-- Dedicated development DB only. Does not touch legacy tables or data.
BEGIN;
CREATE SCHEMA IF NOT EXISTS crm;
CREATE TABLE IF NOT EXISTS crm.customers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 name VARCHAR(200) NOT NULL, email VARCHAR(320), address TEXT, category VARCHAR(100), source VARCHAR(100),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_customers_id_owner ON crm.customers(id,owner_id);
CREATE INDEX IF NOT EXISTS ix_crm_customers_owner_updated ON crm.customers(owner_id,updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_crm_customers_owner_name ON crm.customers(owner_id,lower(name)) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS crm.customer_phones (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), owner_id UUID NOT NULL, customer_id UUID NOT NULL,
 phone_number VARCHAR(40) NOT NULL, phone_normalized VARCHAR(15) NOT NULL,
 is_primary BOOLEAN NOT NULL DEFAULT FALSE, valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
 valid_to TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT fk_crm_phone_customer_owner FOREIGN KEY(customer_id,owner_id)
   REFERENCES crm.customers(id,owner_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_phone_current_per_customer ON crm.customer_phones(customer_id,owner_id,phone_normalized) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_phone_primary_per_customer ON crm.customer_phones(customer_id,owner_id) WHERE valid_to IS NULL AND is_primary=TRUE;
CREATE INDEX IF NOT EXISTS ix_crm_phone_search ON crm.customer_phones(owner_id,phone_normalized);
CREATE TABLE IF NOT EXISTS crm.consultations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), owner_id UUID NOT NULL, customer_id UUID NOT NULL,
 content TEXT NOT NULL CHECK(length(trim(content))>0), consulted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT fk_crm_consultation_customer_owner FOREIGN KEY(customer_id,owner_id)
   REFERENCES crm.customers(id,owner_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_crm_consultations_customer_date ON crm.consultations(owner_id,customer_id,consulted_at DESC);
-- Grant CRM runtime access only if the role exists.
DO $
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gfc_app') THEN
  EXECUTE 'GRANT USAGE ON SCHEMA crm TO gfc_app';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA crm TO gfc_app';
 END IF;
END $;
COMMIT;
