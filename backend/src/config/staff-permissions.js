/**
 * Permisos del equipo (supervisores y colaboradores). Cada persona tiene los
 * suyos en StaffPermission; el SUPER_ADMIN los da y los quita (con o sin fecha
 * de vencimiento) desde /admin/supervisores y /admin/colaboradores.
 *
 * Ningún permiso da acceso a costos, ganancias, comisiones, IVA, pagos,
 * reembolsos ni a la gestión de usuarios.
 */
export const STAFF_ROLES = ['SUPERVISOR', 'COLLABORATOR']

export const STAFF_PERMISSIONS = {
  ORDERS_MANAGE: 'orders.manage',
  ORDERS_PREPARE: 'orders.prepare',
  PRODUCTS_MANAGE: 'products.manage',
  STOCK_UPDATE: 'stock.update',
  PRODUCTS_VIEW: 'products.view',
  MESSAGES_READ: 'messages.read',
  COUPONS_CREATE: 'coupons.create',
  SALES_VIEW: 'sales.view',
  TEAM_VIEW: 'team.view',
}

const P = STAFF_PERMISSIONS

/** Etiqueta y descripción para el admin y el portal. */
export const STAFF_PERMISSION_INFO = {
  [P.ORDERS_MANAGE]: {
    label: 'Pedidos',
    description:
      'Ver todos los pedidos, pasarlos a Preparando, Enviado o Entregado, y despacharlos con número de guía y novedades de envío. No confirma pagos, no cancela ni reembolsa.',
  },
  [P.ORDERS_PREPARE]: {
    label: 'Preparar pedidos',
    description:
      'Ver los pedidos pagados, marcarlos como Preparando y despacharlos con número de guía y novedades de envío (no los marca como entregados).',
  },
  [P.PRODUCTS_MANAGE]: {
    label: 'Productos y stock',
    description: 'Crear y editar productos, fotos, tallas y existencias. No ve el costo.',
  },
  [P.STOCK_UPDATE]: {
    label: 'Actualizar stock',
    description: 'Cambiar las existencias de productos y tallas, sin tocar precios.',
  },
  [P.PRODUCTS_VIEW]: { label: 'Ver productos', description: 'Consultar el catálogo y las existencias, sin editar.' },
  [P.MESSAGES_READ]: { label: 'Mensajes', description: 'Leer los mensajes de contacto de los clientes.' },
  [P.COUPONS_CREATE]: { label: 'Cupones', description: 'Ver y crear cupones de descuento.' },
  [P.SALES_VIEW]: {
    label: 'Ventas',
    description: 'Ver ventas y pedidos del día y de la semana, sin ganancias ni comisiones.',
  },
  [P.TEAM_VIEW]: { label: 'Colaboradores', description: 'Ver a los colaboradores y lo que han hecho.' },
}

/** Permisos que se le pueden dar a cada rol. */
export const ROLE_STAFF_PERMISSIONS = {
  SUPERVISOR: [P.ORDERS_MANAGE, P.PRODUCTS_MANAGE, P.MESSAGES_READ, P.COUPONS_CREATE, P.SALES_VIEW, P.TEAM_VIEW],
  COLLABORATOR: [P.ORDERS_PREPARE, P.STOCK_UPDATE, P.PRODUCTS_VIEW, P.MESSAGES_READ],
}

export const isStaffRole = (role) => STAFF_ROLES.includes(role)

export const STAFF_ROLE_LABELS = { SUPERVISOR: 'Supervisor', COLLABORATOR: 'Colaborador' }

/** Un permiso está activo si no fue revocado y no ha vencido. */
export const isPermissionActive = (p, now = new Date()) => !p.revokedAt && (!p.expiresAt || new Date(p.expiresAt) > now)

/** Estados a los que puede pasar un pedido cada permiso (nunca CONFIRMED, CANCELLED ni REFUNDED). */
export const STAFF_ORDER_TARGETS = {
  [P.ORDERS_MANAGE]: ['PROCESSING', 'SHIPPED', 'DELIVERED'],
  [P.ORDERS_PREPARE]: ['PROCESSING', 'SHIPPED'],
}

/** Pedidos que ve un colaborador con «Preparar pedidos»: sólo los pagados por despachar. */
export const PREPARE_VISIBLE_STATUSES = ['CONFIRMED', 'PROCESSING', 'SHIPPED']
