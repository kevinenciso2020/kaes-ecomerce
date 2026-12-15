import React, { useCallback, useEffect, useState } from 'react'
import { api, bootstrapAuth } from '../../lib/api.js'
import { isAdminRole } from '../../lib/roles.js'
import ShipmentPanel, { SHIPMENT_STATUS, loadShippingOverview } from './ShipmentPanel.jsx'
import { carrierLogo } from '../../lib/carriers.js'

/**
 * /admin/envios — despachos y rastreo:
 *  - Tablero: pedidos por despachar, en camino y entregados.
 *  - Transportadoras: activar/desactivar, enlace de rastreo ({guia}) y código en Envia.
 *  - Integraciones: estado de Envia.com y pasos para conectarlo.
 */

export const VIEWS = [
  { key: 'to_ship', label: 'Por despachar' },
  { key: 'in_transit', label: 'En camino' },
  { key: 'delivered', label: 'Entregados' },
]

const TABS = [
  { key: 'board', label: 'Despachos' },
  { key: 'carriers', label: 'Transportadoras' },
  { key: 'integrations', label: 'Integraciones' },
]

const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`
const day = (d) => (d ? new Date(d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) : '—')
const daysSince = (d) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)

export default function ShippingAdmin() {
  const [state, setState] = useState('loading') // loading | denied | ready
  const [tab, setTab] = useState('board')
  const [toasts, setToasts] = useState([])

  const showToast = useCallback(({ type = 'info', message }) => {
    const id = Math.random().toString(36).slice(2)
    setToasts((t) => [...t, { id, type, message }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 3500)
  }, [])

  useEffect(() => {
    let alive = true
    bootstrapAuth().then((user) => {
      if (!alive) return
      setState(user && isAdminRole(user.role) ? 'ready' : 'denied')
    })
    // Pestaña desde la URL (#transportadoras, #integraciones).
    const hash = window.location.hash.replace('#', '')
    if (hash === 'transportadoras') setTab('carriers')
    if (hash === 'integraciones') setTab('integrations')
    return () => {
      alive = false
    }
  }, [])

  if (state === 'loading')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        Cargando…
      </div>
    )
  if (state === 'denied')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        <p>No tienes permisos para ver esta página.</p>
      </div>
    )

  return (
    <div className="container shipping-admin">
      <style>{SHIPPING_STYLES}</style>
      <a href="/admin">← Panel</a>
      <h1>Envíos y rastreo</h1>
      <p className="lead">
        Despacha pedidos con su número de guía: el cliente recibe un correo y sigue el envío desde su pedido. Con
        Envia.com conectado, las novedades llegan solas.
      </p>

      <nav className="tabs" role="tablist" aria-label="Secciones de envíos">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={tab === t.key ? 'active' : ''}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'board' && <ShipmentBoard showToast={showToast} />}
      {tab === 'carriers' && <Carriers showToast={showToast} />}
      {tab === 'integrations' && <Integrations showToast={showToast} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────
// Tablero de despachos
// ─────────────────────────────────────────

/**
 * Tablero de despachos. También lo usa el portal del equipo con `client={api.staff}`
 * (mismos nombres de métodos), sus vistas permitidas y sus permisos.
 */
export function ShipmentBoard({
  showToast,
  client = api.admin,
  views = VIEWS,
  canDeliver = true,
  canConfigure = true,
}) {
  const [view, setView] = useState('to_ship')
  const [search, setSearch] = useState('')
  const [data, setData] = useState(null)
  const [page, setPage] = useState(1)
  const [active, setActive] = useState(null) // orden completa en el modal

  const load = useCallback(
    async (p = page) => {
      try {
        const params = { view, page: p, limit: 20 }
        if (search.trim()) params.search = search.trim()
        setData(await client.shippingBoard(params))
      } catch (err) {
        showToast({ type: 'error', message: err.message || 'No se pudieron cargar los pedidos' })
      }
    },
    [view, search, page, showToast],
  )

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1)
      load(1)
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, search])

  const open = async (id) => {
    try {
      setActive(await client.orderDetail(id))
    } catch (err) {
      showToast({ type: 'error', message: err.message })
    }
  }

  const orders = data?.orders || []

  return (
    <section>
      <div className="board-head">
        <div className="views">
          {views.map((v) => (
            <button key={v.key} type="button" className={view === v.key ? 'active' : ''} onClick={() => setView(v.key)}>
              {v.label} <span className="count">{data?.counts?.[v.key] ?? '…'}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Buscar por cliente, pedido o guía"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Buscar pedidos"
        />
      </div>

      {data && orders.length === 0 && (
        <p className="empty">
          {view === 'to_ship' ? 'No hay pedidos pagados esperando despacho. 🎉' : 'No hay pedidos en esta lista.'}
        </p>
      )}

      {orders.length > 0 && (
        <div className="table-wrap">
          <table className="board">
            <thead>
              <tr>
                <th>Pedido</th>
                <th>Cliente</th>
                <th>Destino</th>
                <th>{view === 'to_ship' ? 'Pagado' : 'Despachado'}</th>
                <th>Envío</th>
                <th aria-label="Acciones"></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const addr = o.shippingAddress || {}
                const city = [addr.municipio || addr.city, addr.departamento || addr.department]
                  .filter(Boolean)
                  .join(', ')
                const waiting = view === 'to_ship' ? daysSince(o.paidAt || o.createdAt) : 0
                return (
                  <tr key={o.id}>
                    <td>
                      <strong>#{o.id.slice(-6).toUpperCase()}</strong>
                      <div className="muted">
                        {money(o.total)} · {o._count?.items ?? 0} producto(s)
                      </div>
                    </td>
                    <td>
                      {o.user?.name || '—'}
                      <div className="muted">{o.user?.phone || o.user?.email || ''}</div>
                    </td>
                    <td>{city || '—'}</td>
                    <td>
                      {view === 'to_ship' ? day(o.paidAt || o.createdAt) : day(o.shippedAt)}
                      {waiting >= 2 && <div className="late">Hace {waiting} días</div>}
                    </td>
                    <td>
                      {o.trackingNumber || o.carrier ? (
                        <>
                          <div>{o.carrier?.name}</div>
                          {o.trackingNumber &&
                            (o.trackingUrl ? (
                              <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer">
                                {o.trackingNumber} ↗
                              </a>
                            ) : (
                              <span>{o.trackingNumber}</span>
                            ))}
                          {o.shipmentStatus && (
                            <div
                              className={`pill${['EXCEPTION', 'RETURNED'].includes(o.shipmentStatus) ? ' warn' : ''}`}
                            >
                              {SHIPMENT_STATUS[o.shipmentStatus]}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="muted">Sin guía</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-sm${view === 'to_ship' ? ' btn-primary' : ''}`}
                        onClick={() => open(o.id)}
                      >
                        {view === 'to_ship' ? 'Despachar' : 'Gestionar'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {data?.totalPages > 1 && (
        <div className="pager">
          <button
            type="button"
            className="btn btn-sm"
            disabled={page <= 1}
            onClick={() => {
              setPage(page - 1)
              load(page - 1)
            }}
          >
            Anterior
          </button>
          <span>
            Página {page} de {data.totalPages}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={page >= data.totalPages}
            onClick={() => {
              setPage(page + 1)
              load(page + 1)
            }}
          >
            Siguiente
          </button>
        </div>
      )}

      {active && (
        <div
          className="modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActive(null)
          }}
        >
          <div
            className="modal-content ship-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Envío del pedido ${active.id.slice(-6).toUpperCase()}`}
          >
            <div className="modal-header">
              <h2>
                Pedido #{active.id.slice(-6).toUpperCase()} · {active.user?.name || ''}
              </h2>
              <button className="modal-close" type="button" onClick={() => setActive(null)} aria-label="Cerrar">
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="muted">
                {[
                  active.shippingAddress?.street,
                  active.shippingAddress?.municipio || active.shippingAddress?.city,
                  active.shippingAddress?.departamento || active.shippingAddress?.department,
                ]
                  .filter(Boolean)
                  .join(', ')}
                {active.shippingAddress?.phone ? ` · Tel. ${active.shippingAddress.phone}` : ''}
              </p>
              <ul className="items">
                {(active.items || []).map((it) => (
                  <li key={it.id}>
                    {it.quantity} × {it.product?.name}
                    {[it.size, it.color].filter(Boolean).length
                      ? ` (${[it.size, it.color].filter(Boolean).join(' / ')})`
                      : ''}
                  </li>
                ))}
              </ul>
              <ShipmentPanel
                order={active}
                client={client}
                canDeliver={canDeliver}
                canConfigure={canConfigure}
                showToast={showToast}
                onUpdated={(o) => {
                  setActive(o)
                  load()
                }}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

// ─────────────────────────────────────────
// Transportadoras
// ─────────────────────────────────────────

function Carriers({ showToast }) {
  const [carriers, setCarriers] = useState(null)
  const [drafts, setDrafts] = useState({})
  const [busy, setBusy] = useState(null)

  useEffect(() => {
    loadShippingOverview(true)
      .then((o) => {
        setCarriers(o.carriers)
        setDrafts(
          Object.fromEntries(
            o.carriers.map((c) => [c.code, { trackingUrl: c.trackingUrl || '', enviaCode: c.enviaCode || '' }]),
          ),
        )
      })
      .catch((err) => showToast({ type: 'error', message: err.message }))
  }, [showToast])

  const save = async (code, patch) => {
    setBusy(code)
    try {
      const updated = await api.admin.updateCarrier(code, patch)
      setCarriers((list) => list.map((c) => (c.code === code ? updated : c)))
      setDrafts((d) => ({
        ...d,
        [code]: { trackingUrl: updated.trackingUrl || '', enviaCode: updated.enviaCode || '' },
      }))
      loadShippingOverview(true)
      showToast({ type: 'success', message: `${updated.name} actualizada` })
    } catch (err) {
      showToast({ type: 'error', message: err.body?.errors?.[0]?.message || err.message })
    } finally {
      setBusy(null)
    }
  }

  if (!carriers) return <p>Cargando…</p>

  return (
    <section>
      <p className="lead">
        Las activas aparecen al despachar. En <strong>Enlace de rastreo</strong> pon la página donde el cliente consulta
        su guía; si la transportadora acepta la guía en la dirección, escribe <code>{'{guia}'}</code> donde va el número
        (ej. <code>{'https://…/rastreo?guia={guia}'}</code>). Verifica cada enlace abriéndolo con una guía real.
      </p>
      <div className="carriers">
        {carriers.map((c) => {
          const d = drafts[c.code] || { trackingUrl: '', enviaCode: '' }
          const dirty = d.trackingUrl.trim() !== (c.trackingUrl || '') || d.enviaCode.trim() !== (c.enviaCode || '')
          return (
            <form
              key={c.code}
              className={`carrier${c.isActive ? '' : ' off'}`}
              onSubmit={(e) => {
                e.preventDefault()
                save(c.code, { trackingUrl: d.trackingUrl.trim() || null, enviaCode: d.enviaCode.trim() || null })
              }}
            >
              <div className="carrier-head">
                <span className="carrier-name">
                  {carrierLogo(c.code) ? (
                    <img className="carrier-logo" src={carrierLogo(c.code)} alt="" width="28" height="28" />
                  ) : (
                    <span className="carrier-logo carrier-logo--none" aria-hidden="true">
                      {c.name.charAt(0)}
                    </span>
                  )}
                  <strong>{c.name}</strong>
                </span>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={c.isActive}
                    disabled={busy === c.code}
                    onChange={(e) => save(c.code, { isActive: e.target.checked })}
                  />
                  {c.isActive ? 'Activa' : 'Inactiva'}
                </label>
              </div>
              <label>
                Enlace de rastreo
                <input
                  value={d.trackingUrl}
                  placeholder="https://…"
                  maxLength={300}
                  onChange={(e) => setDrafts({ ...drafts, [c.code]: { ...d, trackingUrl: e.target.value } })}
                />
              </label>
              {c.code !== 'mensajero' && (
                <label>
                  Código en Envia.com (opcional)
                  <input
                    value={d.enviaCode}
                    placeholder="ej. interRapidisimo"
                    maxLength={40}
                    onChange={(e) => setDrafts({ ...drafts, [c.code]: { ...d, enviaCode: e.target.value } })}
                  />
                </label>
              )}
              <div className="carrier-actions">
                {c.trackingUrl && (
                  <a href={c.trackingUrl.replaceAll('{guia}', 'PRUEBA')} target="_blank" rel="noopener noreferrer">
                    Probar enlace ↗
                  </a>
                )}
                <button type="submit" className="btn btn-sm btn-primary" disabled={!dirty || busy === c.code}>
                  {busy === c.code ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </form>
          )
        })}
      </div>
    </section>
  )
}

// ─────────────────────────────────────────
// Integraciones
// ─────────────────────────────────────────

function Integrations({ showToast }) {
  const [info, setInfo] = useState(null)
  const [enviaCarriers, setEnviaCarriers] = useState(null)
  const [loadingCarriers, setLoadingCarriers] = useState(false)

  useEffect(() => {
    loadShippingOverview(true)
      .then((o) => setInfo(o.integrations))
      .catch((err) => showToast({ type: 'error', message: err.message }))
  }, [showToast])

  const fetchEnviaCarriers = async () => {
    setLoadingCarriers(true)
    try {
      setEnviaCarriers((await api.admin.enviaCarriers()).carriers)
    } catch (err) {
      showToast({ type: 'error', message: err.message })
    } finally {
      setLoadingCarriers(false)
    }
  }

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      showToast({ type: 'success', message: 'Copiado' })
    } catch {
      /* sin portapapeles */
    }
  }

  if (!info) return <p>Cargando…</p>
  const e = info.envia

  return (
    <section className="integrations">
      <article className="integ">
        <div className="integ-head">
          <h2>Rastreo manual</h2>
          <span className="pill ok">Activo · gratis</span>
        </div>
        <p>
          Funciona con cualquier transportadora (Interrapidísimo, Servientrega, Coordinadora, mensajero propio…). Al
          despachar escribes la guía; el cliente recibe el correo, ve los pasos de su pedido y el botón para rastrear en
          la página de la transportadora. Las novedades («En reparto», «Entregado») las agregas tú desde el pedido.
        </p>
      </article>

      <article className="integ">
        <div className="integ-head">
          <h2>Envia.com</h2>
          <span className={`pill ${e.configured ? 'ok' : ''}`}>
            {e.configured
              ? `Conectado · ${e.env === 'production' ? 'producción' : 'pruebas (sandbox)'}`
              : 'Sin conectar'}
          </span>
        </div>
        <p>
          Integrador con Interrapidísimo, Servientrega, Coordinadora, TCC, Deprisa y otras. Conectado, las novedades de
          cada guía llegan solas por webhook (y se revisan cada 2 horas por si alguno se pierde), y el pedido pasa a
          «Entregado» automáticamente.
        </p>
        <ol className="steps">
          <li className={e.configured ? 'done' : ''}>
            Crea tu cuenta y copia el token en{' '}
            <a href={e.panelUrl} target="_blank" rel="noopener noreferrer">
              Envia → Desarrolladores → API Keys
            </a>
            .
          </li>
          <li className={e.configured ? 'done' : ''}>
            En Railway (backend) agrega la variable <code>ENVIA_API_KEY</code> con ese token, y{' '}
            <code>ENVIA_ENV=production</code> cuando uses la cuenta real.
          </li>
          <li className={e.webhookSecretSet ? 'done' : ''}>
            En Envia crea un webhook de tipo <strong>simpleTracking</strong> con esta dirección:
            <span className="copy-row">
              <code>{e.webhookUrl}</code>
              <button type="button" className="btn btn-sm" onClick={() => copy(e.webhookUrl)}>
                Copiar
              </button>
            </span>
            y guarda su «Signing secret» en la variable <code>ENVIA_WEBHOOK_SECRET</code>.
          </li>
          <li>Al despachar un pedido, elige «Rastreo: Envia.com».</li>
        </ol>
        {e.configured && (
          <div>
            <button type="button" className="btn btn-sm" onClick={fetchEnviaCarriers} disabled={loadingCarriers}>
              {loadingCarriers ? 'Consultando…' : 'Ver transportadoras de mi cuenta Envia'}
            </button>
            {enviaCarriers && (
              <ul className="envia-carriers">
                {enviaCarriers.length === 0 && <li>Envia no devolvió transportadoras para Colombia.</li>}
                {enviaCarriers.map((c) => (
                  <li key={c.code}>
                    {carrierLogo(c.code) && (
                      <img className="carrier-logo" src={carrierLogo(c.code)} alt="" width="20" height="20" />
                    )}
                    <code>{c.code}</code> {c.name && c.name !== c.code ? `— ${c.name}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="muted">
          <a href={e.docsUrl} target="_blank" rel="noopener noreferrer">
            Documentación de Envia.com ↗
          </a>
        </p>
      </article>

      <article className="integ">
        <div className="integ-head">
          <h2>Interrapidísimo</h2>
          <span className="pill">Vía Envia.com o manual</span>
        </div>
        <p>
          No tiene una API pública para tiendas. Mientras tanto se usa con rastreo manual (guía + enlace); con Envia.com
          conectado, sus guías se rastrean automáticamente.
        </p>
      </article>

      <article className="integ">
        <div className="integ-head">
          <h2>Otros integradores</h2>
          <span className="pill">Próximamente</span>
        </div>
        <p>
          Mipaquete, 99envíos o Aveonline se pueden conectar igual que Envia.com (el rastreo ya está preparado para
          varios integradores). Elige uno con tus cotizaciones y se agrega.
        </p>
      </article>
    </section>
  )
}

export const SHIPPING_STYLES = `
  .shipping-admin { padding: calc(60px + 2rem) 16px 4rem; max-width: 1100px; }
  .shipping-admin.embedded { padding: 0; max-width: none; }
  .shipping-admin h1 { font-family: var(--font-serif); margin: .5rem 0 .25rem; }
  .shipping-admin .btn-sm { padding: .35rem .75rem; font-size: .8rem; }
  .shipping-admin .lead { color: var(--color-gray-600); max-width: 75ch; }
  .shipping-admin .muted { color: var(--color-gray-500); font-size: .8rem; }
  .shipping-admin code { background: var(--color-gray-100); padding: .05rem .35rem; border-radius: 4px; font-size: .8rem; word-break: break-all; }
  .shipping-admin .tabs { display: flex; gap: .25rem; border-bottom: 1px solid var(--color-gray-200); margin: 1.5rem 0 1.25rem; }
  .shipping-admin .tabs button { padding: .6rem 1rem; border-bottom: 2px solid transparent; color: var(--color-gray-500); font-weight: 500; }
  .shipping-admin .tabs button.active { color: var(--color-black); border-bottom-color: #e5202f; }
  .shipping-admin .board-head { display: flex; flex-wrap: wrap; gap: .75rem; justify-content: space-between; margin-bottom: 1rem; }
  .shipping-admin .views { display: flex; gap: .4rem; flex-wrap: wrap; }
  .shipping-admin .views button { padding: .45rem .9rem; border: 1px solid var(--color-gray-300); border-radius: 999px; font-size: .85rem; }
  .shipping-admin .views button.active { background: var(--color-black); color: #fff; border-color: var(--color-black); }
  .shipping-admin .count { display: inline-block; min-width: 1.4em; margin-left: .25rem; padding: 0 .35rem; border-radius: 999px; background: rgba(229,32,47,.12); color: #b91c1c; font-size: .75rem; }
  .shipping-admin .views button.active .count { background: #e5202f; color: #fff; }
  .shipping-admin .board-head input { flex: 1 1 240px; max-width: 340px; padding: .5rem .75rem; border: 1px solid var(--color-gray-300); border-radius: 6px; }
  .shipping-admin .table-wrap { overflow-x: auto; border: 1px solid var(--color-gray-200); border-radius: 8px; }
  .shipping-admin table.board { width: 100%; border-collapse: collapse; font-size: .875rem; }
  .shipping-admin table.board th { text-align: left; font-size: .7rem; text-transform: uppercase; letter-spacing: .08em; color: var(--color-gray-500); padding: .7rem .8rem; background: var(--color-gray-50); }
  .shipping-admin table.board td { padding: .75rem .8rem; border-top: 1px solid var(--color-gray-100); vertical-align: top; }
  .shipping-admin .late { color: #b91c1c; font-size: .75rem; font-weight: 600; }
  .shipping-admin .pill { display: inline-block; margin-top: .25rem; padding: .1rem .55rem; border-radius: 999px; background: var(--color-gray-100); color: var(--color-gray-600); font-size: .72rem; }
  .shipping-admin .pill.ok { background: #dcfce7; color: #166534; }
  .shipping-admin .pill.warn { background: #fee2e2; color: #991b1b; }
  .shipping-admin .empty { padding: 2rem; text-align: center; color: var(--color-gray-500); border: 1px dashed var(--color-gray-300); border-radius: 8px; }
  .shipping-admin .pager { display: flex; gap: 1rem; align-items: center; justify-content: center; margin-top: 1rem; font-size: .85rem; }
  .shipping-admin .ship-modal { max-width: 760px; max-height: 90vh; overflow-y: auto; }
  .shipping-admin .modal-header { display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; border-bottom: 1px solid var(--color-gray-200); }
  .shipping-admin .modal-header h2 { font-size: 1.05rem; margin: 0; }
  .shipping-admin .modal-close { font-size: 1.5rem; line-height: 1; }
  .shipping-admin .modal-body { padding: 1rem 1.25rem 1.5rem; display: flex; flex-direction: column; gap: .75rem; }
  .shipping-admin .items { margin: 0; padding-left: 1.1rem; font-size: .875rem; }
  .shipping-admin .detail-section { display: flex; flex-direction: column; gap: .75rem; }
  .shipping-admin .detail-section h3 { margin: .25rem 0 0; font-size: 1rem; }
  .shipping-admin .carriers { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1rem; }
  .shipping-admin .carrier { display: flex; flex-direction: column; gap: .6rem; padding: 1rem; border: 1px solid var(--color-gray-200); border-radius: 8px; background: #fff; }
  .shipping-admin .carrier.off { opacity: .65; }
  .shipping-admin .carrier-head { display: flex; justify-content: space-between; align-items: center; }
  .shipping-admin .carrier-name { display: inline-flex; align-items: center; gap: .55rem; }
  .shipping-admin .carrier-logo { width: 28px; height: 28px; border-radius: 7px; flex-shrink: 0; box-shadow: 0 0 0 1px rgb(0 0 0 / .06); }
  .shipping-admin .carrier-logo--none { display: inline-flex; align-items: center; justify-content: center; background: var(--color-gray-100); color: var(--color-gray-600); font-size: .8rem; font-weight: 600; }
  .shipping-admin .carrier.off .carrier-logo { filter: grayscale(1); opacity: .55; }
  .shipping-admin .envia-carriers li { display: flex; align-items: center; gap: .45rem; }
  .shipping-admin .envia-carriers .carrier-logo { width: 20px; height: 20px; border-radius: 5px; }
  .shipping-admin .carrier label { display: flex; flex-direction: column; gap: .25rem; font-size: .75rem; color: var(--color-gray-600); }
  .shipping-admin .carrier label.switch { flex-direction: row; align-items: center; gap: .4rem; font-size: .8rem; }
  .shipping-admin .carrier input:not([type=checkbox]) { padding: .45rem .6rem; border: 1px solid var(--color-gray-300); border-radius: 6px; font-size: .85rem; }
  .shipping-admin .carrier-actions { display: flex; justify-content: space-between; align-items: center; font-size: .8rem; }
  .shipping-admin .integrations { display: grid; gap: 1rem; }
  .shipping-admin .integ { padding: 1.25rem; border: 1px solid var(--color-gray-200); border-radius: 8px; background: #fff; }
  .shipping-admin .integ-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  .shipping-admin .integ h2 { font-size: 1.1rem; margin: 0; }
  .shipping-admin .integ p { color: var(--color-gray-600); font-size: .9rem; }
  .shipping-admin .steps { padding-left: 1.2rem; display: flex; flex-direction: column; gap: .6rem; font-size: .9rem; }
  .shipping-admin .steps li.done::marker { color: #16a34a; }
  .shipping-admin .steps li.done { color: var(--color-gray-500); }
  .shipping-admin .copy-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin: .35rem 0; }
  .shipping-admin .envia-carriers { display: grid; gap: .35rem; margin: .75rem 0 0; padding-left: 0; list-style: none; font-size: .85rem; }
  .shipping-admin .toasts { position: fixed; right: 1rem; bottom: 1rem; display: flex; flex-direction: column; gap: .5rem; z-index: 2000; }
  .shipping-admin .toast { padding: .7rem 1rem; border-radius: 6px; background: #111; color: #fff; font-size: .875rem; box-shadow: var(--shadow-md); }
  .shipping-admin .toast.error { background: #991b1b; }
  .shipping-admin .toast.success { background: #166534; }
`
