/**
 * Transportadoras que Envia.com ofrece en Colombia (GET /available-carrier/CO/0/1),
 * con su logo oficial en public/envios/ (descargado del CDN de Envia).
 *  - code:      código de la transportadora en la tienda (tabla shipping_carriers).
 *  - enviaCode: código que usa Envia en su API.
 *  - scope:     'nacional' | 'urbano' (mismo día, solo en ciudad) | 'internacional'.
 */
export const ENVIA_CARRIERS = [
  {
    code: 'interrapidisimo',
    enviaCode: 'interRapidisimo',
    name: 'Interrapidísimo',
    logo: '/envios/interrapidisimo.svg',
    scope: 'nacional',
  },
  {
    code: 'servientrega',
    enviaCode: 'serviEntrega',
    name: 'Servientrega',
    logo: '/envios/servientrega.svg',
    scope: 'nacional',
  },
  {
    code: 'coordinadora',
    enviaCode: 'coordinadora',
    name: 'Coordinadora',
    logo: '/envios/coordinadora.svg',
    scope: 'nacional',
  },
  { code: 'tcc', enviaCode: 'tcc', name: 'TCC', logo: '/envios/tcc.svg', scope: 'nacional' },
  {
    code: 'mensajeros_urbanos',
    enviaCode: 'mensajerosUrbanos',
    name: 'Mensajeros Urbanos',
    logo: '/envios/mensajeros-urbanos.svg',
    scope: 'urbano',
  },
  { code: 'cabify', enviaCode: 'cabify', name: 'Cabify', logo: '/envios/cabify.svg', scope: 'urbano' },
  { code: 'welivery', enviaCode: 'welivery', name: 'Welivery', logo: '/envios/welivery.svg', scope: 'urbano' },
  { code: 'fedex', enviaCode: 'fedex', name: 'FedEx', logo: '/envios/fedex.svg', scope: 'internacional' },
  { code: 'dhl', enviaCode: 'dhl', name: 'DHL Express', logo: '/envios/dhl.svg', scope: 'internacional' },
]

const norm = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase()

/** Logo de una transportadora por su código en la tienda o en Envia (null si no hay). */
export const carrierLogo = (codeOrEnviaCode) => {
  const key = norm(codeOrEnviaCode)
  if (!key) return null
  const found = ENVIA_CARRIERS.find((c) => c.code === key || norm(c.enviaCode) === key)
  return found ? found.logo : null
}
