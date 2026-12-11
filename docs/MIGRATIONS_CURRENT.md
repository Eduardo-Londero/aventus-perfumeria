# Migraciones actuales — Aventus

No se editan migraciones históricas aplicadas. No se borran datos. No se aplican migraciones sin respaldo + revisión. La nota `F1 PROHIBIDO PRODUCCIÓN` en `supabase/migrations/README.md` pertenece a la fase original F1; este proyecto tiene un estado productivo verificado separado.

## Orden

1. `20261209_0020_staff_employees.sql`
2. `20261209_0021_plan_limits_media.sql`
3. `20261209_0022_phone_audit_cost_snapshot.sql`
4. `20261209_0023_customer_directory.sql`
5. `20261210_0024_order_phone_effective_field.sql`
6. `20261210_0025_media_lifecycle.sql`
7. `20261210_0026_product_cost_history_trigger_after_insert.sql`
8. `20261210_0027_shipping_costs_store_settings.sql`

### Base histórica previa
- `0001`–`0019` deben estar aplicadas antes de `0020`.
- Verificar `supabase migration list` o `npx supabase migration list --linked`.
- Verificar schema `profiles`, `orders`, `order_items`, `audit_log`, `media_assets` si existe, `plan_limits`, `product_cost_history`, `home_sections`, `banners`, `store_settings`.
- Respaldo antes de `VALIDATE CONSTRAINT`, `ALTER TYPE`, limpieza histórica o `DELETE`.
- `orders_ship_recipient_phone_format` fue creado `NOT VALID`; pedidos nuevos se validan; históricos no se sanean sin backup + autorización.
- `orders_customer_phone_format` permite `customer_phone` NULL en históricos; pedidos nuevos reciben `customer_phone`.
- `orders_customer_phone_format`, `orders_ship_recipient_phone_format`, `orders_customer_phone_format`, `orders_ship_recipient_phone_format` no implican que todos los pedidos antiguos tengan teléfono.

### `0020`
- `profiles.role`: `customer` / `admin` / `employee`.
- `username` lowercase unique.
- `first_name`, `last_name`, `document`, `phone`, `is_active`, `last_login_at`, `created_by`, `session_version`.
- `profiles_max_employees` con `pg_advisory_xact_lock`.
- `handle_new_user` no permite autoasignar `employee`; servidor admin crea `app_metadata.role='employee'`.

### `0021`
- `plan_limits`: `inicial` 5000/5000; `10k`; `15k`; sin pagos.
- `store_settings.active_plan`.
- `media_assets`; reserva atómica; backfill desde `storage.objects`; no elimina.
- `profiles_max_customers`.
- **Nota:** `plan_limits` 5k se llama `inicial`, no `5k`, porque inicial ya es 5000. No activar planes sin revisión.

### `0022`
- `orders_customer_phone_format`.
- `audit_log` ampliado + índices.
- `fill_order_item_cost_snapshot`.
- No convierte pedidos históricos sin `cost_cents`; quedan **incompletos**.

### `0023`
- `customer_directory`.
- `orders_user_created_idx`.

### `0024`
- `orders_ship_recipient_phone_format` `NOT VALID`.
- `sync_order_customer_phone`.
- Copia teléfono al `customer_phone` si falta; no inventa datos.

### `0025`
- `media_url_in_use`.
- `/api/media` usa RPC + Storage removal sólo si no hay referencias.
- Products / categories / brands / banners / home.
- URLs externas no se borran.

### `0026`
- Corrección `products_cost_history_sync` `BEFORE INSERT` → `AFTER INSERT OR UPDATE OF cost_cents`.
- FK histórico; producto nuevo con costo no falla.
- No duplica historial.

### `0027`
- `shipping_free_threshold` = pesos; envío gratis desde. Default `200000`.
- `shipping_default_cost` = pesos; costo de envío. Default `2500`.
- `create_order_atomic` lee `store_settings`, convierte pesos→centavos.
- Patch aditivo con `pg_get_functiondef` + inserción + `EXECUTE`; no reescribe resto de la función.
- `/api/shipping/costs`; `PATCH` admin + auditoría; GET público no sensible.

## Reversión
No hay `.down` para `0024`–`0027`. No aplicar reversa automática. Requiere backup + plan de restauración + revisión. No hacer `DROP TABLE`, `TRUNCATE`, `DELETE`, `DROP COLUMN` sin autorización.
