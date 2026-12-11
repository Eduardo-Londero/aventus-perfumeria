-- ============================================================================
-- Migración 0027: persistencia de envíos en store_settings
-- ============================================================================
-- Antes, el panel sólo guardaba envío gratis + costo en localStorage y
-- create_order_atomic usaba umbrales hardcodeados.
--
-- shipping_free_threshold = pesos, envío gratis desde.
-- shipping_default_cost   = pesos, costo de envío.
-- Valores por defecto si faltan: 200.000 / 2.500.
-- No hay secretos. No hay pagos. No se eliminan datos.
--
-- Patch aditivo sin reescribir el resto de `create_order_atomic`:
--   1. `pg_get_functiondef()` obtiene la versión actual correcta;
--   2. inserta lecturas de `store_settings` inmediatamente después de `begin`;
--   3. recrea la función sólo si todavía no tiene `shipping_free_threshold`.
-- Idempotente.
-- ============================================================================

begin;

insert into public.store_settings (key, value)
values
  ('shipping_free_threshold', '200000'::jsonb),
  ('shipping_default_cost', '2500'::jsonb)
on conflict (key) do nothing;

do $migration$
declare
  v_def text;
  v_patched text;
  v_settings text;
begin
  select pg_get_functiondef(oid)
    into v_def
    from pg_proc
   where proname = 'create_order_atomic'
     and pronamespace = 'public'::regnamespace;

  if v_def is null then
    raise exception 'create_order_atomic no existe; aplicar migración 0004 primero.';
  end if;

  if v_def not like '%shipping_free_threshold%' then
    v_settings := $set$
  -- Envío configurable en `store_settings` (valores en PESOS).
  -- Defaults iniciales: envío gratis desde $200.000; envío $2.500.
  select round((s.value #>> '{}')::numeric * 100)::bigint
    into v_free_threshold
    from public.store_settings s
   where s.key = 'shipping_free_threshold'
     and s.value is not null
     and nullif(s.value #>> '{}', '') is not null;
  v_free_threshold := coalesce(v_free_threshold, 20000000);

  select round((s.value #>> '{}')::numeric * 100)::bigint
    into v_shipping_cost
    from public.store_settings s
   where s.key = 'shipping_default_cost'
     and s.value is not null
     and nullif(s.value #>> '{}', '') is not null;
  v_shipping_cost := coalesce(v_shipping_cost, 250000);

$set$;

    v_patched := replace(v_def, E'\nbegin\n', E'\nbegin\n' || v_settings);
    if v_patched = v_def then
      raise exception 'No se pudo insertar lectura de envío en create_order_atomic.';
    end if;

    execute v_patched;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';

commit;
