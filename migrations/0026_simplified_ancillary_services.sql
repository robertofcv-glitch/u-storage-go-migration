-- Run only with approval for the exact target, after 0025.
-- Known legacy IDs only. No label matching, prices or historical quote writes.
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('ancillary-catalog',0));
UPDATE ancillary_service_config
SET configuration = configuration || '{"active":false,"customerVisible":false,"retired":true}'::jsonb,
    version=version+1, updated_at=now()
WHERE id IN ('ancillary-packing','ancillary-unpacking')
  AND configuration->>'retired' IS DISTINCT FROM 'true';
UPDATE add_ons SET active=false WHERE id IN ('ancillary-packing','ancillary-unpacking');

-- Preserve any already-authorized pricing and availability for insurance/boxes.
UPDATE ancillary_service_config
SET configuration=configuration || '{"name":"Additional insurance","nameEs":"Seguro adicional"}'::jsonb,
    version=version+1, updated_at=now()
WHERE id='ancillary-insurance' AND configuration->>'nameEs'='Seguro'
  AND configuration->>'name'='Insurance';

WITH defaults(id,identity,en,es,position) AS (VALUES
 ('ancillary-disassembly-packing','disassembly-packing','Disassembly and packing service','Servicio de desarmado y empaque',2),
 ('ancillary-arranging','arranging','Arranging service','Servicio de Acomodo',3)
), inserted AS (
 INSERT INTO add_ons(id,name,name_es,description,description_es,active)
 SELECT id,en,es,'','',true FROM defaults ON CONFLICT (id) DO NOTHING
)
INSERT INTO ancillary_service_config(id,identity,configuration)
SELECT id,identity,jsonb_build_object('identity',identity,'name',en,'nameEs',es,
 'description','','descriptionEs','','active',true,'customerVisible',true,'sortOrder',position,
 'pricingMode','review','currency','MXN','fixedAmount',null,'legacyFlag',null)
FROM defaults ON CONFLICT DO NOTHING;

-- Item names only: no sample charges. Do not alter an existing item catalog.
UPDATE ancillary_service_config
SET configuration=configuration || '{"items":[
 {"id":"small","name":"Small","nameEs":"Chica","unitPrice":null,"active":true},
 {"id":"medium","name":"Medium","nameEs":"Mediana","unitPrice":null,"active":true},
 {"id":"large","name":"Large","nameEs":"Grande","unitPrice":null,"active":true}
]}'::jsonb, version=version+1, updated_at=now()
WHERE id='ancillary-boxes' AND NOT configuration ? 'items';
COMMIT;
