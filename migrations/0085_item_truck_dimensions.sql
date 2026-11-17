-- Item and truck dimensions (metres). Reviewed, repeat-safe and additive.
-- Adds nullable columns if missing and fills suggested estimates only on rows
-- that were never prepared (dimensions_source IS NULL). Administrator-entered or
-- deliberately cleared values are never overwritten on repeat. Quotes, saved
-- estimates, sent offers, assignments and partner vehicles are not touched.
ALTER TABLE inventory_categories ADD COLUMN IF NOT EXISTS est_length_m numeric(5,2);
ALTER TABLE inventory_categories ADD COLUMN IF NOT EXISTS est_width_m numeric(5,2);
ALTER TABLE inventory_categories ADD COLUMN IF NOT EXISTS est_height_m numeric(5,2);
ALTER TABLE inventory_categories ADD COLUMN IF NOT EXISTS must_stay_upright boolean;
ALTER TABLE inventory_categories ADD COLUMN IF NOT EXISTS dimensions_source text;
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS cargo_length_m numeric(5,2);
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS cargo_width_m numeric(5,2);
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS cargo_height_m numeric(5,2);
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS door_width_m numeric(5,2);
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS door_height_m numeric(5,2);
ALTER TABLE truck_types ADD COLUMN IF NOT EXISTS dimensions_source text;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS measured_length_m numeric(5,2);
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS measured_width_m numeric(5,2);
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS measured_height_m numeric(5,2);

UPDATE inventory_categories c SET
  est_length_m = COALESCE(c.est_length_m, s.l),
  est_width_m = COALESCE(c.est_width_m, s.w),
  est_height_m = COALESCE(c.est_height_m, s.h),
  must_stay_upright = COALESCE(c.must_stay_upright, s.upright),
  dimensions_source = 'suggested'
FROM (VALUES
  ('sofas_large', 3.00, 1.00, 0.90, false),
  ('sofas_medium', 2.20, 0.95, 0.90, false),
  ('beds_large', 2.00, 1.95, 0.35, false),
  ('beds_medium', 2.00, 1.55, 0.35, false),
  ('beds_small', 1.95, 1.00, 0.30, false),
  ('tables', 1.80, 0.90, 0.76, false),
  ('storage', 1.20, 0.60, 2.00, false),
  ('appliances_large', 0.90, 0.80, 1.80, true),
  ('outdoor', 1.50, 0.90, 1.00, false),
  ('exercise', 2.00, 0.90, 1.40, false),
  ('tv_grande', 1.70, 0.20, 1.05, true)
) AS s(key, l, w, h, upright)
WHERE c.key = s.key AND c.dimensions_source IS NULL;

UPDATE truck_types t SET
  cargo_length_m = COALESCE(t.cargo_length_m, s.l),
  cargo_width_m = COALESCE(t.cargo_width_m, s.w),
  cargo_height_m = COALESCE(t.cargo_height_m, s.h),
  door_width_m = COALESCE(t.door_width_m, s.dw),
  door_height_m = COALESCE(t.door_height_m, s.dh),
  dimensions_source = 'suggested'
FROM (VALUES
  ('0.75 Ton', 2.40, 1.60, 1.50, NULL::numeric, NULL::numeric),
  ('1.5 Ton', 3.00, 1.80, 1.90, NULL::numeric, NULL::numeric),
  ('2.5 Ton', 3.60, 2.00, 2.00, NULL::numeric, NULL::numeric),
  ('3.5 Ton', 4.20, 2.10, 2.20, NULL::numeric, NULL::numeric),
  ('5 Ton', 5.00, 2.30, 2.30, NULL::numeric, NULL::numeric),
  ('10 Ton', 7.20, 2.40, 2.60, NULL::numeric, NULL::numeric)
) AS s(name, l, w, h, dw, dh)
WHERE t.name = s.name AND t.dimensions_source IS NULL;
