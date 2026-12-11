// Equipo de la tienda (supervisores y colaboradores). Debe coincidir con
// backend/src/config/staff-permissions.js.

export const STAFF_ROLE_INFO = {
  SUPERVISOR: { label: 'Supervisor', plural: 'Supervisores', path: '/admin/supervisores' },
  COLLABORATOR: { label: 'Colaborador', plural: 'Colaboradores', path: '/admin/colaboradores' },
}

export const PERMISSION_INFO = {
  'orders.manage': {
    label: 'Pedidos',
    description:
      'Ver todos los pedidos y pasarlos a Preparando, Enviado o Entregado. No confirma pagos, no cancela ni reembolsa.',
  },
  'orders.prepare': {
    label: 'Preparar pedidos',
    description: 'Ver los pedidos pagados y marcarlos como Preparando o Enviado (con número de guía).',
  },
  'products.manage': {
    label: 'Productos y stock',
    description: 'Crear y editar productos, fotos, tallas y existencias. No ve el costo.',
  },
  'stock.update': {
    label: 'Actualizar stock',
    description: 'Cambiar las existencias de productos y tallas, sin tocar precios.',
  },
  'products.view': { label: 'Ver productos', description: 'Consultar el catálogo y las existencias, sin editar.' },
  'messages.read': { label: 'Mensajes', description: 'Leer los mensajes de contacto de los clientes.' },
  'coupons.create': { label: 'Cupones', description: 'Ver y crear cupones de descuento.' },
  'sales.view': {
    label: 'Ventas',
    description: 'Ver ventas y pedidos del día y de la semana, sin ganancias ni comisiones.',
  },
  'team.view': { label: 'Colaboradores', description: 'Ver a los colaboradores y lo que han hecho.' },
}

export const ROLE_PERMISSIONS = {
  SUPERVISOR: ['orders.manage', 'products.manage', 'messages.read', 'coupons.create', 'sales.view', 'team.view'],
  COLLABORATOR: ['orders.prepare', 'stock.update', 'products.view', 'messages.read'],
}

/** Opciones de duración al dar un permiso. */
export const DURATION_OPTIONS = [
  { value: 'unlimited', label: 'Ilimitado' },
  { value: '1', label: '1 día' },
  { value: '7', label: '7 días' },
  { value: '30', label: '30 días' },
  { value: '90', label: '90 días' },
  { value: 'date', label: 'Hasta una fecha…' },
]

/** Convierte la opción elegida al formato del API. `date` = 'YYYY-MM-DD' (fin de ese día, hora de Colombia). */
export const toDuration = (option, date) => {
  if (option === 'unlimited') return { unlimited: true }
  if (option === 'date') {
    if (!date) return null
    return { until: new Date(`${date}T23:59:59-05:00`).toISOString() }
  }
  return { days: Number(option) }
}

const dateFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})
const dayFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'America/Bogota',
})

export const formatDateTime = (d) => (d ? dateFmt.format(new Date(d)) : '—')
export const formatDate = (d) => (d ? dayFmt.format(new Date(d)) : '—')

/** Texto del estado de un permiso: «Activo · ilimitado», «Vence el …», «Revocado el …». */
export const permissionStatusText = (p) => {
  switch (p.status) {
    case 'active':
      return p.expiresAt ? `Activo · vence el ${formatDateTime(p.expiresAt)}` : 'Activo · ilimitado'
    case 'expired':
      return `Venció el ${formatDateTime(p.expiresAt)}`
    case 'revoked':
      return `Revocado el ${formatDateTime(p.revokedAt)}`
    default:
      return 'Nunca otorgado'
  }
}

export const ORDER_STATUS_LABELS = {
  PENDING: 'Pendiente de pago',
  CONFIRMED: 'Pagado',
  PROCESSING: 'Preparando',
  SHIPPED: 'Enviado',
  DELIVERED: 'Entregado',
  CANCELLED: 'Cancelado',
  REFUNDED: 'Reembolsado',
}

export const money = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO')

/** Estilos compartidos del interruptor verde/rojo de permisos. */
export const SWITCH_CSS = `
  .perm-switch { position: relative; width: 46px; height: 26px; border-radius: 999px; border: none; cursor: pointer; flex-shrink: 0; transition: background 150ms ease; background: #d1d5db; }
  .perm-switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: transform 150ms ease; }
  .perm-switch.on { background: #16a34a; }
  .perm-switch.on::after { transform: translateX(20px); }
  .perm-switch.revoked, .perm-switch.expired { background: #dc2626; }
  .perm-switch:disabled { opacity: .6; cursor: wait; }
  .perm-switch:focus-visible { outline: 2px solid #111; outline-offset: 2px; }
  .perm-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: #d1d5db; }
  .perm-dot.on { background: #16a34a; }
  .perm-dot.revoked, .perm-dot.expired { background: #dc2626; }
`

/** Ejecuta una llamada del portal y avisa si falló porque un permiso se revocó o venció. */
export const staffCall = async (fn, onPermissionLost) => {
  try {
    return await fn()
  } catch (err) {
    if (err?.status === 403 && err?.code === 'STAFF_PERMISSION_REQUIRED') onPermissionLost?.()
    throw err
  }
}

const STATUS_ES = { PROCESSING: 'Preparando', SHIPPED: 'Enviado', DELIVERED: 'Entregado', CONFIRMED: 'Pagado' }

/** Detalle legible de una actividad (pedido, producto, cupón…). */
export const activityDetail = (a) => {
  const meta = a.meta || {}
  if (a.action === 'order.status_changed') {
    return ` · pedido #${String(a.entityId).slice(-8).toUpperCase()}: ${STATUS_ES[meta.from] || meta.from} → ${STATUS_ES[meta.to] || meta.to}${meta.note ? ` (${meta.note})` : ''}`
  }
  if (meta.name) return ` · ${meta.name}`
  if (meta.code) return ` · ${meta.code}`
  return ''
}
