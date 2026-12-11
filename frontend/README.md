# Kaes Store — frontend

Astro 7 con `output: 'server'` desplegado en **Cloudflare Workers** (`wrangler.jsonc`), con islas
React y estado en nanostores. Visión general del proyecto: [`../README.md`](../README.md).

```bash
pnpm install
PUBLIC_API_URL=http://localhost:3001/api/v1 pnpm run dev   # http://localhost:4321
pnpm test                                                  # Vitest + jsdom
PUBLIC_API_URL=… pnpm run build && pnpm exec wrangler dev  # el Worker real, en local
```

## Dónde está cada cosa

| Ruta | Qué |
|---|---|
| `src/pages/` | Rutas en español: `/productos`, `/carrito`, `/checkout`, `/perfil`, `/pedido`, `/admin/*`, `/equipo/*` |
| `src/layouts/` | `BaseLayout.astro` y `ShopLayout.astro` |
| `src/components/` | Componentes; los del panel en `components/admin/` |
| `src/lib/api.js` | **Único** cliente del API (cookies, renovación de sesión, reintentos) |
| `src/stores/` | `auth`, `cart` (localStorage para invitados) y `coupon` |
| `src/middleware.js` | Redirección `www` → dominio, guardia de `/admin`, caché del borde y cabeceras de seguridad |
| `src/lib/security-headers.js` + `public/_headers` | Cabeceras de seguridad: **deben coincidir** |
| `src/lib/site-config.js` | Datos del negocio para las páginas legales |

## Variables

Ver `.env.example`.

- `PUBLIC_API_URL` y `SITE_URL` se fijan al **construir**: si cambian, hay que volver a desplegar.
- `SSR_API_KEY` (secreto, mismo valor que en el backend) y `ADMIN_SSR_GUARD` son variables de
  **runtime** del Worker.
