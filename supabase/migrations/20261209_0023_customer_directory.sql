-- ============================================================================
-- Migración 0023: directorio de clientes para el panel
-- ============================================================================
-- Vista de solo lectura para el servidor (service_role). No se expone a anon
-- ni authenticated. Incluye email de auth.users y métricas de compra.
--
-- La vista es propiedad del rol que aplica la migración (postgres), por lo que
-- puede leer auth.users; los permisos se limitan a service_role.
-- ============================================================================

begin;

create or replace view public.customer_directory as
select
  p.id,
  u.email,
  p.full_name,
  p.phone,
  p.role,
  p.created_at,
  p.updated_at,
  coalesce(o.orders_count, 0)::integer as orders_count,
  o.last_order_at,
  coalesce(o.total_spent_cents, 0)::bigint as total_spent_cents
from public.profiles p
join auth.users u on u.id = p.id
left join (
  select
    o.user_id,
    count(*)::integer as orders_count,
    max(o.created_at) as last_order_at,
    sum(
      case
        when o.payment_status = 'paid' and o.fulfillment_status <> 'cancelled'
          then o.total_cents
        else 0
      end
    )::bigint as total_spent_cents
  from public.orders o
  where o.user_id is not null
  group by o.user_id
) o on o.user_id = p.id
where p.role = 'customer';

comment on view public.customer_directory is
  'Clientes con email y métricas de compra. Solo service_role (panel admin).';

revoke all on public.customer_directory from public, anon, authenticated;
grant select on public.customer_directory to service_role;

create index if not exists orders_user_created_idx
  on public.orders (user_id, created_at desc);

notify pgrst, 'reload schema';

commit;
