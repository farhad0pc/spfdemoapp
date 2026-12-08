-- =============================================================================
-- Milestone v3.0.9 — GBP (£) Database Baseline & Official FX Calibration
-- Additively introduces base_cost_gbp, valued_unit_price_gbp, fx_rate_to_gbp,
-- and fx_source on public.inventory_catalog without dropping legacy *_eur cols.
-- =============================================================================

BEGIN;

ALTER TABLE public.inventory_catalog
  ADD COLUMN IF NOT EXISTS base_cost_gbp NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS valued_unit_price_gbp NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS fx_rate_to_gbp NUMERIC(14, 6),
  ADD COLUMN IF NOT EXISTS fx_source TEXT;

-- Non-destructive official FX calibration backfill (ECB / Frankfurter reference parity):
-- 1 GBP = 1.17 EUR (0.854701), 1.27 USD (0.787402), 44.50 TRY (0.022472)
UPDATE public.inventory_catalog
SET
  fx_rate_to_gbp = CASE
    WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'GBP' THEN 1.000000
    WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'USD' THEN 0.787402
    WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'TRY' THEN 0.022472
    WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'EUR' THEN 0.854701
    ELSE 0.854701
  END,
  base_cost_gbp = ROUND(
    CASE
      WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'GBP' THEN source_unit_price
      WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'USD' THEN source_unit_price * 0.787402
      WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'TRY' THEN source_unit_price * 0.022472
      WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'EUR' THEN source_unit_price * 0.854701
      ELSE COALESCE(base_cost_eur, 0) * 0.854701
    END,
    4
  ),
  valued_unit_price_gbp = ROUND(
    (
      CASE
        WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'GBP' THEN source_unit_price
        WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'USD' THEN source_unit_price * 0.787402
        WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'TRY' THEN source_unit_price * 0.022472
        WHEN source_unit_price IS NOT NULL AND source_unit_price > 0 AND UPPER(TRIM(COALESCE(source_currency, ''))) = 'EUR' THEN source_unit_price * 0.854701
        ELSE COALESCE(base_cost_eur, 0) * 0.854701
      END
    ) * (1 + COALESCE(commercial_markup_pct, 30) / 100.0),
    4
  ),
  fx_source = 'ECB / Frankfurter Official Reference (v3.0.9)'
WHERE base_cost_gbp IS NULL OR valued_unit_price_gbp IS NULL;

COMMIT;
