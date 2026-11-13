-- Publish may have added the nullable bridge column before this ordered repair.
-- Only legacy rows have NULL: new application tariffs always write false.
ALTER TABLE city_truck_pricing ADD COLUMN IF NOT EXISTS quoting_enabled boolean;
UPDATE city_truck_pricing SET quoting_enabled = true WHERE quoting_enabled IS NULL;
ALTER TABLE city_truck_pricing ALTER COLUMN quoting_enabled SET DEFAULT false;
