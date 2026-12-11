-- Índice para buscar las direcciones de un cliente (y para borrar en cascada).
-- La tabla es pequeña: crearlo toma milisegundos.
CREATE INDEX "addresses_userId_idx" ON "addresses"("userId");
