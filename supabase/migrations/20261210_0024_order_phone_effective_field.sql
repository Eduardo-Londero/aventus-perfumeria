-- ============================================================================
-- Migración 0024: cerrar la validación de teléfono también en el campo efectivo
-- ============================================================================
-- Diagnóstico verificado contra `create_order_atomic`:
--   - La RPC pública verifica que `customer.phone` no esté vacío.
--   - Pero inserta `ship_recipient_phone`, no `customer_phone`.
--   - `customer_phone` permite NULL para pedidos históricos.
--
-- La migración 0022 agregó `orders_customer_phone_format`, pero el campo que
-- realmente recibe el teléfono por la RPC web no tenía CHECK. Aquí se exige,
-- SOLO PARA PEDIDOS NUEVOS, que `ship_recipient_phone` esté presente y tenga
-- un formato telefónico razonable. No se modifican pedidos históricos.
--
-- También se sincroniza `customer_phone` desde `ship_recipient_phone` si no
-- viene informado, para que el admin vea el mismo teléfono. No se inventan
-- datos: la fuente es el `customer.phone` que la RPC ya exige recibir.
-- ============================================================================

begin;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.orders'::regclass
       and conname = 'orders_ship_recipient_phone_format'
  ) then
    alter table public.orders
      add constraint orders_ship_recipient_phone_format
      check (
        ship_recipient_phone is not null
        and ship_recipient_phone ~ '^[+]?[0-9\s().-]+$'
        and length(regexp_replace(ship_recipient_phone, '[^0-9]', '', 'g')) between 6 and 20
      ) not valid; -- no revalidar históricos
  end if;
end $$;

-- NOT VALID protege los pedidos NUEVOS sin bloquear históricos en producción.
-- (VALIDATE CONSTRAINT se puede correr aparte si se limpia el histórico.)

create or replace function public.sync_order_customer_phone()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.customer_phone is null or new.customer_phone = '' then
    new.customer_phone := new.ship_recipient_phone;
  end if;
  if new.customer_name is null or new.customer_name = '' then
    new.customer_name := new.ship_recipient_name;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_order_customer_phone() from public, anon, authenticated;

drop trigger if exists orders_sync_customer_phone on public.orders;
create trigger orders_sync_customer_phone
  before insert on public.orders
  for each row execute function public.sync_order_customer_phone();

notify pgrst, 'reload schema';

commit;
