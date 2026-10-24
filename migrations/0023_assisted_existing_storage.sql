-- Additive only. Apply through the approved schema rollout before releasing
-- assisted existing-unit assessment. Do not repurpose suggested/selected area.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS storage_existing_area_m2 numeric;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS storage_existing_height_m numeric;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'quotes'::regclass AND conname = 'quotes_existing_area_positive') THEN
    ALTER TABLE quotes ADD CONSTRAINT quotes_existing_area_positive
      CHECK (storage_existing_area_m2 IS NULL OR
        (storage_existing_area_m2 > 0 AND storage_existing_area_m2 < 'Infinity'::numeric));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'quotes'::regclass AND conname = 'quotes_existing_height_positive') THEN
    ALTER TABLE quotes ADD CONSTRAINT quotes_existing_height_positive
      CHECK (storage_existing_height_m IS NULL OR
        (storage_existing_height_m > 0 AND storage_existing_height_m < 'Infinity'::numeric));
  END IF;
END $$;
