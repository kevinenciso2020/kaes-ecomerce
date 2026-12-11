import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { ORDER_STATUS_LABELS, formatDateTime, money, staffCall } from '../../lib/staff.js'
import ShipmentPanel from '../admin/ShipmentPanel.jsx'

const shortId = (id) => `#${String(id).slice(-8).toUpperCase()}`

/** Siguientes estados que puede poner el equipo, según el estado actual y sus permisos. */
// «Enviado» se marca desde el panel de envío, con transportadora y guía.
const nextStatuses = (status, canManage) => {
  const map = {
    CONFIRMED: ['PROCESSING'],
    SHIPPED: canManage ? ['DELIVERED'] : [],
  }
  return map[status] || []
}

const ACTION_LABEL = { PROCESSING: 'Marcar «Preparando»', SHIPPED: 'Marcar «Enviado»', DELIVERED: 'Marcar «Entregado»' }

export default function StaffOrders({ canManage, onPermissionLost }) {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState(canManage ? '' : 'CONFIRMED')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)

  const load = useCallback(
    async (p = page) => {
      setError(null)
      try {
        const params = { page: p, limit: 20 }
        if (status) params.status = status
        if (search.trim()) params.search = search.trim()
        setData(await staffCall(() => api.staff.orders(params), onPermissionLost))
        setPage(p)
      } catch (err) {
        setError(err.message)
      }
    },
    [page, status, search, onPermissionLost],
  )

  useEffect(() => {
    const t = setTimeout(() => load(1), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, search])

  const statusOptions = canManage
    ? [
        ['', 'Todos'],
        ['CONFIRMED', 'Pagados'],
        ['PROCESSING', 'Preparando'],
        ['SHIPPED', 'Enviados'],
        ['DELIVERED', 'Entregados'],
        ['PENDING', 'Pendientes de pago'],
        ['CANCELLED', 'Cancelados'],
      ]
    : [
        ['CONFIRMED', 'Por preparar'],
        ['PROCESSING', 'Preparando'],
        ['SHIPPED', 'Enviados'],
        ['', 'Todos'],
      ]

  if (selected) {
    return (
      <OrderDetail
        id={selected}
        canManage={canManage}
        onPermissionLost={onPermissionLost}
        onBack={() => {
          setSelected(null)
          load(page)
        }}
      />
    )
  }

  return (
    <section className="team-card">
      <h2>Pedidos</h2>
      {!canManage && (
        <p style={{ margin: '-.25rem 0 .75rem', color: '#666', fontSize: '.85rem' }}>
          Ves los pedidos pagados que hay que preparar y despachar.
        </p>
      )}
      <div className="team-filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado">
          {statusOptions.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Buscar por cliente o número…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {error && (
        <p className="team-err" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p>Cargando…</p>
      ) : data.orders.length === 0 ? (
        <p className="team-empty">No hay pedidos con este filtro.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="team-table">
            <thead>
              <tr>
                <th>Pedido</th>
                <th className="hide-sm">Fecha</th>
                <th>Cliente</th>
                <th className="hide-sm">Artículos</th>
                <th>Total</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr
                  key={o.id}
                  className="clickable"
                  onClick={() => setSelected(o.id)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setSelected(o.id)
                  }}
                >
                  <td>
                    <strong>{shortId(o.id)}</strong>
                  </td>
                  <td className="hide-sm">{formatDateTime(o.createdAt)}</td>
                  <td>{o.user?.name || o.shippingAddress?.fullName || '—'}</td>
                  <td className="hide-sm">{o.items.reduce((s, i) => s + i.quantity, 0)}</td>
                  <td>{money(o.total)}</td>
                  <td>
                    <span className={`chip ${o.status}`}>{ORDER_STATUS_LABELS[o.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.totalPages > 1 && (
        <div
          style={{ display: 'flex', gap: '.5rem', alignItems: 'center', justifyContent: 'center', marginTop: '1rem' }}
        >
          <button className="btn btn-outline" disabled={page <= 1} onClick={() => load(page - 1)}>
            ← Anterior
          </button>
          <span>
            Página {page} de {data.totalPages}
          </span>
          <button className="btn btn-outline" disabled={page >= data.totalPages} onClick={() => load(page + 1)}>
            Siguiente →
          </button>
        </div>
      )}
    </section>
  )
}

function OrderDetail({ id, canManage, onBack, onPermissionLost }) {
  const [order, setOrder] = useState(null)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    staffCall(() => api.staff.orderDetail(id), onPermissionLost)
      .then(setOrder)
      .catch((err) => setError(err.message))
  }, [id, onPermissionLost])

  const change = async (to) => {
    setBusy(true)
    setMsg(null)
    try {
      const updated = await staffCall(() => api.staff.updateOrder(id, to, note.trim() || undefined), onPermissionLost)
      setOrder(updated)
      setNote('')
      setMsg({ type: 'ok', text: `Pedido marcado como «${ORDER_STATUS_LABELS[to]}»` })
    } catch (err) {
      setMsg({ type: 'error', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  if (error)
    return (
      <section className="team-card">
        <button className="btn btn-outline" onClick={onBack}>
          ← Pedidos
        </button>
        <p className="team-err">{error}</p>
      </section>
    )
  if (!order) return <section className="team-card">Cargando…</section>

  const addr = order.shippingAddress || {}
  const actions = nextStatuses(order.status, canManage)

  return (
    <section className="team-card">
      <button className="btn btn-outline" onClick={onBack}>
        ← Pedidos
      </button>
      <h2 style={{ marginTop: '1rem' }}>
        Pedido {shortId(order.id)} <span className={`chip ${order.status}`}>{ORDER_STATUS_LABELS[order.status]}</span>
      </h2>
      <p style={{ color: '#666', marginTop: '-.5rem' }}>{formatDateTime(order.createdAt)}</p>

      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <div>
          <h3 style={{ fontSize: '.9rem' }}>Enviar a</h3>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            <strong>{addr.fullName || order.user?.name}</strong>
            <br />
            {addr.street}
            <br />
            {[addr.city || addr.municipio, addr.department || addr.departamento].filter(Boolean).join(', ')}
            <br />
            Tel: {addr.phone || order.user?.phone || '—'}
          </p>
          {order.notes && (
            <p style={{ background: '#fafafa', padding: '.5rem', borderRadius: 6 }}>
              <strong>Nota del cliente:</strong> {order.notes}
            </p>
          )}
        </div>
        <div>
          <h3 style={{ fontSize: '.9rem' }}>Artículos</h3>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', lineHeight: 1.6 }}>
            {order.items.map((i) => (
              <li key={i.id}>
                {i.quantity} × {i.product?.name}
                {i.size || i.color ? ` — ${[i.size, i.color].filter(Boolean).join(' / ')}` : ''}
              </li>
            ))}
          </ul>
          <p style={{ marginTop: '.5rem' }}>
            Total: <strong>{money(order.total)}</strong>
          </p>
        </div>
      </div>

      {actions.length > 0 && (
        <div style={{ marginTop: '1rem', borderTop: '1px solid #f0f0f0', paddingTop: '1rem' }}>
          <label style={{ display: 'grid', gap: '.25rem', fontSize: '.85rem', maxWidth: 420 }}>
            Nota interna (opcional)
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder="Ej. empacado, falta etiqueta"
            />
          </label>
          <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', marginTop: '.75rem' }}>
            {actions.map((to) => (
              <button key={to} className="btn btn-primary" disabled={busy} onClick={() => change(to)}>
                {ACTION_LABEL[to]}
              </button>
            ))}
          </div>
        </div>
      )}
      {msg && (
        <p className={msg.type === 'error' ? 'team-err' : 'team-ok'} role="status">
          {msg.text}
        </p>
      )}

      <div style={{ marginTop: '1.25rem', borderTop: '1px solid #f0f0f0', paddingTop: '1rem' }}>
        <ShipmentPanel
          order={order}
          client={api.staff}
          canDeliver={canManage}
          canConfigure={false}
          onUpdated={setOrder}
          showToast={({ type, message }) => setMsg({ type: type === 'error' ? 'error' : 'ok', text: message })}
        />
      </div>

      {order.statusLogs?.length > 0 && (
        <>
          <h3 style={{ fontSize: '.9rem', marginTop: '1.25rem' }}>Historial</h3>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '.85rem', lineHeight: 1.6 }}>
            {order.statusLogs.map((l) => (
              <li key={l.id}>
                {formatDateTime(l.createdAt)} — {ORDER_STATUS_LABELS[l.toStatus]}
                {l.changedBy?.name ? ` (${l.changedBy.name})` : ''}
                {l.note ? `: ${l.note}` : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
