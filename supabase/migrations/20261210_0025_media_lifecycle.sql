-- ============================================================================
-- Migración 0025: ciclo de vida de medios - conteo de referencias por URL
-- ============================================================================
-- `media_assets` cuenta cada archivo subido una sola vez. Cuando se elimina o
-- reemplaza una referencia, el servidor pregunta si OTRA entidad sigue usando
-- la misma URL antes de borrar el objeto de Storage y liberar `media_assets`.
--
-- No borra ninguna URL ni archivo. Idempotente.
-- ============================================================================

begin;

create or replace function public.media_url_in_use(p_url text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_url is null or trim(p_url) = '' then
    return true; -- ante duda no se borra
  end if;

  if exists (
    select 1 from public.products p
     where p.images @> array[p_url]
  ) then return true; end if;

  if exists (select 1 from public.categories c where c.image_url = p_url) then return true; end if;
  if exists (select 1 from public.brands b where b.image_url = p_url) then return true; end if;
  if exists (select 1 from public.banners b where b.image = p_url) then return true; end if;

  if exists (
    select 1 from public.home_sections h
     where strpos(coalesce(h.content::text, ''), p_url) > 0
  ) then return true; end if;

  if exists (
    select 1 from public.store_settings s
     where strpos(coalesce(s.value::text, ''), p_url) > 0
  ) then return true; end if;

  return false;
end;
$$;

revoke all on function public.media_url_in_use(text) from public, anon, authenticated;
grant execute on function public.media_url_in_use(text) to service_role;

notify pgrst, 'reload schema';

commit;
