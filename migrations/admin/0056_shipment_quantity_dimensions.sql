-- Quantity and Gross Dimensions on shipments (Em, 2026-12-19). Shown in the
-- customer status updates only; pricing stays on CBM and weight.
ALTER TABLE shipments ADD COLUMN package_quantity INTEGER CHECK(package_quantity IS NULL OR package_quantity BETWEEN 1 AND 100000);
ALTER TABLE shipments ADD COLUMN gross_dimensions TEXT CHECK(gross_dimensions IS NULL OR length(gross_dimensions) <= 120);
