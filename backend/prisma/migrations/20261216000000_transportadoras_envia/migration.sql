-- Transportadoras que Envia.com ofrece en Colombia y que faltaban en la tienda.
-- Entran apagadas: el admin las activa en /admin/envios cuando las use.
-- Urbanas (mismo día, solo en ciudad): Mensajeros Urbanos, Cabify, Welivery.
-- Internacionales: FedEx, DHL Express.
INSERT INTO "shipping_carriers" ("code", "name", "trackingUrl", "enviaCode", "isActive", "sortOrder", "updatedAt") VALUES
  ('mensajeros_urbanos', 'Mensajeros Urbanos', 'https://mensajerosurbanos.com/',        'mensajerosUrbanos', false, 52, CURRENT_TIMESTAMP),
  ('cabify',             'Cabify',             'https://cabify.com/co',                 'cabify',            false, 54, CURRENT_TIMESTAMP),
  ('welivery',           'Welivery',           'https://welivery.com.co/',              'welivery',          false, 56, CURRENT_TIMESTAMP),
  ('fedex',              'FedEx',              'https://www.fedex.com/es-co/home.html', 'fedex',             false, 80, CURRENT_TIMESTAMP),
  ('dhl',                'DHL Express',        'https://www.dhl.com/co-es/home.html',   'dhl',               false, 85, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Código en Envia de las que ya existían (solo si el admin no lo ha puesto).
UPDATE "shipping_carriers" SET "enviaCode" = 'interRapidisimo' WHERE "code" = 'interrapidisimo' AND "enviaCode" IS NULL;
UPDATE "shipping_carriers" SET "enviaCode" = 'serviEntrega'    WHERE "code" = 'servientrega'    AND "enviaCode" IS NULL;
UPDATE "shipping_carriers" SET "enviaCode" = 'coordinadora'    WHERE "code" = 'coordinadora'    AND "enviaCode" IS NULL;
UPDATE "shipping_carriers" SET "enviaCode" = 'tcc'             WHERE "code" = 'tcc'             AND "enviaCode" IS NULL;
