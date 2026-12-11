# Verificación y cierre — Aventus Perfumería

**Fecha:** 2026-12-10  
**Rama:** `main`  
**Commit de partida:** `02e8ece`  
**Backend Supabase:** verificado  
**Producción Vercel:** **no verificada** (sin credenciales `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`)

## Resultado verificado

### Build / tests
```text
npx vitest run  → 322 passed (27 files)
npm run build   → OK, 88 generated static pages; full Next.js route table generated
```
No afirmamos smoke test desplegado en Vercel.

**Playwright verificado**
- admin + empleado + permisos;
- checkout web real + teléfono + stock + cancelación + cleanup.

**Pruebas reales contra Supabase**
- crear / login / invalidar sesión / desactivar / eliminar empleado temporal;
- `session_version`;
- stock + pedido temporal + pago + logística + tracking + cancelación + restock;
- fotos upload + release + conteo;
- `media_assets` referencias compartidas;
- concurrencia empleado / cliente / foto;
- auditoría `audit_log`, RLS, append-only, anon denied.

## Etapas 1–14

| Etapa | Estado verificado | Pendiente |
|---|---|---|
| 1 Empleados | **Completa en app**; hasta 5; username/password; opcionales; admin/employee; permisos; `session_version`; auditoría | `created_by` sólo se rellena con `guard.sub` UUID; admin env no tiene UUID. Cierre concurrente verificado, pero no checklist completo externo. |
| 2 Límites | `plan_limits` 5k/10k/15k; `media_assets`; `photo_limit`; `customer_limit`; upload reserva; conteos; concurrencia | No se prueba límite real 5000; no hay pagos. |
| 3 Teléfono | Obligatorio + formato + frontend/backend + DB `ship_recipient_phone` + `customer_phone`; visible admin | Rechazo formateado se verifica; no recorrido email externo. |
| 4 Clientes | Directory + email + phone + count + registration + created + paginación + búsqueda + detalle + historial + enlace pedido | No prueba 5000 reales. |
| 5 Productos | CRUD + multi-foto + precios + stock + categorías + marcas + géneros + ofertas + filtros + low stock + cost snapshot | No prueba todos los escenarios externos; `high` consistencia verificada por código, no suite final. |
| 6 Categorías | CRUD + activación + persistencia + safe delete incl. inactivos + imagen cleanup | Aceptación real por categoría no exhaustiva. |
| 7 Marcas | CRUD + activación + persistencia + safe delete incl. inactivos + imagen cleanup | Aceptación real por marca no exhaustiva. |
| 8 Géneros | CRUD + activación + persistencia + safe delete incl. inactivos | Aceptación real por género no exhaustiva. |
| 9 Pedidos | Pago independiente + logística independiente + tracking + Vía Cargo manual + cancelación + stock + reembolso audit + reembolso idempotence | **Reembolso real Mercado Pago no verificado.** El token tiene prefijo sandbox, pero no tiene permisos: `403 MPForbiddenError: At least one policy returned UNAUTHORIZED`. No se simula. **Email real no verificado.** No todos los historiales renderizados en E2E. |
| 10 Home | Activar/desactivar/orden; sin fallback erróneo a semilla; home vacío; banners | Smoke producción no verificado. |
| 11 Vía Cargo | **Manual** transportista + tracking | **Automático bloqueado**: no API oficial + credenciales + sandbox. |
| 12 Auditoría | `audit_log` + RLS + append-only + actor + antes/después + filtros + panel + instrumentación + reembolso + sanitization | No verificación exhaustiva acción por acción en producción; no exportación. |
| 13 Margen de ganancia | Rename; admin-only; snapshots; no current-cost fallback; incompletos; per product + API + UI; cost history trigger | No recorrido final completo periodos + históricos + export. |
| 14 Seguridad/CMS/Cierre | Auth; RLS; roles; permisos; secrets; Contacto/Nosotros real; Contacto público real; config limpia; shipping costs persistidos `shipping_free_threshold` + `shipping_default_cost`; `/api/shipping/costs`; `create_order_atomic`; append-only | Responsive/Lighthouse; docs checklist; producción; no disable claimed fields all persisted; no full backup. |

## Concurrencia real

**Empleado**
```json
{ "attempts": 10, "ok": 5, "failed": 5, "finalEmployeeCount": 5, "cleanup": 0 }
```
Fallos `EMPLOYEE_LIMIT_REACHED`. Trigger usa `pg_advisory_xact_lock`.

**Cliente**
```json
{ "attempts": 10, "ok": 5, "failed": 5, "newCustomers": 5 }
```
Conteo inicial 6; temporal a conteo+5; rechazo del trigger `CUSTOMER_LIMIT_REACHED`; Supabase Auth puede mostrar `Database error creating new user`. Límite restaurado a 5000; no temporales.

**Fotos**
```json
{ "attempts": 10, "ok": 5, "failed": 5, "newReservations": 5 }
```
Conteo inicial 7; temporal a conteo+5; fallos `PHOTO_LIMIT_REACHED`; reservas liberadas; `photo_limit` restaurado a 5000; conteo original 7.

## Migraciones

Aplicadas:
- `0020_staff_employees`
- `0021_plan_limits_media`
- `0022_phone_audit_cost_snapshot`
- `0023_customer_directory`
- `0024_order_phone_effective_field`
- `0025_media_lifecycle`
- `0026_product_cost_history_trigger_after_insert`
- `0027_shipping_costs_store_settings`

No se eliminaron datos. No se aplicaron pagos. No se aplicaron migraciones no revisadas.
