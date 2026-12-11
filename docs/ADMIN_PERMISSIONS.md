# Matriz de permisos del panel

**Autoridad real:** sesión HMAC server-side + `profiles.is_active` + `session_version`.  
**No se confía en `localStorage`, UI, body ni `app_metadata` del cliente.**  
Empleado recibe `403`, no `service_role`, no `cost_cents`, no márgenes. Admin no tiene límite de 5 (límite solo empleados).

| Ruta / API | Admin | Empleado | Anon | Cliente |
|---|---:|---:|---:|---:|
| `/admin` Dashboard | Sí | No → `/admin/pedidos` | Login | No |
| `/admin/productos` | Sí | Sí | No | No |
| `/admin/categorias` | Sí | Sí | No | No |
| `/admin/marcas` | Sí | Sí | No | No |
| `/admin/generos` | Sí | Sí | No | No |
| `/admin/clientes` | Sí | Sí | No | No |
| `/admin/pedidos` | Sí | Sí | No | No |
| `/admin/banners` | Sí | Sí | No | No |
| `/admin/inicio` | Sí | Sí | No | No |
| `/admin/nosotros` | Sí | Sí | No | No |
| `/admin/contacto` | Sí | Sí | No | No |
| `/admin/empleados` | Sí | No | No | No |
| `/admin/auditoria` | Sí | No | No | No |
| `/admin/recursos` | Sí | No | No | No |
| `/admin/configuracion` | Sí | No | No | No |
| `POST/PATCH/DELETE /api/data/...` | Sí | Sí (sin campos de costo en productos) | No | No |
| `POST /api/upload`, `DELETE /api/media` | Sí | Sí | No | No |
| `/api/admin/customers`, `/api/admin/customers/[id]` | Sí | Sí (sin costos/márgenes; datos de cliente permitidos) | No | No |
| `/api/admin/orders`, `/api/admin/orders/[id]` | Sí | Sí (costo/margen redactado) | No | No |
| `POST /api/admin/orders` | Sí | Sí | No | No |
| `/api/admin/orders/[id]/refund` | **Sí** | **No** | No | No |
| `/api/admin/dashboard` | Sí | No | No | No |
| `/api/admin/product-costs` | Sí | No | No | No |
| `/api/admin/employees`, `/api/admin/employees/[id]` | Sí | No | No | No |
| `/api/admin/audit` | Sí | No | No | No |
| `/api/admin/resources`, `/api/admin/low-stock` lectura | Sí | Sí en `low-stock`; `resources` admin | No | No |
| `PATCH /api/admin/low-stock` | Sí | No | No | No |
| `/api/shipping/settings`, shipping provider config | Sí | No | No | No |
| `GET /api/shipping/costs` | Sí | Sí | Sí | Sí |
| `PATCH /api/shipping/costs` | Sí | No | No | No |
| `/api/emails/send`, `/api/integrations/status` | Sí | No | No | No |
| `/api/page-content/[key]` escritura Contacto/Nosotros | Sí | Sí (claves permitidas) | No | No |
| `/api/page-content/configuracion` escritura | Sí | No | No | No |

## Empleado bloqueado de inyectar

- `cost`, `cost_cents`, `margin`, `margen`, `profit`
- `products.cost_cents`, `order_items.cost_cents` (no escribe `cost_cents`)
- `/api/admin/product-costs`
- `/api/admin/dashboard`
- `/api/admin/auditoria`
- `/api/admin/employees`
- `/api/admin/orders/[id]/refund`
- `/api/admin/resources`
- `/api/admin/configuracion`
- `/api/shipping/settings`
- `role`, `is_active`, `session_version`, `username` de perfil propio o ajeno
- `actor`, `actor_name`, `actor_role` en `audit_log`; actor sale de la cookie
- `service_role`, password, token en respuestas; no hay exposición al cliente

## RLS base

- `service_role` server-side protegido por `requireStaff` / `requireAdmin`.
- `audit_log` RLS + append-only + sin policy cliente.
- `product_cost_history`, `order_items` sensibles sin exposición pública.
- `customer_directory` solo `service_role`, no `anon` / `authenticated`.
- `media_assets`, `plan_limits` solo `service_role`; `plan_limits` no contiene secretos.
- `profiles` no permite que usuario cambie `role`; servidor controla empleados.
- No se ha expuesto `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `BREVO_API_KEY`, `RESEND_API_KEY`.
