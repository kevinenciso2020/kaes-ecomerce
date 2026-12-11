# Direcciones: paso B (borrar `city` y `department`)

El **paso A** (commit `f0ca4a6`, migración `20261211090000_direcciones_divipola`) ya:
- copió `city`/`department` a `municipio`/`departamento` en direcciones antiguas,
- dejó de escribir las columnas viejas,
- agregó los códigos DANE (`departamentoCode`, `municipioCode`).

Este paso B **borra** las dos columnas viejas. Es irreversible sin copia de seguridad, por eso
no está en `prisma/migrations/` (Railway aplica esa carpeta sola al arrancar).

## Cuándo hacerlo

Cuando el paso A lleve **al menos una semana en producción** sin problemas.

## 1. Comprobar en Neon (SQL Editor, solo lectura)

```sql
-- Debe dar 0: ninguna dirección depende todavía de las columnas viejas.
SELECT count(*) FROM addresses
WHERE (departamento = '' AND COALESCE(department, '') <> '')
   OR (municipio    = '' AND COALESCE(city, '')       <> '');

-- Cuántas direcciones no tienen código DANE ('' = revisada y no reconocida).
SELECT count(*) FILTER (WHERE "municipioCode" IS NULL) AS sin_revisar,
       count(*) FILTER (WHERE "municipioCode" = '')    AS no_reconocidas
FROM addresses;
```

Si la primera consulta no da 0, **no sigas**: avísale al desarrollador.

## 2. Copia de seguridad

Neon → proyecto → **Branches** → *Create branch* desde `main`, con el nombre `antes-paso-b-AAAA-MM-DD`.

## 3. Cambio de código (lo hace el desarrollador, en una rama)

1. En `backend/prisma/schema.prisma`, modelo `Address`, borrar las líneas `city String?` y
   `department String?` (y su comentario).
2. Crear `backend/prisma/migrations/AAAAMMDDHHMMSS_quitar_city_department/migration.sql`:

   ```sql
   ALTER TABLE "addresses" DROP COLUMN "city";
   ALTER TABLE "addresses" DROP COLUMN "department";
   ```
3. Quitar los restos que leen `city`/`department` como respaldo:
   - `backend/src/services/order.service.js` (`address.department`, `address.city`)
   - `backend/src/validators/order.validator.js` (`address.city`, `address.department`)
   - `backend/src/services/einvoice/einvoice.service.js` (`addr.department`, `addr.city`)
   - `backend/src/config/addi.js` (`shippingAddress.city`)
   - `frontend/src/lib/sanitize.js`, `frontend/src/pages/pedido.astro`,
     `frontend/src/pages/perfil/ordenes/[id].astro`, `frontend/src/components/admin/ShippingAdmin.jsx`,
     `frontend/src/components/staff/StaffOrders.jsx`
   - `backend/tests/db/payments.db.test.js` (crea una dirección con `city`/`department`)
4. `pnpm test`, `pnpm run test:db` (con base desechable) y el chequeo de drift del CI en verde.

## 4. Desplegar

Al desplegar en Railway, `start:prod` aplica la migración. Si algo sale mal, restaurar la rama
de Neon del paso 2.
