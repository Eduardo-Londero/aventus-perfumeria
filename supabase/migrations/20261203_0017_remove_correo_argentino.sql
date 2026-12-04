-- ============================================================================
-- Migración 0017: eliminar Correo Argentino
-- ============================================================================
-- La implementación de Correo Argentino fue eliminada del código
-- (src/lib/shipping/correoArgentino.ts y rutas /api/shipping/correo-argentino/*).
-- Se borra el flag de `shipping_settings`. Andreani es el único transportista.
delete from public.shipping_settings
where provider = 'correo_argentino';

notify pgrst, 'reload schema';
