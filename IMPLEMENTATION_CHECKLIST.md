# Plan de implementación — Panel Aventus Perfumería

**Fecha de línea base:** 09/12/2026  
**Rama:** `main`  
**Commit de referencia:** `32cbf6c`  
**Producción actual:** `https://aventus-perfumeria.vercel.app`  
**Dominio propio:** `aventusperfumeria.com.ar` / `www.aventusperfumeria.com.ar` — DNS sin resolver; no bloquea el trabajo ni los despliegues a Vercel.

> **Estado de este documento:** diagnóstico y plan inicial. No se implementa ninguna etapa hasta que el responsable lo revise y apruebe.  
> **Regla de ejecución:** una tarea por vez. Al terminar: implementar, probar, verificar regresiones, actualizar este checklist, hacer un commit descriptivo, desplegar si corresponde y detenerse a esperar confirmación.

---

## 1. Diagnóstico breve

### 1.1 Arquitectura actual

- Aplicación Next.js 15 (App Router) con React, TypeScript y Tailwind.
- Capa de datos dual: `localStorage` o Supabase, seleccionada con `NEXT_PUBLIC_DATA_BACKEND`.
- Las lecturas públicas del catálogo/home pasan por `src/lib/server/storefront.ts`; las escrituras del catálogo pasan por `/api/data/*` y los pedidos por `/api/admin/orders`.
- Las APIs administrativas usan `service_role` después de validar una cookie HMAC (`aventus_admin_session`). Esa validación es la autorización real porque `service_role` omite RLS.
- Los clientes se autentican con Supabase Auth. El administrador principal usa `ADMIN_EMAIL` + `ADMIN_PASSWORD` y una sesión HMAC propia.
- `profiles.role` solo admite `customer` y `admin`; no existen cuentas de empleados.
- La protección de `/admin` está en `src/middleware.ts`, pero el layout y `AuthContext` también participan en cliente con datos de `localStorage`.

### 1.2 Hallazgos que condicionan el plan

| # | Hallazgo | Impacto | Etapa |
|---|----------|---------|-------|
| 1 | La sesión HMAC solo acepta `role: "admin"` y el middleware rechaza cualquier otro rol. | No hay empleados; hay que extender sesión, middleware, layout y APIs. | 1 |
| 2 | El layout admin confía en `AuthContext`/`localStorage` para decidir el rol visible. | Un usuario podría manipular la UI; la autorización debe seguir siendo server-side. | 1 |
| 3 | `profiles.role` tiene un `check` que solo permite `customer`/`admin`; `is_admin()` solo reconoce admin. | Se necesita migración y una función de staff separada. | 1 |
| 4 | Hay llamadas directas a `verifyAdminSession` y `requireAdmin` en varias rutas. Si se amplía el verificador sin revisar cada endpoint, un empleado podría acceder a endpoints administrativos sensibles. | Riesgo de escalamiento de privilegios. | 1, 13, 14 |
| 5 | La autenticación de clientes se registra desde el navegador con Supabase Auth. | El límite de 5.000 clientes no se puede garantizar solo en la UI; hace falta una barrera en base de datos. | 2 |
| 6 | No existe registro de medios ni cuota de fotografías. El bucket `imagenes` guarda archivos, pero no hay conteo, reserva atómica ni borrado al reemplazar. | El límite de 5.000 fotos sería eludible y el conteo sería inexacto. | 2, 5 |
| 7 | La UI de productos administra solo la primera imagen aunque el tipo `Product` y la galería pública soportan `images[]`. | No se pueden cargar/eliminar varias fotos reales desde el panel. | 2, 5 |
| 8 | El costo del producto se escribe por `/api/data/*` con `service_role`; la protección actual es de columnas para lectura pública, no de escritura por rol. | Un empleado podría intentar enviar `cost_cents` manualmente. | 1, 13 |
| 9 | La creación manual de pedidos y la edición de ítems no guardan siempre `order_items.cost_cents`; la rentabilidad usa el costo actual como respaldo. | El margen histórico puede cambiar cuando se actualiza un costo. | 13 |
| 10 | `fetchCustomers()` no trae email, cantidad de pedidos, paginación ni búsqueda; la vista de clientes es muy limitada. | No cumple el detalle, historial ni búsqueda pedidos. | 4 |
| 11 | El estado de negocio `confirmado` fuerza `payment_status = paid`; el tracking se edita con un modal genérico y no tiene copia rápida. | Se mezclan pago, preparación, envío y entrega; experiencia confusa. | 9 |
| 12 | Si todas las secciones del home se desactivan, `getStorefront()` vuelve a las secciones semilla. | El admin no puede dejar el home realmente vacío. | 10 |
| 13 | La auditoría real solo cubre pedidos (`order_activity_log`); `audit_log` existe pero el panel no lo usa. | No hay historial global ni por empleado. | 12 |
| 14 | Algunas pantallas CMS (`Nosotros`, `Contacto`, parte de `Configuración`) muestran “guardado correcto” sin persistencia real. | Contradice la regla de no simular funcionalidades. | 14 |
| 15 | Solo existe integración con Andreani; no hay proveedor Vía Cargo ni documentación/credenciales cargadas. | No se puede implementar una integración automática sin investigar y validar la API oficial. | 11 |
| 16 | El README de migraciones está desactualizado respecto del estado real del proyecto. | Riesgo de aplicar migraciones sobre supuestos incorrectos. | 14 |
| 17 | El storefront cae a datos semilla si el catálogo remoto queda vacío. | Si el admin elimina todo, podrían reaparecer productos/marcas ficticias. | 14 |

### 1.3 Decisiones propuestas — confirmar antes de ETAPA 1

1. **Acceso de empleados:** podrán usar productos, categorías, marcas, géneros, clientes, pedidos, banners, inicio, nosotros y contacto. Quedarán fuera: Dashboard, Empleados, Auditoría, Recursos/límites, Configuración/exportación, costos y márgenes.
2. **Reembolsos:** propongo que sigan siendo exclusivos del administrador principal por ser una operación financiera. Si se prefiere que empleados también puedan reembolsar, se cambia la matriz de permisos.
3. **Límite de empleados:** las cuentas desactivadas siguen contando dentro de las 5. Eliminar la cuenta libera el lugar. Esto evita eludir el límite desactivando y creando cuentas nuevas.
4. **Fotografías:** se cuenta cada archivo subido al bucket, una sola vez, aunque la misma URL se use en varios registros. Las URLs externas (por ejemplo Unsplash) no cuentan. Al eliminar la última referencia se elimina el archivo y se libera el lugar.
5. **Planes:** se crea la estructura `plan_limits` con 5.000/5.000 para el plan inicial y espacio para 10.000/15.000. No se implementan pagos ni cambios automáticos de plan.
6. **Cuentas de empleado:** se crean en Supabase Auth con un email técnico interno generado por el servidor. El empleado nunca lo ve ni lo necesita; inicia sesión con usuario y contraseña.
7. **Vía Cargo:** si no hay API oficial documentada y credenciales comerciales, se implementa solo la opción manual de transportista + tracking. No se simularán cotizaciones, etiquetas ni seguimiento automático.

### 1.4 Línea base verificada

- `npm test`: **320 pruebas pasaron** (26 archivos).
- `npm run build`: **compilación correcta**, 85 rutas generadas.
- No quedan referencias a Tomi electricista en archivos versionados.
- No se tocarán los archivos no versionados existentes (`convert.js`, `fix-*.js`, `inspect.js`, `docs/NOTAS_RLS_SUPABASE.md`, `src/app/admin/pedidos/page.tsx.bak`).

---

## 2. Dependencias y orden recomendado

```text
ETAPA 1 (roles/sesión)
   ├── ETAPA 12 (auditoría con identidad real)
   ├── ETAPA 13 (costos/márgenes restringidos)
   └── ETAPA 14 (seguridad final)
ETAPA 2 (planes/medios/límites)
   ├── ETAPA 5 (imágenes de producto)
   └── ETAPA 14
ETAPA 3, 4, 6, 7, 8, 10  → pueden ejecutarse después de ETAPA 1
ETAPA 9 (pedidos)  → antes de ETAPA 11 (envíos)
ETAPA 11 (Vía Cargo) → depende de ETAPA 9 y de investigación externa
ETAPA 12  → antes de ETAPA 13
ETAPA 14  → última
```

**Ruta crítica:** 1 → 2 → 12 → 13 → 14.  
**Trabajo paralelizable:** 3, 4, 6, 7, 8 y 10 una vez estabilizada la sesión de ETAPA 1.

---

## 3. Checklist de etapas y tareas

### ETAPA 0 — Diagnóstico y preparación

#### 0.1 — Auditoría técnica inicial
- **Descripción:** revisar arquitectura, autenticación, sesión, roles, RLS, capa de datos, APIs administrativas, pedidos, clientes, productos, dashboard, costos, imágenes y stock.
- **Objetivo:** entender el estado real antes de modificar y detectar dependencias/riesgos.
- **Depende de:** —
- **Estado:** Completada
- **Pruebas:** revisión de código y migraciones; `npm test` 320/320; `npm run build` correcto.
- **Observaciones:** ver diagnóstico de la sección 1. No se modificó código funcional.

#### 0.2 — Crear este checklist
- **Descripción:** documentar todas las etapas, tareas, dependencias, riesgos y criterios de prueba.
- **Objetivo:** tener un plan aprobable y ejecutable de a una tarea.
- **Depende de:** 0.1
- **Estado:** Completada
- **Pruebas:** revisión del documento por el responsable.
- **Observaciones:** este archivo queda sin commit hasta que se apruebe el plan.

#### 0.3 — Verificar esquema de producción antes de migrar
- **Descripción:** comparar migraciones locales con el esquema real vinculado y confirmar que 0014–0019 están aplicadas.
- **Objetivo:** evitar migraciones sobre supuestos incorrectos.
- **Depende de:** 0.1
- **Estado:** Pendiente
- **Pruebas:** `supabase migration list`, consultas de solo lectura a `information_schema` y tablas clave.
- **Observaciones:** no aplicar cambios en producción sin revisión y respaldo.

---

### ETAPA 1 — Gestión de empleados, roles y permisos

**Criterio de cierre:** existen hasta 5 cuentas de empleado con usuario/contraseña; pueden iniciar sesión y usar el panel permitido; no acceden al Dashboard ni a información financiera; el administrador conserva todos los permisos.

#### 1.1 — Migración de roles y perfil de empleado
- **Descripción:** extender `profiles.role` para admitir `employee`; agregar `username`, `first_name`, `last_name`, `document`, `is_active`, `last_login_at`, `created_by` y versión de sesión si se usa; índice único por usuario en minúsculas.
- **Objetivo:** tener un modelo de datos compatible con Supabase Auth y sin duplicar identidades.
- **Depende de:** 0.3
- **Estado:** Pendiente
- **Pruebas:** migración en staging; clientes existentes intactos; rol inválido rechazado; usuario duplicado rechazado; el propio usuario no puede cambiarse el rol.
- **Observaciones:** no crear una tabla de contraseñas paralela. La contraseña vive en Supabase Auth. El email técnico no se muestra en la UI.

#### 1.2 — Límite máximo de 5 empleados
- **Descripción:** trigger en base de datos con bloqueo de asesoría para impedir más de 5 perfiles `employee`; definir que desactivar no libera y eliminar sí.
- **Objetivo:** garantizar el límite incluso ante llamadas directas, no solo desde la UI.
- **Depende de:** 1.1
- **Estado:** Pendiente
- **Pruebas:** 5 altas correctas; la sexta falla; eliminación libera; desactivación no libera; inserciones concurrentes no superan el límite.
- **Observaciones:** el trigger debe usar `pg_advisory_xact_lock` para evitar carreras.

#### 1.3 — Modelo de sesión para admin y empleado
- **Descripción:** ampliar `AdminSessionPayload`/`verifyAdminSession` para roles `admin` y `employee`; incluir identidad, nombre y usuario; agregar `requireStaff`; mantener `requireAdmin` estricto.
- **Objetivo:** que el backend distinga permisos sin confiar en la UI.
- **Depende de:** 1.1
- **Estado:** Pendiente
- **Pruebas:** tokens de ambos roles verifican; token manipulado falla; rol desconocido falla; `requireAdmin` rechaza empleado; `requireStaff` acepta ambos.
- **Observaciones:** actualizar `src/lib/session.test.ts`; no reutilizar el rol para autorizar endpoints sensibles.

#### 1.4 — Login de empleado con usuario y contraseña
- **Descripción:** endpoint de login de staff que acepte usuario o email de admin; buscar el empleado por `username`, verificar contraseña contra Supabase Auth con un cliente anónimo server-side y email técnico, y emitir la cookie HMAC.
- **Objetivo:** permitir ingreso sin email visible y sin exponer `service_role`.
- **Depende de:** 1.1, 1.3
- **Estado:** Pendiente
- **Pruebas:** login correcto; contraseña incorrecta; usuario inexistente; cuenta inactiva; límite de intentos; admin sigue funcionando; no se envía email.
- **Observaciones:** generar email técnico tipo `usuario@staff.aventusperfumeria.com`; el empleado nunca lo ve. Errores genéricos para no filtrar si el usuario existe.

#### 1.5 — API de gestión de empleados
- **Descripción:** listar, crear, editar datos, cambiar contraseña, activar/desactivar y eliminar cuentas; solo admin.
- **Objetivo:** operar el ciclo de vida completo de las cuentas.
- **Depende de:** 1.1, 1.2, 1.3
- **Estado:** Pendiente
- **Pruebas:** crear con usuario/contraseña; email opcional; datos personales opcionales; contraseña mínima; editar; resetear; desactivar; eliminar; sexto empleado bloqueado; no se puede cambiar el rol.
- **Observaciones:** al crear, usar `auth.admin.createUser` con `app_metadata.role = "employee"` y email confirmado. Al eliminar, borrar el usuario de Auth y liberar el lugar. Registrar auditoría en ETAPA 12.

#### 1.6 — Pantalla “Gestión de empleados”
- **Descripción:** nueva ruta `/admin/empleados` con listado, contador “5 permitidas / X creadas / Y disponibles”, alta/edición, cambio de contraseña, activación/desactivación y eliminación.
- **Objetivo:** administrar empleados desde el panel con una experiencia clara y responsive.
- **Depende de:** 1.5
- **Estado:** Pendiente
- **Pruebas:** manual/E2E de todos los estados; mensajes de error; contador actualizado; no muestra campos de email; móvil y escritorio.
- **Observaciones:** agregar el enlace al final del menú lateral, debajo de todas las secciones actuales, solo para admin.

#### 1.7 — Protección de rutas y layout por rol
- **Descripción:** middleware permite admin/empleado; empleado que entra a `/admin` es redirigido a una sección permitida; layout oculta Dashboard y secciones admin-only; `AuthContext` restaura sesión desde un endpoint server-side.
- **Objetivo:** que el rol efectivo no dependa de `localStorage` y que no se pueda ver el Dashboard por URL directa.
- **Depende de:** 1.3, 1.4
- **Estado:** Pendiente
- **Pruebas:** admin ve todo; empleado no ve Dashboard/Empleados/Auditoría/Recursos/Configuración; URL directa redirige o devuelve 403; logout limpia cookie; sesión vencida redirige al login.
- **Observaciones:** agregar `/api/auth/session` para validar cookie y estado `is_active`; el middleware no debe aceptar rol manipulado en localStorage.

#### 1.8 — Matriz de permisos de APIs
- **Descripción:** revisar todas las rutas con `requireAdmin` y `verifyAdminSession`; asignar `requireStaff` a catálogo, upload, clientes y pedidos; mantener admin-only en dashboard, costos, empleados, auditoría, configuración/exportación y reembolsos (decisión propuesta).
- **Objetivo:** evitar que ampliar el verificador abra endpoints sensibles a empleados.
- **Depende de:** 1.3, 1.7
- **Estado:** Pendiente
- **Pruebas:** matriz automática de rol × endpoint; empleado recibe 401/403 donde corresponde; admin conserva acceso.
- **Observaciones:** documentar la matriz en este checklist o en `docs/`.

#### 1.9 — Restricciones financieras iniciales
- **Descripción:** ocultar costos/márgenes al empleado y rechazar o eliminar `cost_cents` en escrituras de catálogo hechas por empleado; bloquear dashboard y endpoints de costo.
- **Objetivo:** cumplir desde ETAPA 1 que el empleado no vea información financiera.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** petición manual con `cost_cents` no modifica el costo; UI no muestra costos; dashboard responde 403; catálogo público no incluye costos.
- **Observaciones:** la profundización de márgenes se completa en ETAPA 13.

#### 1.10 — Aceptación manual de ETAPA 1
- **Descripción:** recorrido completo con admin y empleados reales de prueba.
- **Objetivo:** validar permisos, persistencia y regresiones antes de avanzar.
- **Depende de:** 1.1–1.9
- **Estado:** Pendiente
- **Pruebas:** crear 5 cuentas, intentar la sexta, login de cada una, Dashboard bloqueado, productos/pedidos permitidos, desactivación inmediata, eliminación libera lugar, reinicio de sesión.
- **Observaciones:** no avanzar a ETAPA 2 sin este recorrido y sin commit/despliegue de la etapa.

---

### ETAPA 2 — Límites de fotografías y clientes

**Criterio de cierre:** el sistema impide superar 5.000 fotos y 5.000 clientes, muestra contadores reales con progreso y queda preparado para planes de 10.000/15.000 sin implementar pagos.

#### 2.1 — Estructura de planes y límites
- **Descripción:** crear `plan_limits` con límites por plan y una configuración de plan activo en `store_settings`; cargar plan inicial 5.000/5.000 y dejar filas 10k/15k sin activar.
- **Objetivo:** preparar la evolución comercial sin pagos.
- **Depende de:** 0.3
- **Estado:** Pendiente
- **Pruebas:** lectura del plan activo; límites correctos; sin plan activo falla de forma controlada o usa el inicial.
- **Observaciones:** no implementar checkout de planes ni cobros.

#### 2.2 — Registro de medios y backfill
- **Descripción:** crear `media_assets`/equivalente para una fila por archivo subido, con ruta, URL, estado, autor y fecha; backfill desde `storage.objects` del bucket `imagenes`.
- **Objetivo:** contar fotos reales y evitar doble conteo por múltiples referencias.
- **Depende de:** 2.1
- **Estado:** Pendiente
- **Pruebas:** migración; cantidad inicial coincide con el bucket; archivo referenciado dos veces cuenta una; URL externa no cuenta.
- **Observaciones:** no borrar archivos existentes durante la migración.

#### 2.3 — Reserva atómica de cupo de foto
- **Descripción:** antes de subir, reservar un lugar con RPC y bloqueo de asesoría; confirmar después de subir; liberar si la subida falla.
- **Objetivo:** impedir que dos subidas concurrentes superen el límite.
- **Depende de:** 2.2
- **Estado:** Pendiente
- **Pruebas:** subida con cupo; rechazo en el límite; dos subidas simultáneas no lo superan; fallo de storage libera la reserva; reservas vencidas se limpian.
- **Observaciones:** el endpoint `/api/upload` ya exige sesión; integrar allí la reserva.

#### 2.4 — Ciclo de vida de imágenes
- **Descripción:** al eliminar o reemplazar una imagen, borrar la última referencia y el archivo; si otra entidad usa la misma URL, conservarlo. Cubrir productos, categorías, marcas, banners y contenido del home.
- **Objetivo:** que el contador baje al eliminar fotos y no queden archivos huérfanos.
- **Depende de:** 2.2, 2.3
- **Estado:** Pendiente
- **Pruebas:** eliminar foto de producto baja el contador; reemplazar mantiene coherencia; URL compartida no se borra; borrar producto limpia sus fotos; archivo externo se ignora.
- **Observaciones:** implementar una verificación central de referencias para no duplicar reglas.

#### 2.5 — Galería de múltiples fotos en productos
- **Descripción:** permitir cargar, listar, eliminar y ordenar varias imágenes en el formulario de producto; persistir `images[]`.
- **Objetivo:** que el límite de fotos tenga uso real y coincida con la galería pública.
- **Depende de:** 2.3, 2.4
- **Estado:** Pendiente
- **Pruebas:** producto con 5 fotos cuenta 5; eliminar una cuenta 4; recargar conserva orden; galería pública muestra las fotos.
- **Observaciones:** no romper productos existentes con una sola imagen.

#### 2.6 — Límite de 5.000 clientes
- **Descripción:** trigger en `profiles` para clientes con bloqueo de asesoría; rechazar el alta cuando el conteo llegue al límite; mensaje comprensible en registro.
- **Objetivo:** impedir altas por API directa, no solo por UI.
- **Depende de:** 2.1
- **Estado:** Pendiente
- **Pruebas:** alta con cupo; alta en el límite rechazada; clientes existentes intactos; empleados/admin no consumen cupo; concurrencia no supera.
- **Observaciones:** el registro actual es client-side con Supabase Auth; la barrera debe estar en base de datos. NO borrar clientes existentes.

#### 2.7 — API de uso de recursos
- **Descripción:** endpoint admin-only que devuelve fotos usadas/límite, clientes usados/límite, plan activo y disponible.
- **Objetivo:** alimentar los contadores con datos reales.
- **Depende de:** 2.1, 2.2, 2.6
- **Estado:** Pendiente
- **Pruebas:** conteos correctos tras altas/bajas; respuesta 403 para empleado; límites del plan.
- **Observaciones:** calcular en vivo; no usar valores hardcodeados.

#### 2.8 — Sección “Recursos” del administrador
- **Descripción:** pantalla o bloque admin-only con barras de progreso de fotos y clientes, porcentaje, disponible y plan actual.
- **Objetivo:** visualizar el consumo sin ambigüedad.
- **Depende de:** 2.7
- **Estado:** Pendiente
- **Pruebas:** barras actualizadas al subir/eliminar foto y al registrar cliente; estado cerca del límite; responsive.
- **Observaciones:** no mostrar la sección a empleados.

#### 2.9 — Preparación de planes 5k/10k/15k
- **Descripción:** dejar los tres planes definidos y el mecanismo de lectura del plan activo; sin pantalla de pago.
- **Objetivo:** permitir un cambio futuro controlado.
- **Depende de:** 2.1
- **Estado:** Pendiente
- **Pruebas:** cambiar el plan activo en staging cambia los límites; el plan inicial sigue siendo el de producción.
- **Observaciones:** no agregar pasarelas ni suscripciones.

#### 2.10 — Aceptación y pruebas de límites
- **Descripción:** suite de pruebas y recorrido manual de cupos, concurrencia, borrado, reemplazo y planes.
- **Objetivo:** cerrar la etapa con evidencia.
- **Depende de:** 2.1–2.9
- **Estado:** Pendiente
- **Pruebas:** unitarias/integración de conteo y triggers; E2E de subida y registro; prueba de concurrencia.
- **Observaciones:** documentar el significado exacto de “fotografía” en este checklist.

---

### ETAPA 3 — Teléfono obligatorio en pedidos

**Criterio de cierre:** ningún pedido puede generarse sin teléfono, ni desde la UI ni por llamada directa; el teléfono se guarda, se valida y se ve en el admin.

#### 3.1 — Validador compartido de teléfono
- **Descripción:** crear una función común para normalizar y validar teléfonos argentinos/internacionales razonables (dígitos, longitud, prefijo).
- **Objetivo:** una sola regla para checkout, admin y backend.
- **Depende de:** —
- **Estado:** Pendiente
- **Pruebas:** casos válidos, vacíos, letras, longitudes extremas, espacios/guiones.
- **Observaciones:** no rechazar formatos legítimos; definir mínimo/máximo antes de implementar.

#### 3.2 — Validación en base de datos/RPC
- **Descripción:** agregar validación de formato en `create_order_atomic` (y trigger/check si corresponde) sin romper pedidos históricos.
- **Objetivo:** bloquear la creación directa sin teléfono válido.
- **Depende de:** 3.1
- **Estado:** Pendiente
- **Pruebas:** RPC con teléfono válido; vacío; solo espacios; formato inválido; pedido histórico no afectado.
- **Observaciones:** no agregar un `NOT NULL` retroactivo que rompa datos existentes.

#### 3.3 — Validación en pedidos manuales del admin
- **Descripción:** aplicar el validador a `createManualOrder` y a cualquier edición de cliente del pedido.
- **Objetivo:** que el flujo interno tampoco genere pedidos sin teléfono.
- **Depende de:** 3.1
- **Estado:** Pendiente
- **Pruebas:** API manual sin teléfono rechazada; con formato inválido rechazada; con teléfono guardado y visible.
- **Observaciones:** el endpoint es interno pero usa `service_role`; la validación no puede quedar solo en el formulario.

#### 3.4 — Experiencia de checkout
- **Descripción:** marcar teléfono como obligatorio, mostrar error claro, aplicar formato y conservar el valor; evitar que el navegador bloquee el envío sin explicación.
- **Objetivo:** evitar pedidos incompletos y frustración del cliente.
- **Depende de:** 3.1
- **Estado:** Pendiente
- **Pruebas:** envío vacío; formato inválido; teléfono válido; persistencia al recargar; móvil.
- **Observaciones:** el checkout ya lo exige como no vacío; esta tarea agrega formato y consistencia.

#### 3.5 — Visualización y regresión
- **Descripción:** verificar teléfono en listado/detalle de pedidos, emails y datos del cliente; probar pedidos existentes.
- **Objetivo:** confirmar que el dato se conserva en todo el flujo.
- **Depende de:** 3.2–3.4
- **Estado:** Pendiente
- **Pruebas:** pedido web, pedido manual, edición, recarga, dashboard, email; sin regresiones.
- **Observaciones:** incluir prueba de llamada directa a la RPC.

---

### ETAPA 4 — Clientes

**Criterio de cierre:** el admin ve clientes registrados reales, con datos completos, búsqueda, paginación, detalle e historial de compras navegable.

#### 4.1 — Vista/API de clientes con email y cantidad de pedidos
- **Descripción:** crear una vista o RPC server-side que una `profiles` con `auth.users` para email y agregue cantidad de pedidos; endpoint con paginación y búsqueda por nombre, apellido, teléfono o email.
- **Objetivo:** superar la limitación actual de `fetchCustomers()`.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** email correcto; conteo de pedidos; búsqueda por cada campo; paginación; 5.000 registros; sin N+1.
- **Observaciones:** no exponer `auth.users` a clientes; la vista debe ser solo service_role o protegida por API.

#### 4.2 — Listado de clientes
- **Descripción:** mostrar nombre, email, teléfono, cantidad de pedidos y fecha de alta; buscador, filtros y paginación.
- **Objetivo:** que el admin encuentre clientes rápido.
- **Depende de:** 4.1
- **Estado:** Pendiente
- **Pruebas:** búsqueda combinada; paginación; estados vacíos; móvil.
- **Observaciones:** mantener el diseño actual del panel.

#### 4.3 — Detalle de cliente
- **Descripción:** endpoint con perfil, email, teléfono, fecha de alta y pedidos del cliente (paginados o resumidos).
- **Objetivo:** centralizar la información del cliente.
- **Depende de:** 4.1
- **Estado:** Pendiente
- **Pruebas:** cliente con y sin pedidos; datos completos; autorización.
- **Observaciones:** no incluir costos ni márgenes.

#### 4.4 — Pantalla de detalle e historial
- **Descripción:** modal o página `/admin/clientes/[id]` con datos personales e historial de compras.
- **Objetivo:** consultar el historial sin salir del contexto.
- **Depende de:** 4.3
- **Estado:** Pendiente
- **Pruebas:** navegación; historial; responsive; estados de carga/error.
- **Observaciones:** los pedidos deben abrir el detalle existente.

#### 4.5 — Enlace desde el historial al pedido
- **Descripción:** hacer que cada compra del cliente abra el pedido correspondiente en `/admin/pedidos`.
- **Objetivo:** navegación directa cliente → pedido.
- **Depende de:** 4.3, 9.x
- **Estado:** Pendiente
- **Pruebas:** abrir pedido desde el historial; conservar filtros; volver al cliente.
- **Observaciones:** agregar soporte de `search`/`order` en la página de pedidos si falta.

#### 4.6 — Pruebas de clientes
- **Descripción:** unitarias/integración de búsqueda, paginación y detalle; E2E de navegación.
- **Objetivo:** cerrar la etapa con evidencia.
- **Depende de:** 4.1–4.5
- **Estado:** Pendiente
- **Pruebas:** búsqueda por nombre/apellido/teléfono/email; paginación; 5.000 registros; permisos.
- **Observaciones:** verificar que el límite de clientes de ETAPA 2 sigue funcionando.

---

### ETAPA 5 — Productos

**Criterio de cierre:** alta, edición, activación, desactivación, eliminación, imágenes, precios, stock, categorías, marcas, géneros y filtros funcionan y persisten; el umbral de stock bajo se entiende y se ve.

#### 5.1 — Auditoría funcional del CRUD de productos
- **Descripción:** probar y corregir creación, edición, activación/desactivación, eliminación y persistencia.
- **Objetivo:** confirmar que no hay botones sin efecto ni pérdida de datos.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** cada acción, recarga, backend Supabase y localStorage; regresiones.
- **Observaciones:** revisar validación de precio, stock, slug y campos obligatorios.

#### 5.2 — Gestión completa de imágenes de producto
- **Descripción:** completar carga, eliminación y orden de varias fotos (si no se hizo en 2.5) y su reflejo en la galería pública.
- **Objetivo:** administrar las fotos reales del producto.
- **Depende de:** 2.5
- **Estado:** Pendiente
- **Pruebas:** subir/eliminar/reordenar; recargar; producto público; cupo de fotos.
- **Observaciones:** no romper la imagen principal existente.

#### 5.3 — Umbral de stock bajo visible y accesible al staff
- **Descripción:** mostrar el valor real de `store_settings.low_stock_threshold` en el filtro/KPI (“Stock bajo ≤ X”) y exponerlo por un endpoint accesible a empleados.
- **Objetivo:** que el filtro sea comprensible y funcione para empleados sin darles el Dashboard.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** umbral 5/10; filtro devuelve los productos correctos; empleado puede verlo; admin lo modifica.
- **Observaciones:** hoy el umbral se obtiene del endpoint del Dashboard (admin-only). Evitar duplicar la fuente.

#### 5.4 — Búsqueda, filtros y persistencia
- **Descripción:** revisar búsqueda, filtros de categoría/marca/género/estado/oferta/stock, orden y paginación.
- **Objetivo:** que el catálogo siga siendo usable con muchos productos.
- **Depende de:** 5.1
- **Estado:** Pendiente
- **Pruebas:** combinaciones de filtros; recarga; URL con filtros; móvil.
- **Observaciones:** verificar que el filtro “alto” no use un umbral hardcodeado inconsistente con stock bajo.

#### 5.5 — Relaciones, activación y eliminación
- **Descripción:** verificar categorías/marcas/géneros asociados, productos inactivos, eliminación con pedidos y consistencia del catálogo público.
- **Objetivo:** evitar registros huérfanos o productos visibles por error.
- **Depende de:** 5.1
- **Estado:** Pendiente
- **Pruebas:** producto activo/inactivo; eliminar con pedidos; recargar; home y listados.
- **Observaciones:** la eliminación de producto con pedidos ya está protegida; confirmar el mensaje.

#### 5.6 — Pruebas de productos
- **Descripción:** unitarias/integración/E2E del CRUD, filtros y persistencia.
- **Objetivo:** cerrar la etapa con evidencia.
- **Depende de:** 5.1–5.5
- **Estado:** Pendiente
- **Pruebas:** crear/editar/desactivar/eliminar; imágenes; stock bajo; costos ocultos para empleado.
- **Observaciones:** incluir regresión de ETAPA 2 y ETAPA 13 cuando exista.

---

### ETAPA 6 — Categorías

**Criterio de cierre:** categorías reales creadas, editadas, activadas/desactivadas y eliminadas con validaciones correctas.

#### 6.1 — Auditoría funcional de categorías
- **Descripción:** probar CRUD, activación, slug, orden, imagen y persistencia.
- **Objetivo:** detectar botones sin operación y datos inconsistentes.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** cada acción; recarga; catálogo público; móvil.
- **Observaciones:** revisar duplicados de nombre/slug.

#### 6.2 — Eliminación segura y asociaciones
- **Descripción:** corregir el conteo de productos asociados para incluir también productos inactivos antes de permitir eliminar.
- **Objetivo:** no dejar productos sin categoría por una validación incompleta.
- **Depende de:** 6.1
- **Estado:** Pendiente
- **Pruebas:** categoría con producto activo; con producto inactivo; sin productos; eliminar y recargar.
- **Observaciones:** `getProductCount()` actual usa solo productos activos.

---

### ETAPA 7 — Marcas

**Criterio de cierre:** marcas reales con CRUD, activación, asociaciones y persistencia correctos.

#### 7.1 — Auditoría funcional de marcas
- **Descripción:** probar CRUD, activación, slug, orden, imagen, home público y persistencia.
- **Objetivo:** detectar fallas y botones sin operación.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** cada acción; recarga; página pública; móvil.
- **Observaciones:** revisar duplicados y marcas inactivas.

#### 7.2 — Eliminación segura y asociaciones
- **Descripción:** incluir productos inactivos en el conteo antes de eliminar una marca.
- **Objetivo:** evitar productos huérfanos.
- **Depende de:** 7.1
- **Estado:** Pendiente
- **Pruebas:** marca con producto activo/inactivo; sin productos; eliminar.
- **Observaciones:** mismo patrón que categorías.

---

### ETAPA 8 — Géneros

**Criterio de cierre:** géneros reales con CRUD, activación, asociaciones y persistencia correctos.

#### 8.1 — Auditoría funcional de géneros
- **Descripción:** probar CRUD, activación, imagen, filtro en productos y eliminación segura incluyendo productos inactivos.
- **Objetivo:** confirmar que la clasificación por género funciona de punta a punta.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** crear/editar/desactivar/eliminar; producto asociado; catálogo; recarga.
- **Observaciones:** aplicar el mismo criterio de conteo que categorías/marcas.

---

### ETAPA 9 — Gestión de pedidos

**Criterio de cierre:** el detalle de pedido muestra la información agrupada y clara, los estados de pago/preparación/envío/entrega no se confunden, y el tracking se edita, copia y persiste.

#### 9.1 — Auditoría del flujo actual y definición de estados
- **Descripción:** documentar los estados actuales (`payment_status`, `fulfillment_status`, `shipping_status`, estado de negocio) y definir cuáles son independientes.
- **Objetivo:** evitar que una acción de “confirmado” marque un pago como realizado.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** matriz de transiciones; revisión con datos reales de staging.
- **Observaciones:** hoy `confirmado` implica `payment_status = paid`; debe desacoplarse.

#### 9.2 — Backend de estados independientes
- **Descripción:** permitir actualizar pago, preparación, envío y entrega por separado, con validaciones y auditoría.
- **Objetivo:** que cada acción tenga un efecto único y comprensible.
- **Depende de:** 9.1
- **Estado:** Pendiente
- **Pruebas:** pago sin preparación; preparación sin pago; envío; entrega; cancelación; stock; emails.
- **Observaciones:** conservar compatibilidad con pedidos existentes y la RPC de stock.

#### 9.3 — Tracking editable, copiable y persistente
- **Descripción:** campo dedicado de transportista y tracking con edición, guardado, copia al portapapeles y persistencia.
- **Objetivo:** que el tracking sea fácil de consultar y compartir.
- **Depende de:** 9.2
- **Estado:** Pendiente
- **Pruebas:** guardar; recargar; copiar; pedido sin tracking; permisos.
- **Observaciones:** hoy se usa un modal genérico y no hay botón de copia para tracking.

#### 9.4 — Rediseño del detalle de pedido
- **Descripción:** organizar en bloques: identificación, cliente, productos, pago, preparación, envío/tracking, notas e historial; layout responsive.
- **Objetivo:** evitar información desordenada y acciones duplicadas.
- **Depende de:** 9.2, 9.3
- **Estado:** Pendiente
- **Pruebas:** escritorio/móvil; pedido largo; estados; acciones; accesibilidad básica.
- **Observaciones:** mantener el listado y filtros actuales.

#### 9.5 — Navegación desde clientes y listado
- **Descripción:** permitir abrir un pedido desde el historial de cliente y desde alertas del Dashboard.
- **Objetivo:** reducir pasos para tareas frecuentes.
- **Depende de:** 4.5, 9.4
- **Estado:** Pendiente
- **Pruebas:** deep link; filtros; volver; recarga.
- **Observaciones:** coordinar con ETAPA 4.

#### 9.6 — Pruebas de pedidos
- **Descripción:** unitarias/integración/E2E de estados, tracking, stock, emails y persistencia.
- **Objetivo:** cerrar la etapa con evidencia.
- **Depende de:** 9.1–9.5
- **Estado:** Pendiente
- **Pruebas:** cada transición; pedido manual; pedido web; recarga; permisos de empleado.
- **Observaciones:** verificar que no se dupliquen descuentos de stock.

---

### ETAPA 10 — Secciones del home

**Criterio de cierre:** activar, desactivar y ordenar secciones funciona y se refleja exactamente en el home, incluso si todas quedan desactivadas.

#### 10.1 — Corregir fallback de secciones desactivadas
- **Descripción:** distinguir “no hay filas” de “hay filas pero todas inactivas”; no volver a semillas cuando el admin desactivó todo.
- **Objetivo:** respetar la configuración real del admin.
- **Depende de:** 1.8
- **Estado:** Pendiente
- **Pruebas:** todas activas; algunas; todas inactivas; sin filas; recarga; ISR.
- **Observaciones:** `getStorefront()` hoy usa `remoteSections.length > 0 ? active : seed`.

#### 10.2 — Persistencia y orden de secciones
- **Descripción:** probar guardado, orden, activación y reflejo público con Supabase y localStorage.
- **Objetivo:** confirmar que no hay cambios solo visuales.
- **Depende de:** 10.1
- **Estado:** Pendiente
- **Pruebas:** reordenar; activar/desactivar; recargar; reiniciar sesión; home público.
- **Observaciones:** incluir las secciones `hero`, `categories`, `featured`, `offers`, `newArrivals`, `brands`, `about`, `instagram`, `contact`.

#### 10.3 — Regresión de banners y anclas
- **Descripción:** verificar que los destinos de banners sigan funcionando con las anclas del home.
- **Objetivo:** no romper el trabajo ya completado.
- **Depende de:** 10.1
- **Estado:** Pendiente
- **Pruebas:** destinos a secciones, categorías, marcas, ruta personalizada; home con anclas.
- **Observaciones:** el selector de destinos ya fue implementado en `32cbf6c`.

---

### ETAPA 11 — Vía Cargo

**Criterio de cierre:** existe una integración real si la API oficial lo permite; si no, solo se ofrece la opción manual de transportista/tracking sin simular servicios.

#### 11.1 — Investigación de la API oficial de Vía Cargo
- **Descripción:** buscar documentación oficial, endpoints, autenticación, cotización, creación de envíos, etiquetas y tracking; registrar requisitos comerciales.
- **Objetivo:** no inventar endpoints ni prometer una integración inexistente.
- **Depende de:** 9.4
- **Estado:** Pendiente
- **Pruebas:** documento con fuentes oficiales; pruebas contra sandbox si existe.
- **Observaciones:** si no hay API pública o credenciales, la subtarea automática queda **Bloqueada** y se informa.

#### 11.2 — Vía Cargo como transportista manual
- **Descripción:** agregar Vía Cargo a la lista de transportistas y permitir cargar tracking manual, con persistencia y copia.
- **Objetivo:** ofrecer una alternativa real aunque no haya integración automática.
- **Depende de:** 9.3, 11.1
- **Estado:** Pendiente
- **Pruebas:** seleccionar Vía Cargo; guardar tracking; recargar; mostrar en admin; copiar.
- **Observaciones:** no mostrar botones de cotización/etiqueta si no están conectados.

#### 11.3 — Integración automática (condicional)
- **Descripción:** implementar cotización/creación/etiqueta/tracking solo si la API oficial y las credenciales están disponibles.
- **Objetivo:** automatizar el flujo sin datos falsos.
- **Depende de:** 11.1
- **Estado:** Bloqueada hasta contar con documentación y credenciales
- **Pruebas:** sandbox/producción; errores; timeouts; logs sin secretos.
- **Observaciones:** variables de entorno solo server-side; no exponer tokens.

#### 11.4 — Configuración de envíos sin botones falsos
- **Descripción:** revisar la pantalla de configuración de envíos y distinguir “configurado”, “no configurado” y “manual”.
- **Objetivo:** que el admin sepa qué funciona realmente.
- **Depende de:** 11.2, 11.3
- **Estado:** Pendiente
- **Pruebas:** proveedor configurado/no configurado; guardar; recargar; empleado sin acceso a configuración.
- **Observaciones:** la configuración actual mezcla estado del servidor con valores locales; corregir lo necesario para esta etapa.

---

### ETAPA 12 — Auditoría de acciones

**Criterio de cierre:** toda acción relevante de admin/empleado queda registrada con identidad de sesión, antes/después, fecha, módulo y referencia; el historial se puede filtrar y es inmutable para cuentas comunes.

#### 12.1 — Extender el esquema de auditoría
- **Descripción:** ampliar `audit_log` con `actor_id`, `actor_name`, `actor_role`, `module`, `description`, `order_number`, `before_data`, `after_data`, `ip` y metadatos; índices por fecha/actor/módulo.
- **Objetivo:** unificar la auditoría global sin crear tablas duplicadas.
- **Depende de:** 1.1, 1.3
- **Estado:** Pendiente
- **Pruebas:** migración; inserciones; consultas por filtros; append-only.
- **Observaciones:** `order_activity_log` se conserva para el historial visible del pedido; la auditoría administrativa usa `audit_log`.

#### 12.2 — Servicio de auditoría y registro de acciones
- **Descripción:** registrar altas/ediciones/bajas en productos, categorías, marcas, géneros, pedidos, clientes, banners, home, empleados y costos; guardar antes/después y redactar datos sensibles.
- **Objetivo:** saber quién hizo qué, cuándo y sobre qué registro.
- **Depende de:** 12.1
- **Estado:** Pendiente
- **Pruebas:** cada módulo genera registro; actor correcto; sin contraseñas/tokens; pedidos con `order_number`; antes/después.
- **Observaciones:** el actor sale de la sesión firmada, nunca del body. No registrar contraseñas, hashes, tokens ni secretos.

#### 12.3 — API de auditoría admin-only
- **Descripción:** endpoint paginado con filtros por empleado, pedido, tipo de acción, módulo y rango de fechas.
- **Objetivo:** consultar el historial sin exponerlo a empleados.
- **Depende de:** 12.2
- **Estado:** Pendiente
- **Pruebas:** filtros; paginación; 403 para empleado; orden descendente; exportación si se define.
- **Observaciones:** no permitir update/delete desde la API.

#### 12.4 — UI de auditoría y actividad reciente
- **Descripción:** agregar historial global y por empleado; reemplazar “Actividad reciente” del Dashboard para incluir acciones de todos los módulos.
- **Objetivo:** dar visibilidad operativa al administrador.
- **Depende de:** 12.3
- **Estado:** Pendiente
- **Pruebas:** Dashboard; filtros; detalle de empleado; responsive; enlaces a pedido/registro.
- **Observaciones:** “Empleados” queda al final del menú; la auditoría puede ser una pestaña o subsección admin-only.

#### 12.5 — Integridad y pruebas de auditoría
- **Descripción:** bloquear update/delete para cuentas comunes, validar append-only y evitar suplantación de actor.
- **Objetivo:** que el historial sea confiable.
- **Depende de:** 12.1–12.4
- **Estado:** Pendiente
- **Pruebas:** intento de borrar/modificar; body con actor falso; empleado sin acceso; admin sí; RLS.
- **Observaciones:** `service_role` puede escribir por diseño; la autorización de la API debe ser estricta.

---

### ETAPA 13 — Margen de ganancia

**Criterio de cierre:** la sección se llama “Margen de ganancia”, el costo es exclusivo del admin, las fórmulas son correctas y el costo histórico no cambia retroactivamente.

#### 13.1 — Renombrar y reorganizar la sección
- **Descripción:** reemplazar “Rentabilidad” por “Margen de ganancia” en Dashboard/UI y ajustar textos, filtros y reportes.
- **Objetivo:** alinear el lenguaje con el negocio.
- **Depende de:** 12.4
- **Estado:** Pendiente
- **Pruebas:** Dashboard; reporte impreso/PDF; filtros mensual/anual; responsive.
- **Observaciones:** no cambiar fórmulas en esta tarea, solo denominación y presentación.

#### 13.2 — Costo exclusivo del administrador
- **Descripción:** ocultar costo y margen a empleados en UI/API; impedir escritura de `cost_cents` por empleado; mantener `/api/admin/product-costs` admin-only.
- **Objetivo:** cumplir la restricción financiera.
- **Depende de:** 1.9, 12.2
- **Estado:** Pendiente
- **Pruebas:** empleado no ve campo; petición manual no modifica; endpoint 403; admin sí; catálogo público sin costo.
- **Observaciones:** también revisar dumps/exportaciones y logs de auditoría.

#### 13.3 — Snapshot histórico en todos los pedidos
- **Descripción:** guardar `cost_cents` al crear pedidos manuales y al reemplazar ítems de un pedido; verificar la RPC web.
- **Objetivo:** que el margen use el costo del momento de la venta.
- **Depende de:** 13.1
- **Estado:** Pendiente
- **Pruebas:** pedido manual; pedido web; cambio de costo posterior; edición de ítems; recarga.
- **Observaciones:** hoy `createManualOrder` y la edición de ítems no siempre completan `order_items.cost_cents`.

#### 13.4 — Eliminar el respaldo con costo actual
- **Descripción:** calcular margen solo con snapshots; si un pedido antiguo no tiene costo, excluirlo o marcarlo como incompleto en lugar de usar el costo actual.
- **Objetivo:** no alterar ventas pasadas al cambiar costos.
- **Depende de:** 13.3
- **Estado:** Pendiente
- **Pruebas:** pedido histórico sin snapshot; cambio de costo; margen no cambia; mensaje de datos incompletos.
- **Observaciones:** evaluar backfill solo si se documenta como aproximación; no inventar costos históricos.

#### 13.5 — Margen por producto vendido
- **Descripción:** mostrar por producto: precio de venta, costo, ganancia bruta por unidad, margen porcentual y unidades vendidas; filtros por período.
- **Objetivo:** explicar el rendimiento real del catálogo.
- **Depende de:** 13.2–13.4
- **Estado:** Pendiente
- **Pruebas:** fórmulas; productos sin ventas; productos sin costo; redondeo; exportación.
- **Observaciones:** fórmulas: ganancia bruta = precio − costo; margen % = ganancia / precio × 100. No usar costo actual para ventas históricas.

#### 13.6 — Pruebas y restricciones de margen
- **Descripción:** unitarias/integración/E2E de fórmulas, snapshots, permisos y reportes.
- **Objetivo:** cerrar la etapa con evidencia.
- **Depende de:** 13.1–13.5
- **Estado:** Pendiente
- **Pruebas:** admin/empleado; pedidos con y sin costo; cambio de costo; reporte; recarga.
- **Observaciones:** incluir regresión de ETAPA 1 y ETAPA 2.

---

### ETAPA 14 — Auditoría general y cierre

**Criterio de cierre:** seguridad, RLS, roles, permisos, responsive, rendimiento, persistencia y pruebas quedan verificados; no quedan botones simulados en el alcance del panel.

#### 14.1 — Auditoría de seguridad, RLS y roles
- **Descripción:** revisar RLS de todas las tablas, grants, funciones `security definer`, accesos anónimos/autenticados, cookies, CSRF, rate limits y manejo de secretos.
- **Objetivo:** evitar escalamiento y fugas.
- **Depende de:** 1–13
- **Estado:** Pendiente
- **Pruebas:** matriz rol × operación; intentos directos a Supabase; pruebas de RLS; escaneo de endpoints.
- **Observaciones:** no exponer `service_role` al cliente.

#### 14.2 — Auditoría CRUD integral y persistencia
- **Descripción:** recorrer todos los módulos con admin y empleado; verificar crear/editar/eliminar/activar/recargar.
- **Objetivo:** detectar botones sin operación y datos que no persisten.
- **Depende de:** 1–13
- **Estado:** Pendiente
- **Pruebas:** E2E por módulo; Supabase y localStorage; recarga; reinicio de sesión.
- **Observaciones:** registrar hallazgos y corregirlos o documentarlos.

#### 14.3 — Resolver pantallas CMS no persistentes
- **Descripción:** `Nosotros`, `Contacto` y la parte local de `Configuración` muestran éxito sin guardar; implementar persistencia real o deshabilitar claramente la acción.
- **Objetivo:** cumplir “no dejar botones que aparenten funcionar”.
- **Depende de:** 14.2
- **Estado:** Pendiente
- **Pruebas:** guardar; recargar; ver público; reiniciar sesión; empleado/admin.
- **Observaciones:** evaluar si entra en el alcance o se documenta como deuda técnica aprobada. No simular.

#### 14.4 — Responsive, accesibilidad y rendimiento
- **Descripción:** revisar panel en móvil/tablet, foco, contraste, teclado, tablas grandes, imágenes y tiempos de carga.
- **Objetivo:** una experiencia usable y profesional.
- **Depende de:** 14.2
- **Estado:** Pendiente
- **Pruebas:** Lighthouse básico; viewports; navegación por teclado; imágenes optimizadas.
- **Observaciones:** no introducir dependencias innecesarias.

#### 14.5 — Suite final de pruebas y despliegue
- **Descripción:** unitarias, integración, E2E, build, migraciones y smoke test en producción.
- **Objetivo:** cerrar con evidencia y producción estable.
- **Depende de:** 14.1–14.4
- **Estado:** Pendiente
- **Pruebas:** `npm test`, `npm run build`, migraciones revisadas, smoke test de rutas críticas.
- **Observaciones:** no desplegar migraciones sin respaldo y revisión. Verificar el dominio Vercel; el dominio propio sigue bloqueado por DNS.

#### 14.6 — Documentación y cierre
- **Descripción:** actualizar README, README de migraciones, matriz de permisos, significado de límites y decisiones de Vía Cargo.
- **Objetivo:** dejar el proyecto mantenible.
- **Depende de:** 14.5
- **Estado:** Pendiente
- **Pruebas:** revisión de documentación contra código y producción.
- **Observaciones:** incluir el estado final de cada tarea en este checklist.

---

## Tarea independiente — Optimización de filtros en Perfumes

**Solicitud:** mejorar la visualización, espaciado y ancho de filtros en la página pública `/perfumes`, sin perder funcionalidad; corregir el desplazamiento automático hacia arriba al seleccionar; verificar escritorio/tablet/móvil.  
**Alcance exclusivo:** `src/app/perfumes/PerfumesClient.tsx`, componente reutilizado `SearchBar` sólo porque se renderiza dentro del filtro, prueba E2E `e2e/perfumes-filters.spec.ts`, este checklist. No se modifican comercial, Supabase, datos, rutas ni estilos globales.  
**Estado:** Completada  
**Causa raíz confirmada:** `FilterSection`, `CheckboxItem` recibían tipos de componente recién creados en cada render de `PerfumesClient`. React desmontaba/remontaba sus subárboles al cambiar `filters`; el contenedor con `overflow-y-auto` perdía su `scrollTop`, volviendo al inicio. `FiltersContent` es un elemento `<div>`, no un tipo de componente recién creado. Reproducción previa con checkbox nth5: scroll interno `300 → 0`, scroll de página estable, posición documento inicial + altura inalteradas; después `300 → 300`, checkbox + página sin moverse. No existía `scrollTo`, `scrollIntoView`, cambio de `key`, cambio de altura ni restauración propia que explicara el reset. También `SearchBar` conservaba query interno que antes sólo se limpiaba accidentalmente por remontar.  
**Corrección:** `FilterSection`, `CheckboxItem` estables fuera del render; `FilterSection`, `CheckboxItem`, `SearchBar`, controles no remontados; resultados re-renderizan con `key` + `id` estables. `SearchBar` acepta `value` opcional; `/perfumes` lo conecta a `filters.search`. Se conservan `key`, `toggleArrayFilter`, `updateFilter`, `resetFilters`, `filterProducts`, `sortProducts`, `genderOptions`, `brands`, `sizes`, `olfactoryFamilies`, `priceRange`, `onlyOffers`, `onlyNew`, `onlyInStock`, `sortBy`, `activeFiltersCount`, conteos y consulta existente. `resetFilters` limpia checkboxes, búsqueda, precio, orden + filtros iniciales; `hasAnyFilters` permite acceder a limpieza total cuando sólo búsqueda/rango de precio están activos.  
**Mejora visual:** panel `w-64 → w-[22rem]`; contenedor público `max-w-7xl → max-w-[100rem]`; `gap-12 → gap-8`; `max-w-7xl` no global; checkbox `w-full`, `min-w-0`, `break-words`, `leading-snug`, `items-start`, `shrink-0`, `gap-3`, `py-2`, estado checked + hover claro; secciones `w-full`, títulos, espaciado; ordenar `w-[15rem]`, `min-w-[14rem]`, alineación; `scrollbar-thin` + `pr-3`, scroll independiente conservado; móvil `max-w-sm → w-[min(100%,32rem)]`, `p-4`, `overscroll-contain`, `max-w-full`, overflow horizontal evitado, `sm:p-6`, distribución adaptable; modal `role=dialog`, `aria-modal`, `aria-label`. Tipografía no reducida.  
**Componentes modificados:** `PerfumesClient`, `FilterSection`, `CheckboxItem`, `FiltersContent`, `SearchBar`, sidebar, modal, toolbar, `sort`; `ProductGrid`, `products`, `filterProducts`, `sortProducts`, Supabase no modificados.  
**Pruebas obligatorias:** reproducción scroll `300 → 300` inner + page; seleccionar consecutivamente; verificar checked + resultados; remover individual; limpiar todo; búsqueda + reset; categoría; género; marca; tamaño; familia; precio; oferta; nuevo; stock; orden; scroll; overflow; desktop `1440×900`, tablet `768×1024`, celular `390×844`. E2E permanente + regresiones unitarias + production build.  
**Resultado verificado:** `npx vitest run`: **322/322**. `npx playwright test e2e/perfumes-filters.spec.ts`: **3/3**. Filtros `3/3` + `staff` `1/1` + catálogo `1/1`. `npx playwright test e2e/store.spec.ts e2e/staff.spec.ts e2e/perfumes-filters.spec.ts` + baseline comparison: mismos **3 fallos preexistentes + 2 skipped** en `store.spec`, idénticos sin mis cambios; `staff` + filtros + catálogo verdes. Fallos baseline: localStorage no poblada con backend Supabase; `Ventas confirmadas` inexistente; carrito drawer no visible; no se toca por alcance. Production build correcta. No puedo inspección gráfica; verificación automatizada DOM/scroll/dimensiones/overflow. No incluir artifacts temporales.  
**Git/Producción actualizado tras commit + push.**  
**Base de datos:** ninguna migración; ningún RLS; ningún dato; ninguna variable; ningún secret.  
**Git:** commit descriptivo en `main`; push `origin/main`.  
**Producción:** pendiente verificar redeploy + smoke test; no inventar despliegue. No aplicar por Vercel sin credenciales seguras.  
**Stop:** no comenzar otras mejoras hasta aprobación del responsable.

---

## 4. Formato de reporte al terminar cada tarea

Cada tarea se informará con este formato:

1. **Cambios realizados**
2. **Archivos modificados**
3. **Cambios en base de datos** (migración, RLS, funciones, datos)
4. **Pruebas ejecutadas** (unitarias, integración, manuales)
5. **Git** (commit, hash, rama, push)
6. **Producción** (deploy, URL, smoke test)
7. **Checklist** (tarea marcada como completada y observaciones)

Al finalizar cada reporte: **detenerse y esperar confirmación** antes de comenzar la tarea siguiente.

---

## TAREA 1 independiente — CONFIGURACIÓN: auditoría, persistencia real, simplificación + funcionamiento por bloques

**Solicitud:** revisar cada recuadro/campo/opción `/admin/configuracion`; no campos informativos/disabled sin función; no duplicados; implementar útiles Supabase + render + reset/reload + saved + errors + dirty + no overwrite; eliminar innecesarios; separar Save; profesional; responsive; shipping no romper; no TAREA2.  
**Estado:** Completada (código + pruebas + push; producción no verificada).  
**Inventario y clasificación (antes):**  
- **Información general `storeName`,`tagline`,`description`.** `siteConfig.name/tagline/description`, `Footer`, no edición persistente; **implementar** `store_settings.page_content_configuracion`, editar `/admin/configuracion`, render Footer `storeName`,`tagline`,`description`,`copyright`; server + client length validation `storeName` required 120, `tagline` 180, `description` 500; merge current object + no overwrite otras keys. Layout metadata `Aventus Perfumería` no se migra retroactivamente; sólo Footer render verificado.  
- **Contacto `contactEmail`,`senderName`,`emailSubject`.** `contactEmail` duplica Contacto `page_content_contacto.email`, que es destino `/api/contact` (`CONTACT_EMAIL`/`ADMIN_EMAIL` fallback) + canales públicos; **remove**. `senderName` no está soportado `sendEmail`, `EMAIL_FROM` server; **remove**. `emailSubject` no existe soporte global, `/api/contact` usa `[Contacto]` + motivo + `sendEmail`; **remove**.  
- **Contacto `whatsapp`,`instagram`,`phone`,`address`,`mapsUrl`.** `page_content_contacto`, `/admin/contacto`, Contacto render + `/api/contact`, no duplicar. `phone` Contacto render. `email`. `city` no existía Contacto separado; `siteConfig.store.city`, Footer + Contacto disabled `city` en Config; **move** `city` a `page_content_contacto`, editar Contacto + render Contacto + Footer; no schema. `mapsUrl`.  
- **Contacto `hero*`.** ya en Contacto no duplicar.  
- **Nosotros.** `page_content_nosotros` + `/admin/nosotros`, no duplicar.  
- **Local físico `address`,`city`.** duplicados Contacto `address`,`city`, no duplicar. **`horarios`.** no es campo actual Config; Footer/Contacto/Nosotros usan `siteConfig.store.hours`, no inventar persistencia ni tocar Contacto horarios.  
- **Envíos `freeShipping`,`shippingCost`.** `shipping_free_threshold`,`shipping_default_cost`, `/api/shipping/costs`, `create_order_atomic`, checkout + `aventus-shipping-config` cache; **save independiente**; no reescribir shipping con general.  
- **Transportistas.** Andreani + `shipping_settings`, `/api/shipping/settings`, `getShippingProviderStatus`, env server, checkout filtering + order shipping provider; `Vía Cargo`,`OCA`,manual transportista no ser confundido; no borrar. `Gestión transportista` no duplicar.  
- **Estado integraciones.** `/api/integrations/status`, Supabase + Mercado Pago + email + Andreani + Google OAuth; read-only; no secretos; no `simulated`. `Google OAuth configured=true` es configuración Supabase Dashboard; render texto claro; no nueva conexión. Corregir nombre `Email transaccional (Resend)` → Brevo/Resend.  
- **Respaldo.** `/api/admin/product-costs`, `dbProducts`,`dbCategories`,`dbBrands`,`dbGenders`,`dbOrders`,`dbHomeSections`, `buildDump`,`collectCollections`,`downloadDump`,`describeDump`, `scripts/import-to-supabase`; `handleExportBackup`; conservar; no restringir employee UI + `/api/admin/product-costs` `requireAdmin`; no `service_role`.  
- **Campos removed:** disabled `contactEmail`,`senderName`,`emailSubject`,`whatsapp`,`instagram`,`phone`,`address`,`city`; hardcoded `contactEmail`,`senderName`,`emailSubject`,`EMPTY`; disabled titles; `Campos informativos`,`no persistidos`,`guarda solo envíos`, `no marca guardado`, `Guardar configuración`; `handleSave` → `handleSaveGeneral` + `handleSaveShipping`. No eliminar DB data.  
**Implementación:** Configuración `GeneralSettings`,`ShippingSettings`,`SaveState`; `savedGeneral`,`savedShipping`,`changedFields`, `changedGeneral`,`changedShipping`, `GENERAL_LABELS`,`SHIPPING_LABELS`; `loadError`, `generalError`,`shippingError`, `saving`,`saved`,`error`,`idle`; `SaveFooter` muestra `Campos modificados`, `Guardado correctamente`, `Sin cambios`, `Guardando`, `alert`; disabled sólo `saving` + no changes + no pending error, nunca por falta persistencia; validation; no `localStorage` como source shipping, sólo cache; no silent catch; no `setSaved` si API fail; GET+PUT re-read + merge + restore; `recordAudit` `configuracion_update` `page_content_configuracion`; revalidate `/ layout`.  
**API page-content:** `ALLOWED_KEYS configuracion`,`contacto`,`nosotros`; `page_content_configuracion`,`page_content_contacto`,`page_content_nosotros`; `validateConfiguracion`, `hasOwn`, no `value=null` for configuracion, `storeName`,`tagline`,`description`, extra keys preserve, trim; `requireAdmin` sólo `PUT key=configuracion`; `requireStaff` Contacto/Nosotros; `recordAudit` before/after; `revalidatePath`. No `DROP`, `TRUNCATE`, `DELETE`, no migration.  
**Supabase verificado:** `store_settings` `key`,`value`, `page_content_*`, `shipping_free_threshold`,`shipping_default_cost`; `page_content_configuracion` no existía; `page_content_contacto`,`page_content_nosotros`, shipping original restaurado; real `PUT/GET` + public Footer + `PATCH shipping` + restore; Contacto/Nosotros no modificados; no `VALIDATE`. **Test value temporal `Aventus Test Temporal`,`Tagline test temporal`,`Descripción test temporal`, shipping +1 restaurados;** `audit_log` append-only test eventos no pueden borrar; test-created temporal key cleanup no datos preexistentes; no temp script.  
**Tests:** `e2e/admin-configuracion.spec.ts` **5/5**; mocked API + real login + validation server + Cancel/error/saved/dirty/merge/responsive `1440`,`768`,`390`; real Supabase persistence + render + shipping + restore; unit **329**; `staff`, `admin-pedidos`, `perfumes` regressions; build production.  
**Archivos:** `src/app/admin/configuracion/page.tsx`, `src/components/layout/Footer.tsx`, `src/app/api/page-content/[key]/route.ts`, `src/app/admin/contacto/page.tsx`, `src/app/contacto/page.tsx`, `e2e/admin-configuracion.spec.ts`, este checklist. No se toca TAREA2.  
**Producción:** no deploy; no Vercel credentials; `origin/main`.  

---

## TAREA 2 PENDIENTE — AUDITORÍA (no iniciada, esperando aprobación TAREA1)

Mejorar `/admin/auditoria` **sólo después aprobación**. No implementar.  
**Requisitos conservados:** Acciones + Ver datos + Before/After + actividad + roles + fecha + módulo + elemento + quién + qué + campo + old/new + empty + no objetos vacíos + no códigos + no mutación histórica + `audit_log` append-only.  
**Traducción español acción:** insert→Creó, update→Modificó, delete→Eliminó, login→Inició sesión, status change→Cambió estado, price update→Modificó precio, shipping→tracking, etc; acciones reales inventariar.  
**Valores:** pending→Pendiente, paid→Pagado, shipped→Despachado, delivered→Entregado, cancelled→Cancelado, active→Activo, inactive→Inactivo, discrepancia/preparando/despachado etc reales; no traducir UUID/keys salvo etiqueta; precios `formatPrice`, stock unidades; histórico original intacto.  
**Diffs:** formatter reutilizable; arrays/json; null/empty; unknown fields; no HTML injection. No avanzar.  

---

## Tarea independiente — Pedidos: confirmación de pago, historial, Vía Cargo, estado unificado + detalle profesional

**Solicitud:** Confirmar pago con diálogo + anti-duplicados; pago `paid`, fecha real, historial payment; paid→discrepancia→paid; no confundir estado actual / historial / `payment_paid_at`; remover sólo botón redundante Vía Cargo; unificar `OrderStatus` + `shipping_status` en seis estados + cancelado legacy; sync `fulfillment_status`; preservar logística; responsive + layout + permisos + Supabase + pedidos existentes.  
**Estado:** Completada (código + pruebas + push; producción no verificada).  
**Diagnóstico:** antes, Confirmar pago no pedía confirmación; no había inFlight; `payment_paid_at` sólo si null; paid→discrepancia→paid no renueva; eventos payment in `order_activity_log`, `order_status_history`, `audit_log`, pero UI no renderizaba `order_activity_log`; pago `PaymentStatus=pending/partial/paid/refunded/expired/discrepancy/rejected`; `payment_paid_at`, `payment_amount_paid_cents`, `payment_updated_at`, `payment_transaction_ref`, `payment_notes`; Envío `shipping_status=sin_preparar/preparando/despachado/en_transito/entregado/problema`; `fulfillment_status=awaiting_payment/processing/ready_for_pickup/shipped/delivered/cancelled`; `OrderStatus=no-concretado/confirmado/enviado/entregado/cancelado`; `shipping_carrier`, `shipping_tracking_code`, `shipping_dispatched_at`, dirección/CP/localidad/provincia; **no `shipping_delivered_at`**, pero Fecha entrega se deriva real `order_activity_log shipping_status_changed→entregado`, nunca `updated_at`. Hay pedidos históricos con combinaciones inconsistentes; no se reescriben ni se eliminan. Botón **Vía Cargo** sólo `shipping.carrier="Vía Cargo"`; transportista ya permite Vía Cargo + tracking; Andreani `/create`,`/label`, quote, etc. separado condicionado + no se elimina backend. Dashboard/filters/alerts, emails, `order_status_history`, append-only + roles `requireStaff` + `recordAudit`; empleado `internalNotes` + `refunded` server-denied; reembolsos `requireAdmin`.  

**Solución:** `confirmOrderPayment` atómico `UPDATE orders ... WHERE payment_status <> 'paid'` + verificar fila + insertar `payment_confirmed` una vez; no-op si paid; `amountPaid` total; `payment_amount_paid_cents=total_cents`; `payment_paid_at=payment_updated_at=server now`; `payment_updated_by=null`; pago `paid`; resto `order_activity_log` payment_status_changed + payment_confirmed + payment_amount_changed + historial; `payment_paid_at` conserva confirmación anterior en discrepancia y renueva al volver `paid`; no borrar; no `order_status_history` eliminar. Frontend Confirmar pago sólo si no paid; diálogo exacto `¿Está seguro de que desea confirmar el pago de este pedido?`; `Cancelar`,`Confirmar pago`; Cancelar no PATCH; Confirmar `payment.paid + amountPaid=total`; `paymentConfirmInFlightRef` + `paymentConfirming` + disabled; `patchQueueRef` serializa patches; `patchOrder` recarga `orders` + `selected` sin recargar página; toast `Pago confirmado`; `payment_paid_at` visible `Fecha de confirmación efectiva`; explica histórico si no currently paid; payment current + history `details` + old→new + actor + fecha; states Pendiente/Pago parcial/Pagado/Reembolsado/Cancelado(`expired`)/Discrepancia/Rechazo.  

**Estado unificado:** seis `sin_preparar Pedido no concretado`, `preparando Pedido preparando`, `despachado Despachado`, `en_transito En tránsito`, `entregado Entregado`, `problema Problema`; `cancelado Pedido cancelado` séptimo legacy no entre los seis; no `fulfillment` tercer selector; no `Estado de envío`; `handleOrderFlowChange`. `shippingToFulfillment`: sin_preparar→awaiting_payment/processing preservando, preparando→processing, despachado/en_transito→shipped, entregado→delivered, problema→preservar no inventar, cancelado→cancelled; `cancelado` stock `stock_released` release once + sold/stock restaurar; reactivar `stock_released` reserve once + no negativo; cancelado `payment_status` legacy se mantiene + admin semántica actual; cancelación con `order_status_history` + `order_activity_log`; `payment` independiente no `confirmado` fuerza paid; `domainToDbStatus` confirmado no paid; `orderMapping`. `shipping_carrier`,`shipping_tracking_code`,`shipping_dispatched_at`,`Fecha entrega`,`ship_street`,`ship_postal_code`,`ship_city`,`ship_province`,`tracking`, transportista separados. `ORDER_STATUS_VALUES`, `PAYMENT_STATUS_VALUES`, `SHIPPING_STATUS_VALUES`, `FULFILLMENT_STATUS_VALUES`, `Conflict` no inventar; `PaymentStatus`, `ShippingStatus`, `FulfillmentStatus`, `OrderStatus` sin cambios DB. Andreani `fulfillment_status=shipped`. **Vía Cargo button eliminado**, transportista `Vía Cargo`, `OCA`, `Otro`, tracking; no backend removido.  

**Layout:** `Información general`, `Información del cliente`, `Productos`, `Pago`, `Envío`, `Observaciones`, `imagen`,`name`,`quantity`,`unitPrice`,`subtotal`, payment method/amount/state/date/transaction + selector, shipping data + tracking copy; responsive; no overflow; `role=dialog` ya existe; no campos repetidos; `internalNotes` admin-only; no crear pedido tocado.  
**Supabase:** no migración; no RLS; no tabla; no `shipping_delivered_at`; no datos eliminados/editados retroactivos; schemas `orders`,`order_activity_log`,`order_status_history`,`audit_log`, checks remotos verificados; pedidos reales renderizados read-only; `order_activity_log` append-only. No se afirma migración `0028`.  
**Archivos:** `src/app/admin/pedidos/page.tsx`, `src/lib/server/ordersService.ts`, `src/lib/orderMapping.ts`, `src/types/index.ts`, `src/app/api/admin/orders/[id]/route.ts`, `src/app/api/shipping/andreani/create/route.ts`, `e2e/admin-pedidos.spec.ts`, test `ordersService`, este checklist.  
**Pruebas:** `npx vitest run`; build; Playwright `admin-pedidos` **5/5**; Confirm Cancel no PATCH; Confirm one `paid` + `amountPaid` + no duplicate; Confirmar pago + `payment_paid_at` + `payment_confirmed` + paid→discrepancia→paid + concurrencia + no-op + invalid; shipping six + sync + tracking + dispatch + cancel + reactivar + stock + invalid; `shipping + payment` independiente; existing cancel tests; staff permissions; desktop/tablet/mobile; build.  
**Git:** commit + push `origin/main`.  
**Producción:** no deploy verificado; no `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`.  

---

## 5. Reglas permanentes

- No implementar dos tareas a la vez.
- No modificar archivos ajenos a la tarea salvo que sea técnicamente indispensable.
- No duplicar tablas ni funcionalidades existentes.
- No agregar dependencias innecesarias.
- No simular funcionalidades ni dejar botones sin operación real.
- No exponer `service_role`, contraseñas, tokens ni secretos al frontend.
- No eliminar datos existentes sin respaldo y autorización.
- No aplicar migraciones en producción sin revisión previa.
- Mantener el proyecto únicamente con Aventus Perfumería.
- Si una tarea queda bloqueada, detenerse, documentar el bloqueo y pedir instrucciones.

---

## 6. Estado global

| Etapa | Estado | Tareas |
|-------|--------|--------|
| 0 — Diagnóstico | Completada | 0.1, 0.2 |
| 1 — Empleados | Pendiente | 10 |
| 2 — Límites | Pendiente | 10 |
| 3 — Teléfono | Pendiente | 5 |
| 4 — Clientes | Pendiente | 6 |
| 5 — Productos | Pendiente | 6 |
| 6 — Categorías | Pendiente | 2 |
| 7 — Marcas | Pendiente | 2 |
| 8 — Géneros | Pendiente | 1 |
| 9 — Pedidos | Pendiente | 6 |
| 10 — Home | Pendiente | 3 |
| 11 — Vía Cargo | Pendiente/Bloqueada parcialmente | 4 |
| 12 — Auditoría | Pendiente | 5 |
| 13 — Margen | Pendiente | 6 |
| 14 — Cierre | Pendiente | 6 |

**Próximo paso:** aprobar este plan y las decisiones de la sección 1.3. Luego comenzar únicamente con **ETAPA 1, tarea 1.1**.
