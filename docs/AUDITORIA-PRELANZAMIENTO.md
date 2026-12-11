# Auditoría prelanzamiento — Kaes Store

> Rama `auditoria-prelanzamiento` (28 commits sobre `main` en `af8d669`). Hecha del 2026-12-10 al 2026-12-11.
> Nada de esta rama está desplegado: subirla y desplegarla es decisión del dueño (sección 9).

## 1. Veredicto

**Lista para vender con MercadoPago una vez fusionada y desplegada esta rama, tras cargar productos reales y hacer las tareas manuales de la sección 7.**

Los dos riesgos críticos (llaves publicadas en GitHub y avisos de pago falsos de Wompi) están resueltos: el dueño rotó las llaves y el código está en esta rama. Los pagos, el stock y los permisos resistieron todas las pruebas, incluidos 200 clientes simultáneos y una carrera por la última unidad. Lo que falta es de negocio y legal: productos reales, revisión de un abogado y la decisión sobre la factura con tu contador.

## 2. Preparación estimada

| | Antes (2026-12-10) | Después (esta rama desplegada) |
|---|---|---|
| Seguridad | 55 % — llaves públicas en GitHub, webhook de Wompi falsificable, multer vulnerable | 95 % — quedan mejoras menores (S11, S12, S14) |
| Pagos y stock | 85 % — ya eran idempotentes y con bloqueo | 95 % — probados bajo carga y en carrera |
| Calidad y pruebas | 60 % — sin lint, una prueba caducada | 90 % — lint, formato y prueba de humo del Worker en el CI, 754 + 92 + 253 pruebas |
| Operación | 50 % — `.env` local con llaves reales, base equivocada en Railway | 85 % — el backend se niega a arrancar mal configurado; guía al día |
| Legal | 70 % — textos buenos pero con aviso de borrador y datos desactualizados | 85 % — falta la revisión de un abogado y quitar el aviso |
| **Total** | **≈ 60 %** | **≈ 90 %** |

El 10 % restante no se puede hacer desde el código: productos reales, revisión legal, decisión sobre la facturación y las casillas de la sección 7.

## 3. Hallazgos de seguridad

Severidad: **CRÍTICO** (alguien puede robar dinero, datos o tomar el control hoy) · **ALTO**
(daño serio con algo de esfuerzo) · **MEDIO** (daño limitado o requiere acceso previo) · **BAJO**
(buena práctica).

| # | Sev. | Qué era | Cómo lo explotaría alguien | Cómo se arregla | Estado |
|---|------|---------|----------------------------|-----------------|--------|
| S1 | CRÍTICO | Los commits públicos `1117c77` y `87d781c` (4–5 may 2026) pusieron en `backend/.env.example` llaves reales: base de datos Neon, `JWT_*`, Cloudinary, MercadoPago, Wompi `prv_prod`, Stripe `sk_live`. | Lee el historial en GitHub y entra a la base de datos o fabrica una sesión de admin. | Rotar todas las llaves. Reescribir el historial no sirve: ya pudo copiarse. | **Mitigado** 2026-12-10 (el dueño rotó todo). Pendiente: avisar a soporte de Wompi. |
| S2 | CRÍTICO | El webhook de Wompi confiaba en el contenido del evento y aceptaba eventos aunque Wompi estuviera apagado. En Railway el secreto tenía un valor de ejemplo que es público en el historial. | Firma un evento falso con el secreto de ejemplo y marca su pedido como pagado sin pagar. | El estado y el monto se consultan a la API de Wompi; los secretos de ejemplo cuentan como "sin configurar"; con Wompi apagado se ignora el webhook. | **Corregido** `e9ff250` + variables `WOMPI_*` borradas en Railway. Se activa al desplegar esta rama. |
| S3 | ALTO | `backend/.git`: un repositorio escondido con un commit que guardaba `.env.bak` con llaves de producción. | Si esa carpeta se sube o se comparte, se filtran las llaves. | Borrar la carpeta. | **Corregido** (borrada 2026-12-10). |
| S4 | ALTO | `backend/.env` local tenía `NODE_ENV=production`, llaves reales de pago y la base de producción. | Un `pnpm run dev` "de prueba" cobra de verdad o toca datos reales. | Mover las llaves reales a `~/kaes-secretos/` y dejar un `.env` solo local. | **Corregido** 2026-12-10 (fuera del repositorio). |
| S5 | ALTO | `multer` 1.4.5-lts.2: los avisos públicos CVE-2025-47935 y CVE-2025-47944 afectan a multer < 2.0.1. | Envía una subida malformada al comprobante de transferencia y tumba el API. | Actualizar a multer 2.x y responder 400 a subidas malformadas. | **Corregido** `4d8820c` (multer 2.5, con tests del multer real). |
| S6 | MEDIO | El callback de Addi confía en el cuerpo del aviso (protegido solo con usuario y contraseña) y, si no trae monto, no lo compara. | Con la contraseña del callback se aprueba un pedido sin monto. | Exigir monto en las aprobaciones, ignorar el callback si Addi no está configurado y rechazar contraseñas de menos de 24 caracteres. Addi no tiene API para consultar la solicitud. | **Corregido** `95e08a3`. |
| S7 | — | ~~El portal de staff recibe costos y ganancias.~~ **Falso positivo:** `sanitizeStaffResponse` (`staff.middleware.js`) borra `costPrice`, `unitCost`, comisiones y `profit` de toda respuesta del portal, y hay tests que lo cubren. | — | — | Sin acción. |
| S8 | MEDIO | Si se borra la fila de `tax_settings`, el IVA vuelve a 19 % sin avisar (`GENERAL_RATE`). Tú no eres responsable de IVA. | No es un ataque: un error de configuración cobraría 19 % de más. | Tasa por defecto `TAX_DEFAULT_RATE` (0) y aviso `tax.settings_missing` en el log. | **Corregido** `6bd7474`. |
| S9 | MEDIO | `astro` 7.4.1 con avisos; `css-what` < 8.1.0 con 3 moderados. | Riesgo bajo en esta configuración. | astro 7.4.8 (trae las correcciones, ≥ 7.4.7; la 7.4.14 rompía el Worker). `css-what` solo lo usa `svgo` para tus propios SVG al construir: riesgo nulo, se acepta. | **Corregido** `dea162f` (css-what aceptado). |
| S10 | BAJO | `backend/Dockerfile` corría como root; el de la raíz no. | Si alguien rompe el proceso, tendría permisos de root en el contenedor. | Usuario `node` en los dos; `.dockerignore` excluye `.env*`. | **Corregido** `488655c` (no se pudo construir la imagen aquí: Docker sin servicio). |
| S11 | BAJO | La CSP no limita `script-src`. Hoy no hay XSS: todos los datos de clientes se escapan. | Solo importaría si apareciera un XSS. | Agregar `script-src` con hashes o nonces cuando haya tiempo. | Pendiente (puede esperar). |
| S12 | BAJO | Los límites de intentos (rate limit) viven en memoria: se reinician con cada despliegue y no se comparten entre réplicas. | Fuerza bruta un poco más rápida justo tras un reinicio. | Aceptable con una sola réplica. Revisar si escalas. | Aceptado. |
| S13 | — | ~~El job diario del IVA alertaría siempre con tasa 0 %.~~ **Falso positivo:** `checkTaxRate` ya devuelve `not_applicable` con tasa 0, y hay un test que lo cubre. | — | — | Sin acción. |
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
| `6bd7474` | IVA por defecto 0 % (S8). |
| `95e08a3` | Callback de Addi más estricto (S6). |
| `4d8820c` | multer 2.5 (S5). |
| `0ff5806` | astro 7.4.14 (S9). **Reemplazado por `dea162f`** (7.4.8). |
| `488655c` | Dockerfile de `backend/` sin root (S10). |
| `307dc15` | Limpieza: plantilla `.continue/`, `AddToCart.tsx` y `TrinityLogo.astro` (sin uso), `@nanostores/react` (sin uso); `backend/tsconfig.json` ya no dice commonjs. |
| `ec58b05` | README real del proyecto (raíz) y del frontend (antes era la plantilla de Astro). |
| `9205896`, `fab0afd` | ESLint y Prettier en los dos paquetes, más `astro check`. Arreglados los avisos reales: imports sin uso, un try/catch inútil y `rel="noopener noreferrer"`. |
| `407f8fa` | **Solo formato** (Prettier). Se ignora en `git blame` gracias a `18ff449`. |
| `3775e96` | En el CI, lint y formato bloquean; `astro check` es informativo (171 avisos de tipos del DOM, ninguno es un fallo real). |
| `f0ca4a6` | Direcciones, **paso A**: códigos DANE (DIVIPOLA) guardados en cada dirección y pedido de invitado; la factura los usa primero; el mantenimiento completa las direcciones antiguas; `city`/`department` ya no se escriben. La migración solo agrega y copia, no borra. El **paso B** (borrar las columnas) está explicado en `docs/MIGRACION-DIRECCIONES-PASO-B.md`. |
| `622374a` | Manejo de errores: un JSON roto o demasiado grande responde en español (antes, mensaje técnico en inglés), y un error después de empezar a responder ya no intenta responder dos veces. El resto estaba bien: todos los controladores pasan sus errores al manejador central, los 5xx van a Sentry sin mostrar detalles y los errores de Prisma y servicios externos están traducidos. |
| `944ab13` | Índice de direcciones por cliente. |
| `dea162f` | astro fijado en 7.4.8 (7.4.14 rompía el Worker) y prueba de humo del Worker en el CI. |
| (fuera de git) | Se borró `backend/.git`, un repositorio escondido con llaves (S3). |

Se mantienen los dos Dockerfiles: Railway detecta solo el de la carpeta raíz del servicio, y los dos ya son iguales.

## 5. Pruebas de carga y rendimiento

Todo se corrió **en este computador** (backend en modo producción, PostgreSQL 16 local, pool de 5 conexiones como en Railway, pagos simulados con la misma función que usan los avisos de MercadoPago). Nada tocó la tienda real ni las pasarelas. Producción será algo más lenta (Neon y Railway están en otros servidores), pero el margen es amplio.

**Clientes simultáneos (60 s cada prueba, cada cliente con su propia IP):**

| Prueba | Peticiones/s | Respuesta típica | 95 % de las respuestas en menos de | Errores del servidor |
|---|---|---|---|---|
| 50 navegando | 80 | 12 ms | 23 ms | 0 |
| 100 navegando | 161 | 8 ms | 25 ms | 0 |
| 200 navegando | 319 | 7 ms | 27 ms | 0 |
| 200 comprando a la vez (pico) | 504 | 10–34 ms | 89–164 ms | 0 |

En el pico, crear un pedido tarda 34 ms típicos. Los rechazos "429" que aparecieron son el freno contra abusos (300 peticiones y 20 pedidos por IP cada 15 min): los clientes simulados compraban cada pocos segundos, un ritmo de robot. Un cliente real no llega a esos límites.

**Carrera por la última unidad:** una prenda con stock 1, 50 pedidos y 100 aprobaciones de pago simultáneas (cada una repetida, como cuando la pasarela reenvía el aviso). Resultado: **1** pedido confirmado, **49** marcados "pago aprobado sin stock — contactar y reembolsar" (aparecen con el filtro *Necesita revisión* del panel y llegan a Sentry), **50** avisos repetidos ignorados, y el stock terminó en **0**, nunca negativo. Todo en medio segundo.

**Cobertura de las pruebas automáticas:** el 74 % del código del backend se ejecuta en alguna prueba. Las partes de dinero están por encima del 85 % (pagos 90 %, stock 97 %, IVA 95–100 %). Lo menos cubierto: correos (34 %) y panel admin (41 %), de menor riesgo.

**Índices de la base:** bien elegidos. Se agregó el de direcciones por cliente (`944ab13`). Para más adelante (con decenas de miles de pedidos): un índice para la revisión de "primera compra" del cupón por correo.

**Worker de Cloudflare:** al probarlo en local se descubrió que **astro 7.4.14 daba error 500 en todas las páginas**. Se fijó astro 7.4.8, que incluye las correcciones de seguridad, y el CI ahora arranca el Worker y pide una página (`dea162f`). Con 7.4.8, las 16 páginas probadas responden igual que la versión en línea. El tiempo por página en local (~55 ms) es casi todo del simulador: un archivo estático tarda lo mismo. La CPU real se ve en Cloudflare → Workers → kaes-frontend → Metrics → *CPU time* (debe quedar bajo 10 ms).

**Velocidad en el celular** (simulación tipo Lighthouse: 4G lenta y procesador 4 veces más lento, sin caché):

| Página | Contenido principal visible (LCP) | Saltos de diseño (CLS) | Peso |
|---|---|---|---|
| Inicio | 1,0 s | 0 | 123 KB |
| Catálogo | 0,5–1,0 s | 0 | 116 KB |
| Producto | 0,5 s | 0 | 117 KB |
| Carrito | 0,5 s | 0 | 138 KB |
| Checkout | 0,5 s | 0,002 | 192 KB |

Google califica como "bueno" un LCP de 2,5 s o menos y un CLS de 0,1 o menos. Los productos de prueba no tenían fotos: cuando cargues los reales, pasa la tienda por **pagespeed.web.dev** para confirmar el peso de las imágenes.

## 6. Pendiente o que necesita tu decisión

**Legal (Ley 1480 y Ley 1581)** — revisado contra los artículos 47, 50 y 51 de la Ley 1480 y la Ley 1581 con el Decreto 1377. Se agregaron a la privacidad los plazos de respuesta (10 y 15 días hábiles), los proveedores reales y el uso real de cookies (`e2af956`). Ya cumplían: retracto de 5 días hábiles, reversión del pago, garantía legal, datos del vendedor, casilla de aceptación **sin marcar** con enlaces a las tres políticas, y total con envío antes de pagar.
1. **Aviso "Borrador — pendiente de revisión legal"** visible en las tres páginas legales. Recomendación: que un abogado las lea (una consulta corta basta) y luego quitar el aviso. Quitarlo sin revisión es tu decisión.
2. **Retracto y costo del envío original:** la política dice que en el retracto no se devuelve el envío original. El artículo 47 pide devolver "el dinero pagado" sin descuentos; pregúntale al abogado si eso incluye el envío.
3. **Plazos de negocio** en `site-config.js`: cambios en 30 días, despacho en 1 a 3 días hábiles y aviso de defectos en 30 días. Confírmalos: lo que diga la página te obliga.

**Facturación electrónica (DIAN)** — el sistema está listo y apagado. Como persona natural no responsable de IVA, en principio no estás obligado a facturar mientras cumplas las condiciones del artículo 437 del Estatuto Tributario. Si decides facturar, la DIAN te trata como obligado, y algunas fuentes indican que pasar de 3.500 UVT de ingresos te obliga. **Pregúntale a tu contador** antes de encenderlo. Mientras siga apagado, el checkout ya no ofrece "factura a tu nombre" (`7db857b`).
Fuentes: [DUR 1625, art. 1.6.1.4.3](https://estatuto.co/dur/1.6.1.4.3), [Gerencie: personas naturales obligadas a facturar electrónicamente](https://www.gerencie.com/personas-naturales-obligadas-a-facturar-electronicamente.html).

**Negocio:**
- Cargar productos reales. Hoy el único producto en producción es "producto de prueba", desactivado.
- Cargar el **costo** de cada producto, para que el panel de ganancias sea real.
- Crear el cupón **TRINITY** en producción (10 %, solo primera compra) con su fecha de fin. El anuncio de la tienda lo promete.
- Crear las redes sociales y pegarlas en `/admin/redes`.
- Medios de pago: MercadoPago cubre tarjetas, PSE y efectivo, que es el estándar en Colombia. Como respaldo, la **transferencia manual** ya está programada; solo hay que llenar las variables `BANK_TRANSFER_*`.

**Técnico (puede esperar):** paso B de direcciones (una semana después del despliegue), CSP con `script-src` (S11), Prisma 6 y Express 5 (S14), Sentry en el frontend (dijiste "después"), y un índice para el cupón por correo cuando haya decenas de miles de pedidos.

## 7. Checklist manual

**Ya, antes de todo**
- [ ] **Cloudinary** → Settings → API Keys: **borra la clave que pegaste en el chat** el 2026-12-10 (la que empieza por `7827…`).
- [ ] **Wompi** → soporte (formulario o correo): avisa que la llave `prv_prod` se publicó en GitHub en mayo de 2026 y pide que la anulen. Tu cuenta no te deja entrar: pide también que la desbloqueen.

**Para desplegar esta rama** (en este orden)
- [ ] **Neon** → proyecto → Branches → *Create branch* desde `main`, con el nombre `antes-auditoria-2026-12-XX`. Es la copia de seguridad.
- [ ] **GitHub** → kevinenciso2020/kaes-ecomerce → *Pull requests* → *New* → base `main`, compare `auditoria-prelanzamiento`. Espera a que el CI quede verde y luego *Merge*. Al fusionar, Cloudflare despliega el frontend solo.
- [ ] **Railway** → proyecto → servicio `kaes-ecomerce` → *Deployments* → *Deploy* (o pídemelo: `railway up` desde una copia limpia de `main`). Al arrancar aplica dos migraciones pequeñas que no borran nada.
- [ ] Comprueba: la tienda abre, `/admin` te deja entrar, y en Railway → Logs no hay `env.insecure` ni errores.
- [ ] **Railway** → Settings → Source: reconecta el repositorio si quieres que se despliegue solo (hoy no lo hace).

**Cloudflare**
- [ ] Workers & Pages → `kaes-frontend` → *Deployments*: el último build de `main` debe estar verde.
- [ ] Una semana después: Metrics → *CPU time*. La mediana debe quedar bajo 10 ms; si no, avísame.

**Railway**
- [ ] Variables: cada vez que cambies la clave de Neon, confirma que `DATABASE_URL` y `DIRECT_URL` terminan en `/neondb`. Si no, el backend ahora no arranca y te enteras enseguida.
- [ ] Observability o Logs: una vez por semana, busca `payment.needs_review` y `level: error`.

**Neon**
- [ ] Settings → revisa cuántos días de historial para restaurar te da tu plan, y crea una rama de respaldo antes de cada cambio grande.
- [ ] Una semana después del despliegue: paso B de direcciones (`docs/MIGRACION-DIRECCIONES-PASO-B.md`).

**MercadoPago**
- [ ] Tus integraciones → `kaes-store` → Webhooks: la URL debe ser `https://api.kaes-simplyeternal.co/api/v1/payments/webhook`, con el evento *Pagos*.
- [ ] Haz una compra real pequeña después del despliegue y reembólsala. Comprueba que la orden pase a "Pagado" y luego a "Reembolsada" y que el stock vuelva. **No** inicies sesión en MercadoPago con tu propia cuenta al pagar.

**Addi y transferencia** (opcionales)
- [ ] Addi: solo si firmas con ellos. La contraseña del callback debe tener 24 caracteres o más, o el aviso se rechaza.
- [ ] Transferencia: llena `BANK_TRANSFER_*` en Railway y pon `BANK_TRANSFER_ENABLED=true`.

**Sentry**
- [ ] Alerts → crea una alerta por correo para "nuevo problema" en el proyecto del backend. Los pagos que necesitan revisión llegan ahí.

**GitHub**
- [ ] Settings → Branches → *Add rule* para `main`: exigir que el CI pase antes de fusionar. Así un error como el de astro 7.4.14 no llega a la tienda.
- [ ] Settings → Code security → activa *Secret scanning* y *Push protection*: GitHub bloquea un push que traiga llaves.

**DIAN** (solo si tu contador dice que factures)
- [ ] Sigue `docs/FACTURACION_ELECTRONICA.md`: RUT con responsabilidad 52, certificado de firma, registro del software, set de pruebas y resolución de numeración.

**Después de cargar productos**
- [ ] pagespeed.web.dev con la página de inicio y una de producto: revisa el peso de las fotos.

## 8. Plan de mantenimiento

| Cada | Qué | Dónde |
|---|---|---|
| Día | Pedidos con "Necesita revisión" (pagos sin stock, reembolsos) | Admin → Órdenes → filtro |
| Semana | Errores nuevos | Sentry |
| Semana | Que el CI de `main` esté verde | GitHub → Actions |
| Mes | Actualizaciones de seguridad: `pnpm audit --prod` en `backend/` y `frontend/` (o pídemelo) | Terminal |
| Mes | Que exista una rama de respaldo reciente | Neon → Branches |
| Trimestre | Revisar las páginas legales y la fecha de "última actualización" | `site-config.js` |
| Año | Rotar `JWT_SECRET`, `JWT_REFRESH_SECRET` y `SSR_API_KEY`. Cierra todas las sesiones; `SSR_API_KEY` debe cambiar a la vez en Railway y en Cloudflare. | Railway, Cloudflare |
| Año | Con tu contador: si tus ingresos te obligan a facturar | DIAN |
| Cada cambio de clave de Neon | Confirmar `/neondb` en las variables de Railway | Railway |

Al actualizar Astro u otra dependencia del frontend, el CI ahora arranca el Worker y pide una página: si queda en rojo, **no fusiones**.

## 9. Resumen de commits (para decidir la fusión)

Los 28 commits están separados por tema: cualquiera se puede revertir con `git revert <commit>`. `main` no ha cambiado desde que empezó la rama, así que la fusión no tiene conflictos.

| Tema | Commits |
|---|---|
| Seguridad de pagos | `e9ff250` Wompi · `95e08a3` Addi · `6bd7474` IVA 0 % por defecto |
| Seguridad general | `4d8820c` multer · `488655c` Docker sin root · `ffb34f1` arranque seguro en producción · `622374a` errores |
| Frontend | `0ff5806` → `dea162f` astro 7.4.8 · `7db857b` factura solo si está activa |
| Base de datos | `f0ca4a6` direcciones DIVIPOLA (paso A) · `944ab13` índice de direcciones |
| Calidad y CI | `9205896`, `fab0afd` ESLint y Prettier · `407f8fa` formato · `18ff449` blame · `3775e96` CI · `8d3d540` prueba caducada |
| Limpieza y documentación | `307dc15` · `ec58b05` · `e2af956` legal · `84e67df` guía y variables · `32ec8b4` paso B · `8818ac9`, `4d62645`, `f42186a`, `4bafc81` y este informe |

**Riesgos al fusionar:** dos migraciones pequeñas, que solo agregan columnas y un índice y no borran nada; haz antes la copia de Neon. Además, el backend ahora **se niega a arrancar** con una configuración insegura; la configuración actual de Railway se verificó y cumple todas las reglas.
