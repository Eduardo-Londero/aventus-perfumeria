-- ============================================================================
-- Migración 0019: umbral de stock bajo configurable
-- ============================================================================
-- `store_settings` es key/jsonb. `low_stock_threshold` controla `getAlerts`,
-- `getKpis` y `/admin/productos?stock=low`. Default 5 si falta la fila.
insert into public.store_settings (key, value)
values ('low_stock_threshold', '5'::jsonb)
on conflict (key) do nothing;

notify pgrst, 'reload schema';
