# Auditoría prelanzamiento — Kaes Store

> Documento vivo: se completa fase por fase en la rama `auditoria-prelanzamiento`.
> Fecha de inicio: 2026-12-10. Las secciones marcadas *pendiente* se llenan en las fases 3 a 5.

## 1. Veredicto

*Pendiente (fase 5).* Avance hasta ahora: los dos riesgos críticos encontrados (claves publicadas en
GitHub y avisos de pago falsos de Wompi) ya están mitigados en producción por el dueño, y el
arreglo de código de Wompi está en esta rama.

## 2. Preparación estimada

*Pendiente (fase 5).*

## 3. Hallazgos de seguridad

Severidad: **CRÍTICO** (alguien puede robar dinero, datos o tomar el control hoy) · **ALTO**
(daño serio con algo de esfuerzo) · **MEDIO** (daño limitado o requiere acceso previo) · **BAJO**
(buena práctica).

| # | Sev. | Qué era | Cómo lo explotaría alguien | Cómo se arregla | Estado |
|---|------|---------|----------------------------|-----------------|--------|
| S1 | CRÍTICO | Los commits públicos `1117c77` y `87d781c` (4–5 may 2026) pusieron en `backend/.env.example` llaves reales: base de datos Neon, `JWT_*`, Cloudinary, MercadoPago, Wompi `prv_prod`, Stripe `sk_live`. | Lee el historial en GitHub y entra a la base de datos o fabrica una sesión de admin. | Rotar todas las llaves. Reescribir el historial no sirve: ya pudo copiarse. | **Mitigado** 2026-12-10 (el dueño rotó todo). Pendiente: avisar a soporte de Wompi. |
| S2 | CRÍTICO | El webhook de Wompi confiaba en el contenido del evento y aceptaba eventos aunque Wompi estuviera apagado. En Railway el secreto tenía un valor de ejemplo que es público en el historial. | Firma un evento falso con el secreto de ejemplo y marca su pedido como pagado sin pagar. | El estado y el monto se consultan a la API de Wompi; los secretos de ejemplo cuentan como "sin configurar"; con Wompi apagado se ignora el webhook. | **Corregido** `e9ff250` + variables `WOMPI_*` borradas en Railway. Falta desplegar el código. |
| S3 | ALTO | `backend/.git`: un repositorio escondido con un commit que guardaba `.env.bak` con llaves de producción. | Si esa carpeta se sube o se comparte, se filtran las llaves. | Borrar la carpeta. | **Corregido** (borrada 2026-12-10). |
| S4 | ALTO | `backend/.env` local tenía `NODE_ENV=production`, llaves reales de pago y la base de producción. | Un `pnpm run dev` "de prueba" cobra de verdad o toca datos reales. | Mover las llaves reales a `~/kaes-secretos/` y dejar un `.env` solo local. | **Corregido** 2026-12-10 (fuera del repositorio). |
| S5 | ALTO | `multer` 1.4.5-lts.2: los avisos públicos CVE-2025-47935 y CVE-2025-47944 afectan a multer < 2.0.1. `pnpm audit` no lo marcó, hay que confirmarlo al actualizar. | Envía una subida malformada al comprobante de transferencia (un invitado puede crear un pedido) y tumba el API. | Actualizar a multer 2.x (misma API). | Pendiente (fase 3). |
| S6 | MEDIO | El callback de Addi confía en el cuerpo del aviso (protegido solo con usuario y contraseña) y, si no trae monto, no lo compara. | Con la contraseña del callback se puede aprobar un pedido. | Exigir monto y consultar la solicitud en la API de Addi, o igualar el modelo de Wompi. Addi está apagado. | Pendiente (fase 3, se propondrá). |
| S7 | MEDIO | El portal de staff recibe `unitCost` y la ganancia de cada pedido (`staff.controller.js#presentOrder` solo oculta el pago). | Un colaborador ve tus costos y márgenes. | Quitar `profit` y `unitCost` en la vista de staff. | Pendiente (fase 3, cambia permisos: se propondrá). |
| S8 | MEDIO | Si se borra la fila de `tax_settings`, el IVA vuelve a 19 % sin avisar (`GENERAL_RATE`). Tú no eres responsable de IVA. | No es un ataque: un error de configuración cobraría 19 % de más. | Tasa por defecto configurable o 0, y alerta. | Pendiente (fase 3, toca IVA: se propondrá). |
| S9 | MEDIO | `astro` 7.4.1: 1 aviso bajo y 1 moderado (este solo afecta a `@astrojs/node`, no a Cloudflare). `css-what` < 8.1.0: 3 moderados. | Riesgo bajo en esta configuración. | Actualizar astro a 7.4.7 o más y su dependencia. | Pendiente (fase 3). |
| S10 | BAJO | `backend/Dockerfile` corre como root; el `Dockerfile` de la raíz no. Railway lo detecta automáticamente y falta confirmar cuál usa. | Si alguien rompe el proceso, tendría permisos de root en el contenedor. | Igualar los dos (usuario `node`) o dejar uno solo. | Pendiente (fase 3). |
| S11 | BAJO | La CSP no limita `script-src`. Hoy no hay XSS: todos los datos de clientes se escapan. | Solo importaría si apareciera un XSS. | Agregar `script-src` con hashes o nonces cuando haya tiempo. | Pendiente (puede esperar). |
| S12 | BAJO | Los límites de intentos (rate limit) viven en memoria: se reinician con cada despliegue y no se comparten entre réplicas. | Fuerza bruta un poco más rápida justo tras un reinicio. | Aceptable con una sola réplica. Revisar si escalas. | Aceptado. |
| S13 | BAJO | El job diario del IVA compara con el 19 % del Estatuto Tributario y avisará siempre que tu tasa sea 0 %. | Falsas alarmas. | Desactivar la comparación cuando la tasa es 0 % o configurarla. | Pendiente (fase 3). |
| S14 | BAJO | Prisma 5 ya no recibe mejoras (sí parches críticos por ahora). Express 4 sigue con soporte de seguridad. bcryptjs 2.4.3 está bien (el validador corta en 72 caracteres). | — | Prisma 6 y Express 5 después del lanzamiento, con pruebas. | Puede esperar. |

### Lo que se revisó y está bien

- **Sesión:** JWT de 15 min y refresh rotativo guardado con hash, con detección de reuso. Cookies `httpOnly` + `secure`. CSRF por `Origin`/`Referer` en toda escritura. Login con hash falso para no revelar si el correo existe. Código de recuperación de 6 dígitos, válido 10 min, con máximo 5 intentos. Cambiar la contraseña cierra todas las sesiones.
- **Autorización:** el rol de admin se confirma contra la base en cada petición. Un ADMIN no puede tocar a otros administradores; staff, IVA y redes son solo SUPER_ADMIN.
- **Pedidos ajenos (IDOR):** cada consulta filtra por dueño. Los invitados usan un token firmado que solo abre su propio pedido.
- **Dinero:**
  - Precios, cupones y envío se calculan en el servidor.
  - MercadoPago consulta cada pago a su API.
  - El procesamiento es idempotente (`PaymentEvent.eventKey`) y bloquea la fila del pedido.
  - Una transferencia no se aprueba dos veces y solo la aprueba un admin.
- **Campos internos:** `costPrice`, `unitCost` y las comisiones solo se piden en servicios de admin (salvo S7).
- **Archivos:** solo JPG/PNG/WEBP, verificados por contenido real, máximo 5 MB. Los comprobantes son privados (`authenticated`) en Cloudinary.
- **SQL:** todo `$queryRaw`/`$executeRaw` usa plantillas con parámetros; no hay inyección.
- **XSS:** todo `innerHTML` con datos de clientes pasa por `escapeHtml`, y el JSON embebido escapa `<`.
- **Caché del borde:** solo guarda inicio, catálogo y ficha de producto. Esas páginas no leen cookies, y `/admin` y `/equipo` están excluidos.
- **Cabeceras:** `security-headers.js` y `public/_headers` coinciden.
- **`x-ssr-key`:** solo se envía desde el servidor y se compara en tiempo constante.
- **Arranque en producción:** el backend no arranca si faltan variables obligatorias, si los secretos JWT tienen menos de 32 caracteres o si son iguales.
- **Errores:** el cliente solo ve "Error interno del servidor"; el detalle va a los logs y a Sentry.

## 4. Mejoras y limpieza

| Commit | Qué |
|--------|-----|
| `8d3d540` | La prueba de envíos usaba una fecha fija que caducó; ahora usa la hora actual. |
| `e9ff250` | Webhook de Wompi seguro (S2). |

## 5. Pruebas de carga

*Pendiente (fase 4).*

## 6. Pendiente o que necesita tu decisión

*Pendiente (fase 5).*

## 7. Checklist manual

*Pendiente (fase 5).* Ya anotado:
- [ ] Cloudinary → Settings → API Keys: **borrar la clave que se pegó en el chat** el 2026-12-10 (la que empieza por `7827…`).
- [ ] Soporte de Wompi: avisar que la llave `prv_prod` se publicó en mayo de 2026 y pedir que la anulen.

## 8. Plan de mantenimiento

*Pendiente (fase 5).*
