-- Paso A (expandir) de "quitar city/department y guardar códigos DIVIPOLA".
-- No borra nada: las columnas viejas se eliminan en una migración posterior.

-- 1) Direcciones antiguas que solo tenían las columnas viejas: copiar a las nuevas.
UPDATE "addresses" SET "departamento" = "department"
WHERE "departamento" = '' AND COALESCE("department", '') <> '';

UPDATE "addresses" SET "municipio" = "city"
WHERE "municipio" = '' AND COALESCE("city", '') <> '';

-- 2) Las columnas viejas dejan de ser obligatorias (el código ya no las escribe).
ALTER TABLE "addresses" ALTER COLUMN "city" DROP NOT NULL;
ALTER TABLE "addresses" ALTER COLUMN "department" DROP NOT NULL;

-- 3) Códigos DANE del departamento y del municipio.
ALTER TABLE "addresses" ADD COLUMN "departamentoCode" VARCHAR(2);
ALTER TABLE "addresses" ADD COLUMN "municipioCode" VARCHAR(5);
