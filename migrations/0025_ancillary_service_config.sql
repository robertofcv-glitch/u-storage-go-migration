-- Additive, idempotent, separately approved rollout only.
-- Never classify existing rows by translated labels or promote sample prices.
BEGIN;
CREATE TABLE IF NOT EXISTS ancillary_service_config (
  id text PRIMARY KEY, identity text NOT NULL UNIQUE, configuration jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1, updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
WITH defaults(id, identity, flag, en, es, position) AS (VALUES
 ('ancillary-insurance','insurance','needsInsurance','Insurance','Seguro',0),
 ('ancillary-boxes','boxes','needsBox','Boxes','Cajas',1),
 ('ancillary-packing','packing','needsPacking','Packing','Empaque',2),
 ('ancillary-unpacking','unpacking','needsUnpacking','Unpacking','Desempaque',3)
), inserted AS (
 INSERT INTO add_ons(id,name,name_es,description,description_es,active)
 SELECT id,en,es,'Price confirmed during review','Precio confirmado durante la revisión',true FROM defaults
 ON CONFLICT (id) DO NOTHING
)
INSERT INTO ancillary_service_config(id,identity,configuration)
SELECT id,identity,jsonb_build_object('identity',identity,'name',en,'nameEs',es,
 'description','Price confirmed during review','descriptionEs','Precio confirmado durante la revisión',
 'active',true,'customerVisible',true,'sortOrder',position,'pricingMode','review',
 'currency','MXN','fixedAmount',null,'legacyFlag',flag) FROM defaults
ON CONFLICT DO NOTHING;
COMMIT;
