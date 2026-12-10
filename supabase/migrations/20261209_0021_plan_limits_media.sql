-- ============================================================================
-- Migración 0021: límites de plan, fotos y clientes
-- ============================================================================
-- Objetivos:
--   - Planes 5k / 10k / 15k sin cobros: solo límites.
--   - Límite duro de clientes (5000 en el plan inicial).
--   - Registro de medios y reserva atómica de cupo de fotos (5000 inicial).
--   - El cupo de fotos incluye imágenes ya existentes en Storage.
--
-- No elimina datos. Idempotente.
-- Depende de: 0001, 0002, 0003, 0006, 0011, 0015.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Planes (sin integración de pagos)
-- ---------------------------------------------------------------------------
create table if not exists public.plan_limits (
  plan_code text primary key,
  name text not null,
  photo_limit integer not null check (photo_limit > 0),
  customer_limit integer not null check (customer_limit > 0),
  created_at timestamptz not null default now()
);

insert into public.plan_limits (plan_code, name, photo_limit, customer_limit)
values
  ('inicial', 'Inicial', 5000, 5000),
  ('10k', '10k', 10000, 10000),
  ('15k', '15k', 15000, 15000)
on conflict (plan_code) do nothing;

insert into public.store_settings (key, value)
values ('active_plan', '"inicial"'::jsonb)
on conflict (key) do nothing;

alter table public.plan_limits enable row level security;
revoke all on public.plan_limits from public, anon, authenticated;
grant select, insert, update, delete on public.plan_limits to service_role;

drop policy if exists "plan_limits_service_all" on public.plan_limits;
create policy "plan_limits_service_all"
  on public.plan_limits for all
  to service_role
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------
-- 2. Cupo de fotos
-- ---------------------------------------------------------------------------
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null unique,
  public_url text,
  status text not null default 'active'
    check (status in ('reserved', 'active')),
  metadata jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create index if not exists media_assets_status_created_idx
  on public.media_assets (status, created_at desc);

alter table public.media_assets enable row level security;
revoke all on public.media_assets from public, anon, authenticated;
grant select, insert, update, delete on public.media_assets to service_role;

drop policy if exists "media_assets_service_all" on public.media_assets;
create policy "media_assets_service_all"
  on public.media_assets for all
  to service_role
  using (true)
  with check (true);

-- Contabilizar fotos ya existentes. No cuenta URLs externas: solo objetos
-- realmente almacenados en el bucket oficial.
insert into public.media_assets (storage_path, public_url, status, created_at)
select o.name, null, 'active', coalesce(o.created_at, now())
  from storage.objects o
 where o.bucket_id = 'imagenes'
on conflict (storage_path) do nothing;

-- Plan vigente. El valor se guarda como string JSON en store_settings.
create or replace function public.current_plan_code()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    nullif((select s.value #>> '{}' from public.store_settings s where s.key = 'active_plan'), ''),
    'inicial'
  );
$$;

revoke all on function public.current_plan_code() from public, anon, authenticated;
grant execute on function public.current_plan_code() to service_role;

-- Reserva atómica de un cupo antes de procesar/subir el archivo. Si la subida
-- falla, la ruta llama a release_media_asset para liberar el cupo.
create or replace function public.reserve_media_slot(p_created_by text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_limit integer;
  v_count integer;
  v_plan text := public.current_plan_code();
begin
  perform pg_advisory_xact_lock(782342);

  -- Reservas abandonadas por más de una hora no consumen cupo.
  delete from public.media_assets
   where status = 'reserved'
     and created_at < now() - interval '1 hour';

  select photo_limit into v_limit
    from public.plan_limits
   where plan_code = v_plan;

  v_limit := coalesce(v_limit, 5000);

  select count(*) into v_count
    from public.media_assets
   where status in ('reserved', 'active');

  if v_count >= v_limit then
    raise exception 'PHOTO_LIMIT_REACHED'
      using hint = 'Se alcanzó el límite de fotos del plan actual.';
  end if;

  insert into public.media_assets (storage_path, status, created_by)
  values ('pending/' || gen_random_uuid()::text, 'reserved', p_created_by)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.reserve_media_slot(text) from public, anon, authenticated;
grant execute on function public.reserve_media_slot(text) to service_role;

create or replace function public.confirm_media_asset(
  p_id uuid,
  p_storage_path text,
  p_public_url text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.media_assets
     set storage_path = p_storage_path,
         public_url = p_public_url,
         status = 'active',
         metadata = coalesce(p_metadata, '{}'::jsonb),
         confirmed_at = now()
   where id = p_id
     and status = 'reserved';

  if not found then
    raise exception 'MEDIA_RESERVATION_NOT_FOUND'
      using hint = 'La reserva de la foto no existe o ya fue confirmada.';
  end if;
end;
$$;

revoke all on function public.confirm_media_asset(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_media_asset(uuid, text, text, jsonb) to service_role;

create or replace function public.release_media_asset(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.media_assets
   where id = p_id
     and status = 'reserved';
$$;

revoke all on function public.release_media_asset(uuid) from public, anon, authenticated;
grant execute on function public.release_media_asset(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Límite duro de clientes
-- ---------------------------------------------------------------------------
create or replace function public.profiles_max_customers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_count integer;
  v_plan text := public.current_plan_code();
begin
  if new.role <> 'customer' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.role = 'customer' then
    return new;
  end if;

  perform pg_advisory_xact_lock(782343);

  select customer_limit into v_limit
    from public.plan_limits
   where plan_code = v_plan;

  v_limit := coalesce(v_limit, 5000);

  select count(*) into v_count
    from public.profiles
   where role = 'customer';

  if v_count >= v_limit then
    raise exception 'CUSTOMER_LIMIT_REACHED'
      using hint = 'Se alcanzó el límite de clientes del plan actual.';
  end if;

  return new;
end;
$$;

revoke all on function public.profiles_max_customers() from public, anon, authenticated;

drop trigger if exists profiles_max_customers on public.profiles;
create trigger profiles_max_customers
  before insert or update of role on public.profiles
  for each row execute function public.profiles_max_customers();

notify pgrst, 'reload schema';

commit;
