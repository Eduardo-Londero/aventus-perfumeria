-- ============================================================================
-- Migración 0018: historial de costos de adquisición por producto
-- ============================================================================
-- Contexto:
--   - 0010 agregó `products.cost_cents` y `order_items.cost_cents`.
--   - 0014 hace `order_items.cost_cents` = snapshot del costo AL MOMENTO DE LA VENTA.
--
-- `products.cost_cents` es el costo vigente actual. Si cambia el costo de
-- reposición, hoy se pierde el valor anterior. Esta migración NO reemplaza el
-- snapshot por pedido (`order_items.cost_cents`); agrega historial para el
-- producto, sin tocar datos históricos existentes.
--
--   product_cost_history:
--     product_id      → products.id
--     cost_cents      bigint >= 0
--     effective_from  inicio de vigencia
--     effective_to    fin de vigencia (NULL = vigente)
--     source/note     trazabilidad
--
-- Se siembra con el `products.cost_cents` actual (sin inventar valores).
-- Un trigger `BEFORE INSERT OR UPDATE OF cost_cents` mantiene el historial.
-- `product_cost_at(product_id, at)` devuelve el costo vigente en una fecha.
--
-- Seguridad/RLS:
--   - NO es público (`anon` no tiene acceso).
--   - `service_role` completo.
--   - `authenticated` solo `is_admin()`.
-- ============================================================================

create table if not exists public.product_cost_history (
  id uuid primary key default gen_random_uuid(),
  product_id text not null references public.products(id) on delete cascade,
  cost_cents bigint not null check (cost_cents >= 0),
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  source text,
  note text,
  created_at timestamptz not null default now(),
  created_by text
);

create index if not exists idx_product_cost_history_product_from
  on public.product_cost_history (product_id, effective_from desc);
create index if not exists idx_product_cost_history_open
  on public.product_cost_history (product_id)
  where effective_to is null;

-- Sembrar costo vigente actual, sin inventar histórico.
insert into public.product_cost_history (product_id, cost_cents, effective_from, source)
select p.id,
       p.cost_cents,
       coalesce(p.created_at, now()),
       'migration_0018'
  from public.products p
 where p.cost_cents is not null
   and not exists (
     select 1
       from public.product_cost_history h
      where h.product_id = p.id
        and h.cost_cents = p.cost_cents
        and h.effective_to is null
   );

-- Función de sincronización del historial.
create or replace function public.products_cost_history_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.cost_cents is not null then
      insert into public.product_cost_history
        (product_id, cost_cents, effective_from, source)
      values (new.id, new.cost_cents, coalesce(new.created_at, now()), 'products.cost_cents');
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.cost_cents is distinct from new.cost_cents then
      update public.product_cost_history
         set effective_to = now()
       where product_id = old.id
         and effective_to is null;

      if new.cost_cents is not null then
        insert into public.product_cost_history
          (product_id, cost_cents, effective_from, source)
        values (new.id, new.cost_cents, now(), 'products.cost_cents');
      end if;
    end if;
    return new;
  end if;

  return null;
end;
$$;

drop trigger if exists products_cost_history_sync on public.products;
create trigger products_cost_history_sync
before insert or update of cost_cents on public.products
for each row execute function public.products_cost_history_sync();

-- Costo vigente en una fecha.
create or replace function public.product_cost_at(p_product_id text, p_at timestamptz)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select h.cost_cents
    from public.product_cost_history h
   where h.product_id = p_product_id
     and h.effective_from <= p_at
     and (h.effective_to is null or h.effective_to > p_at)
   order by h.effective_from desc
   limit 1;
$$;

-- RLS.
alter table public.product_cost_history enable row level security;

drop policy if exists "product_cost_history_admin_select" on public.product_cost_history;
drop policy if exists "product_cost_history_admin_insert" on public.product_cost_history;
drop policy if exists "product_cost_history_admin_update" on public.product_cost_history;
drop policy if exists "product_cost_history_admin_delete" on public.product_cost_history;
drop policy if exists "product_cost_history_service_all" on public.product_cost_history;

create policy "product_cost_history_admin_select"
  on public.product_cost_history for select
  to authenticated
  using (public.is_admin());

create policy "product_cost_history_admin_insert"
  on public.product_cost_history for insert
  to authenticated
  with check (public.is_admin());

create policy "product_cost_history_admin_update"
  on public.product_cost_history for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "product_cost_history_admin_delete"
  on public.product_cost_history for delete
  to authenticated
  using (public.is_admin());

create policy "product_cost_history_service_all"
  on public.product_cost_history for all
  to service_role
  using (true)
  with check (true);

-- Grants. NO anon.
revoke all on public.product_cost_history from public, anon;
grant select, insert, update, delete on public.product_cost_history to authenticated, service_role;

revoke all on function public.products_cost_history_sync() from public, anon;
revoke all on function public.product_cost_at(text, timestamptz) from public, anon;
grant execute on function public.product_cost_at(text, timestamptz) to authenticated, service_role;

notify pgrst, 'reload schema';
