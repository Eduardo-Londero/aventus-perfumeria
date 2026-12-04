-- ============================================================================
-- Migración 0015: proteger los costos de adquisición (datos internos)
-- ============================================================================
-- `products.cost_cents` y `order_items.cost_cents` son información sensible
-- del negocio. Los grants de 0002 daban SELECT de TABLA COMPLETA a
-- anon/authenticated, así que cualquiera podía pedir esas columnas por
-- PostgREST aunque la interfaz no las mostrara.
--
-- Esta migración:
--   1. revoca el SELECT de tabla sobre products para anon/authenticated y
--      vuelve a conceder SELECT POR COLUMNA, excepto cost_cents;
--   2. hace lo mismo sobre order_items para authenticated (anon no tiene
--      SELECT ahí), excepto cost_cents;
--   3. service_role conserva el SELECT de tabla (dashboard y RPC).
--
-- IMPORTANTE: si en el futuro se agrega una columna pública a products o
-- order_items, hay que incluirla en el grant por columna (o volver a correr
-- este bloque). `SELECT *` ya no funciona para anon/authenticated sobre
-- products; la app pública usa listas explícitas.
-- ============================================================================

do $$
declare
  col text;
begin
  -- products: catálogo público (anon + authenticated).
  revoke select on public.products from anon, authenticated;
  for col in
    select c.column_name
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = 'products'
       and c.column_name <> 'cost_cents'
     order by c.ordinal_position
  loop
    execute format(
      'grant select (%I) on public.products to anon, authenticated',
      col
    );
  end loop;

  -- order_items: solo el dueño del pedido (authenticated) puede leer.
  revoke select on public.order_items from authenticated;
  for col in
    select c.column_name
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = 'order_items'
       and c.column_name <> 'cost_cents'
     order by c.ordinal_position
  loop
    execute format(
      'grant select (%I) on public.order_items to authenticated',
      col
    );
  end loop;
end $$;

-- PostgREST cachea el esquema/privilegios; forzar recarga para que tome los
-- grants por columna sin esperar al próximo reinicio.
notify pgrst, 'reload schema';
