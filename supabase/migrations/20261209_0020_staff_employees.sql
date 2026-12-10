-- ============================================================================
-- Migración 0020: empleados y roles del panel
-- ============================================================================
-- Objetivos:
--   - profiles.role admite 'employee' además de 'customer' y 'admin'.
--   - Datos personales opcionales y usuario/contraseña para empleados.
--   - Máximo 5 empleados, incluso si están desactivados.
--   - El rol 'employee' SOLO puede asignarse desde app_metadata confiable
--     (service_role / Supabase Admin API), nunca desde el signup público.
--
-- No elimina ni modifica datos existentes. Idempotente.
-- Depende de: 0001, 0003, 0006, 0011.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Columnas opcionales del perfil
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists username text,
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists document text,
  add column if not exists is_active boolean not null default true,
  add column if not exists last_login_at timestamptz,
  add column if not exists created_by uuid,
  add column if not exists session_version integer not null default 1;

-- El nombre de usuario es único sin distinguir mayúsculas/minúsculas.
create unique index if not exists profiles_username_unique
  on public.profiles (lower(username))
  where username is not null;

create index if not exists profiles_role_active_idx
  on public.profiles (role, is_active);

-- ---------------------------------------------------------------------------
-- 2. Relajar el CHECK del rol para incluir employee
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('customer', 'admin', 'employee'));

-- ---------------------------------------------------------------------------
-- 3. handle_new_user: rol confiable desde app_metadata
-- ---------------------------------------------------------------------------
-- app_metadata solo lo puede escribir el servidor (service_role / Admin API).
-- Un signup público no puede inyectar role=employee ni role=admin.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_app_meta jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  v_role text := 'customer';
  v_full_name text;
  v_first_name text;
  v_last_name text;
  v_phone text;
  v_username text;
begin
  if v_app_meta->>'role' = 'employee' then
    v_role := 'employee';
  end if;

  v_first_name := nullif(trim(coalesce(v_meta->>'first_name', '')), '');
  v_last_name := nullif(trim(coalesce(v_meta->>'last_name', v_meta->>'lastName', '')), '');

  v_full_name := coalesce(
    nullif(trim(coalesce(v_meta->>'full_name', '')), ''),
    nullif(trim(coalesce(v_meta->>'name', '') || ' ' || coalesce(v_meta->>'lastName', '')), ''),
    nullif(trim(coalesce(v_first_name, '') || ' ' || coalesce(v_last_name, '')), ''),
    nullif(trim(coalesce(v_meta->>'given_name', '') || ' ' || coalesce(v_meta->>'family_name', '')), ''),
    nullif(trim(coalesce(v_meta->>'name', '')), '')
  );

  v_phone := coalesce(
    nullif(trim(coalesce(v_meta->>'phone', '')), ''),
    nullif(trim(coalesce(v_meta->>'phone_number', '')), '')
  );

  if v_role = 'employee' then
    v_username := nullif(lower(trim(coalesce(v_meta->>'username', ''))), '');
    -- Fallback técnico: nunca se muestra como email al empleado.
    if v_username is null then
      v_username := lower(split_part(coalesce(new.email, ''), '@', 1));
    end if;
  end if;

  insert into public.profiles
    (id, role, full_name, phone, username, first_name, last_name,
     is_active, created_at, updated_at)
  values
    (new.id, v_role, v_full_name, v_phone, v_username,
     v_first_name, v_last_name, true, now(), now())
  on conflict (id) do update
    set full_name = coalesce(excluded.full_name, public.profiles.full_name),
        phone = coalesce(excluded.phone, public.profiles.phone),
        username = coalesce(public.profiles.username, excluded.username),
        first_name = coalesce(public.profiles.first_name, excluded.first_name),
        last_name = coalesce(public.profiles.last_name, excluded.last_name),
        updated_at = now();

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Crea public.profiles al registrarse un usuario. El rol employee solo se toma de app_metadata (servidor).';

-- ---------------------------------------------------------------------------
-- 4. Límite duro de 5 empleados
-- ---------------------------------------------------------------------------
create or replace function public.profiles_max_employees()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if new.role <> 'employee' then
    return new;
  end if;

  -- Un UPDATE de un empleado que sigue siendo empleado no consume otro cupo.
  if tg_op = 'UPDATE' and old.role = 'employee' then
    return new;
  end if;

  perform pg_advisory_xact_lock(782341);
  select count(*) into v_count
    from public.profiles
   where role = 'employee';

  if v_count >= 5 then
    raise exception 'EMPLOYEE_LIMIT_REACHED'
      using hint = 'El máximo es 5 empleados. Desactivá o eliminá uno antes de crear otro.';
  end if;

  return new;
end;
$$;

revoke all on function public.profiles_max_employees() from public, anon, authenticated;

drop trigger if exists profiles_max_employees on public.profiles;
create trigger profiles_max_employees
  before insert or update of role on public.profiles
  for each row execute function public.profiles_max_employees();

-- ---------------------------------------------------------------------------
-- 5. Grants y recarga de PostgREST
-- ---------------------------------------------------------------------------
grant select, update on public.profiles to service_role;

notify pgrst, 'reload schema';

commit;
