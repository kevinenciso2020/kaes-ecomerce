-- Cupones de primera compra: sólo valen si la cuenta o el correo no tienen pedidos pagados.
ALTER TABLE "coupons" ADD COLUMN "firstPurchaseOnly" BOOLEAN NOT NULL DEFAULT false;
