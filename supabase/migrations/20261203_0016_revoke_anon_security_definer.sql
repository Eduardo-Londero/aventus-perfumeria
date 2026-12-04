-- ============================================================================
-- Migración 0016: revocar EXECUTE de funciones `security definer` no públicas
-- ============================================================================
-- Las funciones en PostgreSQL nacen con EXECUTE para PUBLIC por defecto. La
-- base tiene funciones `security definer` que NO deben poder invocarse sin
-- sesión ni por cualquier usuario (lo marca `supabase db advisors`):
--
--   - public.handle_new_user()                 trigger de auth.users
--   - public.next_order_number()               usa create_order_atomic / service_role
--   - public.release_order_stock(uuid)         solo service_role
--   - public.rls_auto_enable()                 event trigger
--   - public.order_activity_log_append_only()  trigger append-only
--
-- `create_order_atomic` (0014) ya revoca PUBLIC y concede `authenticated`
-- porque el checkout la ejecuta con sesión; esa excepción es intencional y
-- queda fuera de esta migración. Las funciones llamadas como triggers siguen
-- funcionando: el trigger ejecuta la función con los privilegios del dueño.
-- ============================================================================

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;
revoke all on function public.order_activity_log_append_only() from public, anon, authenticated;

-- next_order_number: no se concede a anon; se conserva authenticated (0009) + service_role.
revoke execute on function public.next_order_number() from public, anon;
grant execute on function public.next_order_number() to authenticated, service_role;

-- release_order_stock: solo service_role.
revoke execute on function public.release_order_stock(uuid) from public, anon, authenticated;
grant execute on function public.release_order_stock(uuid) to service_role;

-- Búsqueda fija (advisor `function_search_path_mutable`).
alter function public.order_activity_log_append_only() set search_path = '';

notify pgrst, 'reload schema';
