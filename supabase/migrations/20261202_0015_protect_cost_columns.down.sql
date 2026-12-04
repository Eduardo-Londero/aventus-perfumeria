-- Revertir 0015: volver a los grants de tabla de 0002.
-- OJO: esto vuelve a exponer cost_cents a anon/authenticated. Solo usar si se
-- revierte también la funcionalidad de costos.
grant select on public.products to anon, authenticated;
grant select on public.order_items to authenticated;
