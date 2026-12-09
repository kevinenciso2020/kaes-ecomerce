-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('LABEL_CREATED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'EXCEPTION', 'RETURNED');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "carrierCode" VARCHAR(40),
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "estimatedDeliveryAt" TIMESTAMP(3),
ADD COLUMN     "shipmentProvider" VARCHAR(20),
ADD COLUMN     "shipmentStatus" "ShipmentStatus",
ADD COLUMN     "shippedAt" TIMESTAMP(3),
ADD COLUMN     "trackingNumber" VARCHAR(60),
ADD COLUMN     "trackingSyncedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "shipping_carriers" (
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "trackingUrl" VARCHAR(300),
    "enviaCode" VARCHAR(40),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipping_carriers_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" "ShipmentStatus" NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "location" VARCHAR(200),
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "source" VARCHAR(20) NOT NULL,
    "eventKey" VARCHAR(200),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shipment_events_eventKey_key" ON "shipment_events"("eventKey");

-- CreateIndex
CREATE INDEX "shipment_events_orderId_occurredAt_idx" ON "shipment_events"("orderId", "occurredAt");

-- CreateIndex
CREATE INDEX "orders_trackingNumber_idx" ON "orders"("trackingNumber");

-- CreateIndex
CREATE INDEX "orders_shipmentStatus_idx" ON "orders"("shipmentStatus");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_carrierCode_fkey" FOREIGN KEY ("carrierCode") REFERENCES "shipping_carriers"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Transportadoras por defecto (el admin las activa/desactiva y ajusta en /admin/envios).
-- El enlace de rastreo es la página de cada transportadora; si se cambia por una
-- que acepte el número de guía, se escribe {guia} donde debe ir.
INSERT INTO "shipping_carriers" ("code", "name", "trackingUrl", "isActive", "sortOrder", "updatedAt") VALUES
  ('interrapidisimo', 'Interrapidísimo',          'https://www.interrapidisimo.com/',   true,  10, CURRENT_TIMESTAMP),
  ('servientrega',    'Servientrega',             'https://www.servientrega.com/',      true,  20, CURRENT_TIMESTAMP),
  ('coordinadora',    'Coordinadora',             'https://coordinadora.com/',          true,  30, CURRENT_TIMESTAMP),
  ('envia_colvanes',  'Envía (Colvanes)',         'https://envia.co/',                  true,  40, CURRENT_TIMESTAMP),
  ('tcc',             'TCC',                      'https://tcc.com.co/',                true,  50, CURRENT_TIMESTAMP),
  ('deprisa',         'Deprisa',                  'https://www.deprisa.com/',           false, 60, CURRENT_TIMESTAMP),
  ('472',             '4-72',                     'https://www.4-72.com.co/',           false, 70, CURRENT_TIMESTAMP),
  ('mensajero',       'Mensajero propio / local', NULL,                                 true,  90, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
