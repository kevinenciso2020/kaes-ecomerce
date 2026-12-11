import React, { useCallback, useEffect, useState } from 'react'
import { api, bootstrapAuth } from '../../lib/api.js'
import { isAdminRole, isStaffRole } from '../../lib/roles.js'
import { permissionStatusText, SWITCH_CSS } from '../../lib/staff.js'
import ProductList from '../admin/ProductList.jsx'
import StaffOrders from './StaffOrders.jsx'
import StaffShipping from './StaffShipping.jsx'
import StaffStock from './StaffStock.jsx'
import StaffMessages from './StaffMessages.jsx'
import StaffCoupons from './StaffCoupons.jsx'
import StaffSales from './StaffSales.jsx'
import StaffTeam from './StaffTeam.jsx'
import StaffAccount from './StaffAccount.jsx'

// Pestañas del portal y el permiso (cualquiera de la lista) que las muestra.
const TABS = [
  { key: 'inicio', label: 'Inicio', perms: null },
  { key: 'pedidos', label: 'Pedidos', perms: ['orders.manage', 'orders.prepare'] },
  { key: 'envios', label: 'Envíos', perms: ['orders.manage', 'orders.prepare'] },
  { key: 'productos', label: 'Productos', perms: ['products.manage', 'stock.update', 'products.view'] },
  { key: 'mensajes', label: 'Mensajes', perms: ['messages.read'] },
  { key: 'cupones', label: 'Cupones', perms: ['coupons.create'] },
  { key: 'ventas', label: 'Ventas', perms: ['sales.view'] },
  { key: 'equipo', label: 'Colaboradores', perms: ['team.view'] },
  { key: 'cuenta', label: 'Mi cuenta', perms: null },
]

const readTab = () => (typeof window !== 'undefined' ? window.location.hash.replace('#', '') : '') || 'inicio'

/** Portal del equipo (/equipo): cada persona ve sólo lo que sus permisos vigentes le dejan. */
export default function StaffPortal() {
  const [state, setState] = useState('loading') // loading | guest | admin | customer | ready | error
  const [me, setMe] = useState(null)
  const [tab, setTab] = useState(readTab)
  const [notice, setNotice] = useState(null)

  const loadMe = useCallback(async () => {
    const profile = await api.staff.me()
    setMe(profile)
    return profile
  }, [])

  useEffect(() => {
    let mounted = true
    ;(async () => {
      const user = await bootstrapAuth()
      if (!mounted) return
      if (!user) {
        setState('guest')
        return
      }
      if (isAdminRole(user.role)) {
        setState('admin')
        return
      }
      if (!isStaffRole(user.role)) {
        setState('customer')
        return
      }
      try {
        await loadMe()
        if (mounted) setState('ready')
      } catch {
        if (mounted) setState('error')
      }
    })()
    const onHash = () => setTab(readTab())
    window.addEventListener('hashchange', onHash)
    return () => {
      mounted = false
      window.removeEventListener('hashchange', onHash)
    }
  }, [loadMe])

  // Si un permiso se revoca o vence mientras trabaja, el API responde 403:
  // se recargan los permisos y se avisa.
  const onPermissionLost = useCallback(async () => {
    setNotice('Uno de tus permisos fue revocado o venció. Pídeselo al administrador si lo necesitas.')
    try {
      await loadMe()
    } catch {
      /* sin conexión: se queda lo que había */
    }
  }, [loadMe])

  if (state === 'loading')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        Cargando…
      </div>
    )
  if (state === 'guest')
    return (
      <Center>
        Inicia sesión con el correo que te asignaron. <a href="/auth/login?redirect=/equipo">Iniciar sesión</a>
      </Center>
    )
  if (state === 'admin')
    return (
      <Center>
        Este es el panel del equipo. Como administrador, usa <a href="/admin">el panel de administración</a>.
      </Center>
    )
  if (state === 'customer')
    return (
      <Center>
        Esta página es solo para el equipo de la tienda. <a href="/">Volver a la tienda</a>
      </Center>
    )
  if (state === 'error') return <Center>No se pudo cargar tu panel. Recarga la página.</Center>

  const active = new Set(me.permissions.filter((p) => p.active).map((p) => p.key))
  const can = (...perms) => perms.some((p) => active.has(p))
  const visible = TABS.filter((t) => !t.perms || can(...t.perms))
  const current = visible.find((t) => t.key === tab) ? tab : 'inicio'
  const go = (key) => {
    window.location.hash = key === 'inicio' ? '' : key
    setTab(key)
    setNotice(null)
  }
  const common = { onPermissionLost }

  return (
    <div className="container team" style={{ padding: 'calc(60px + 1.5rem) 16px 4rem', maxWidth: 1100 }}>
      <style>
        {SWITCH_CSS +
          `
        .team h1 { font-family: var(--font-serif); margin: 0; font-size: 1.8rem; }
        .team-sub { color: #666; margin: .2rem 0 1rem; font-size: .9rem; }
        .team-tabs { display: flex; gap: .25rem; border-bottom: 1px solid #eee; margin-bottom: 1.25rem; overflow-x: auto; }
        .team-tabs button { background: none; border: none; border-bottom: 2px solid transparent; padding: .65rem .9rem; cursor: pointer; font-size: .9rem; color: #666; white-space: nowrap; }
        .team-tabs button.on { color: #111; border-bottom-color: #111; font-weight: 600; }
        .team-card { border: 1px solid var(--color-gray-200); border-radius: 10px; background: #fff; padding: 1.1rem 1.25rem; margin-bottom: 1rem; }
        .team-card h2 { font-size: 1.05rem; margin: 0 0 .75rem; }
        .team-notice { background: #fef3c7; color: #92400e; padding: .7rem 1rem; border-radius: 8px; margin-bottom: 1rem; }
        .team-perm { display: grid; grid-template-columns: auto 1fr; gap: .1rem .8rem; padding: .6rem 0; border-top: 1px solid #f2f2f2; align-items: center; }
        .team-perm:first-of-type { border-top: none; }
        .team-perm small { grid-column: 2; color: #666; }
        .team-table { width: 100%; border-collapse: collapse; font-size: .88rem; }
        .team-table th, .team-table td { text-align: left; padding: .6rem .5rem; border-top: 1px solid #f0f0f0; vertical-align: top; }
        .team-table th { font-size: .75rem; color: #777; text-transform: uppercase; letter-spacing: .04em; border-top: none; }
        .team-table tr.clickable { cursor: pointer; } .team-table tr.clickable:hover td { background: #fafafa; }
        .team-filters { display: flex; gap: .5rem; flex-wrap: wrap; margin-bottom: .75rem; }
        .team-filters input, .team-filters select { padding: .5rem .65rem; border: 1px solid #ddd; border-radius: 7px; font-size: .85rem; background: #fff; }
        .chip { font-size: .72rem; padding: .15rem .55rem; border-radius: 999px; background: #f3f4f6; white-space: nowrap; }
        .chip.CONFIRMED { background: #dbeafe; color: #1e40af; } .chip.PROCESSING { background: #fef3c7; color: #92400e; }
        .chip.SHIPPED { background: #e0e7ff; color: #3730a3; } .chip.DELIVERED { background: #dcfce7; color: #166534; }
        .chip.CANCELLED, .chip.REFUNDED { background: #fee2e2; color: #991b1b; }
        .team-empty { color: #666; padding: 1.5rem; text-align: center; }
        .team-err { color: #991b1b; } .team-ok { color: #166534; }
        @media (max-width: 640px) { .team-table .hide-sm { display: none; } }
      `}
      </style>
      <h1>Hola, {me.name.split(' ')[0]}</h1>
      <p className="team-sub">{me.roleLabel} de la tienda</p>

      <nav className="team-tabs" role="tablist">
        {visible.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={current === t.key}
            className={current === t.key ? 'on' : ''}
            onClick={() => go(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {notice && (
        <div className="team-notice" role="alert">
          {notice}
        </div>
      )}

      {current === 'inicio' && <StaffHome me={me} visible={visible} go={go} />}
      {current === 'pedidos' && <StaffOrders canManage={can('orders.manage')} {...common} />}
      {current === 'envios' && <StaffShipping canManage={can('orders.manage')} {...common} />}
      {current === 'productos' &&
        (can('products.manage') ? (
          <ProductList client={api.staff} staffMode />
        ) : (
          <StaffStock canEdit={can('stock.update')} {...common} />
        ))}
      {current === 'mensajes' && <StaffMessages {...common} />}
      {current === 'cupones' && <StaffCoupons {...common} />}
      {current === 'ventas' && <StaffSales {...common} />}
      {current === 'equipo' && <StaffTeam {...common} />}
      {current === 'cuenta' && <StaffAccount me={me} />}
    </div>
  )
}

function StaffHome({ me, visible, go }) {
  const shortcuts = visible.filter((t) => t.key !== 'inicio' && t.key !== 'cuenta')
  return (
    <>
      <section className="team-card">
        <h2>Tus permisos</h2>
        {me.permissions.length === 0 && <p className="team-empty">No tienes permisos todavía.</p>}
        {me.permissions.map((p) => (
          <div key={p.key} className="team-perm">
            <i className={`perm-dot ${p.status === 'active' ? 'on' : p.status}`} aria-hidden="true" />
            <strong>{p.label}</strong>
            <small>
              {permissionStatusText(p)} — {p.description}
            </small>
          </div>
        ))}
        {shortcuts.length === 0 && (
          <p style={{ marginTop: '.75rem', color: '#666' }}>
            Cuando el administrador te active un permiso, aparecerá aquí su sección.
          </p>
        )}
      </section>
      {shortcuts.length > 0 && (
        <section className="team-card">
          <h2>Ir a</h2>
          <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
            {shortcuts.map((t) => (
              <button key={t.key} className="btn btn-outline" onClick={() => go(t.key)}>
                {t.label}
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function Center({ children }) {
  return (
    <div className="container" style={{ padding: '7rem 16px', textAlign: 'center' }}>
      <p>{children}</p>
    </div>
  )
}
