# Kaes Store — *simply eternal*

Tienda de ropa online en Colombia: [kaes-simplyeternal.co](https://kaes-simplyeternal.co).

| Parte | Tecnología | Dónde corre |
|---|---|---|
| `frontend/` | Astro 7 (SSR) + islas React + nanostores | Cloudflare Workers (se despliega solo con cada push a `main`) |
| `backend/` | Express 4 + Prisma 5, JavaScript ESM | Railway (Docker), API en `api.kaes-simplyeternal.co` |
| Base de datos | PostgreSQL | Neon |
| Pagos | MercadoPago (activo), Wompi, Addi y transferencia manual (apagados hasta poner sus llaves) | — |
| Otros | Cloudinary (imágenes), Resend (correo), Sentry (errores), Envia (rastreo), DIAN (factura electrónica, apagada) | — |

Son dos paquetes **pnpm** independientes (sin workspace). Cada uno tiene su `pnpm-lock.yaml`.

## Empezar en local

Requisitos: Node ≥ 22.12, `corepack enable` y un PostgreSQL **local** (nunca la base de producción).

```bash
# backend
cd backend
cp .env.example .env          # y pon DATABASE_URL/DIRECT_URL de tu Postgres local, NODE_ENV=development
pnpm install
pnpm exec prisma migrate deploy
pnpm run db:seed              # colores, tallas y categorías
pnpm run dev                  # http://localhost:3001

# frontend (otra terminal)
cd frontend
pnpm install
PUBLIC_API_URL=http://localhost:3001/api/v1 pnpm run dev   # http://localhost:4321
```

## Pruebas

```bash
cd backend  && pnpm test      # unitarias + integración (Prisma simulado, sin base)
cd backend  && TEST_DATABASE_URL=postgresql://…localhost…/kaes_test pnpm run test:db   # ⚠️ BORRA esa base
cd frontend && pnpm test
```

El CI (`.github/workflows/ci.yml`) corre todo esto, revisa que las migraciones coincidan con
`schema.prisma`, construye el frontend y audita dependencias.

## Documentación

- [`CLAUDE.md`](CLAUDE.md): arquitectura detallada (capas, dinero, autenticación, caché).
- [`AGENTS.md`](AGENTS.md): comandos y despliegue.
- [`docs/LANZAMIENTO.md`](docs/LANZAMIENTO.md): pasos manuales antes de vender.
- [`docs/PAGOS.md`](docs/PAGOS.md): cuentas de pago y dónde va cada llave.
- [`docs/FACTURACION_ELECTRONICA.md`](docs/FACTURACION_ELECTRONICA.md): factura electrónica DIAN.
- [`docs/AUDITORIA-PRELANZAMIENTO.md`](docs/AUDITORIA-PRELANZAMIENTO.md): auditoría de seguridad y calidad.

## Secretos

Ningún valor real va en el repositorio, que es **público**. Las llaves de producción viven en
Railway (backend) y en Cloudflare (frontend). Los `.env.example` solo llevan valores de ejemplo.
