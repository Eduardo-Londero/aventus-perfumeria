-- ============================================================================
-- Migración 0026: corregir product_cost_history trigger INSERT
-- ============================================================================
-- `products_cost_history_sync` en 0018 se registró BEFORE INSERT. En
-- PostgreSQL un BEFORE INSERT no puede insertar `product_cost_history` con FK
-- a `products.id`, porque la fila de products todavía no existe.
--
-- Resultado: crear producto con `cost_cents` no-null violaba
-- `product_cost_history_product_id_fkey`.
--
-- Corrección: AFTER INSERT OR UPDATE OF cost_cents. No mueve ni duplica datos;
-- la siembra de 0018 ya está hecha. Idempotente.
-- ============================================================================

begin;

drop trigger if exists products_cost_history_sync on public.products;

create trigger products_cost_history_sync
  after insert or update of cost_cents on public.products
  for each row execute function public.products_cost_history_sync();

notify pgrst, 'reload schema';

commit;
