-- ============================================================================
-- Migración 0022: teléfono obligatorio, auditoría global y snapshot de costo
-- ============================================================================
-- Objetivos:
--   - Rechazar pedidos con teléfono vacío o inválido en la base (defensa final).
--   - Ampliar audit_log para registrar módulo, actor, antes/después y metadata.
--   - Garantizar que order_items.cost_cents sea un snapshot al insertar, incluso
--     en pedidos manuales o ediciones de ítems.
--
-- No elimina datos existentes. Idempotente.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Teléfono de pedido: al menos 6 dígitos y como máximo 20
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conrelid = 'public.orders'::regclass
       and conname = 'orders_customer_phone_format'
  ) then
    alter table public.orders
      add constraint orders_customer_phone_format
      check (
        customer_phone is null
        or length(regexp_replace(customer_phone, '[^0-9]', '', 'g')) between 6 and 20
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Auditoría global
-- ---------------------------------------------------------------------------
alter table public.audit_log
  add column if not exists actor_id uuid,
  add column if not exists actor_name text,
  add column if not exists actor_role text,
  add column if not exists module text,
  add column if not exists description text,
  add column if not exists order_number text,
  add column if not exists user_agent text,
  add column if not exists metadata jsonb;

create index if not exists audit_log_created_at_idx
  on public.audit_log (created_at desc);
create index if not exists audit_log_actor_created_idx
  on public.audit_log (actor, created_at desc);
create index if not exists audit_log_entity_idx
  on public.audit_log (entity, entity_id, created_at desc);
create index if not exists audit_log_module_idx
  on public.audit_log (module, created_at desc);

comment on column public.audit_log.actor_id is
  'UUID del perfil admin/employee que realizó la acción, si aplica.';
comment on column public.audit_log.actor_role is
  'Rol efectivo al momento de la acción: admin o employee.';
comment on column public.audit_log.before_data is
  'Estado anterior saneado (sin secretos).';
comment on column public.audit_log.after_data is
  'Estado posterior saneado (sin secretos).';

-- ---------------------------------------------------------------------------
-- 3. Snapshot de costo al insertar ítems de pedido
-- ---------------------------------------------------------------------------
create or replace function public.fill_order_item_cost_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.cost_cents is null then
    select p.cost_cents
      into new.cost_cents
      from public.products p
     where p.id = new.product_id;
  end if;
  return new;
end;
$$;

revoke all on function public.fill_order_item_cost_snapshot() from public, anon, authenticated;

drop trigger if exists order_items_cost_snapshot on public.order_items;
create trigger order_items_cost_snapshot
  before insert on public.order_items
  for each row execute function public.fill_order_item_cost_snapshot();

notify pgrst, 'reload schema';

commit;
