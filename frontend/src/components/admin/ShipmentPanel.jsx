import React, { useEffect, useState } from 'react'
import { api } from '../../lib/api.js'

/**
 * Envío de una orden: transportadora + guía (despacha la orden y avisa al
 * cliente), novedades del envío y, con Envia.com, consulta del rastreo.
 * `onUpdated(order)` recibe la orden completa que devuelve el backend.
 *
 * Se usa en el admin y en el portal del equipo: `client` es `api.admin` o
 * `api.staff` (mismos nombres de métodos). `canDeliver` permite la novedad
 * «Entregado» y `canConfigure` muestra la ayuda de Envíos → Transportadoras.
 */

export const SHIPMENT_STATUS = {
  LABEL_CREATED: 'Guía creada',
  PICKED_UP: 'Recogido por la transportadora',
  IN_TRANSIT: 'En camino',
  OUT_FOR_DELIVERY: 'En reparto',
  DELIVERED: 'Entregado',
  EXCEPTION: 'Novedad en el envío',
  RETURNED: 'Devuelto al remitente',
}

const SHIPPABLE = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']

// Las transportadoras e integraciones cambian poco: una sola carga por página (y por cliente).
const overviewCache = new Map()
export const loadShippingOverview = (force = false, client = api.admin) => {
  if (force || !overviewCache.has(client)) {
    overviewCache.set(
      client,
      client.shipping().catch((err) => {
        overviewCache.delete(client)
        throw err
      }),
    )
  }
  return overviewCache.get(client)
}

const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
const fmt = (d) =>
  new Date(d).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const trackingLink = (carrier, number) => {
  if (!carrier?.trackingUrl) return null
  return carrier.trackingUrl.includes('{guia}')
    ? carrier.trackingUrl.replaceAll('{guia}', encodeURIComponent(number || ''))
    : carrier.trackingUrl
}

export default function ShipmentPanel({
  order,
  onUpdated,
  showToast,
  client = api.admin,
  canDeliver = true,
  canConfigure = true,
}) {
  const [overview, setOverview] = useState(null)
  const [form, setForm] = useState(() => ({
    carrierCode: order.carrierCode || '',
    trackingNumber: order.trackingNumber || '',
    estimatedDeliveryAt: toDateInput(order.estimatedDeliveryAt),
    provider: order.shipmentProvider || 'MANUAL',
  }))
  const [eventForm, setEventForm] = useState({ status: 'IN_TRANSIT', description: '', location: '' })
  const [busy, setBusy] = useState(null)

  useEffect(() => {
    let alive = true
    loadShippingOverview(false, client)
      .then((o) => {
        if (alive) setOverview(o)
      })
      .catch(() => showToast?.({ type: 'error', message: 'No se pudieron cargar las transportadoras' }))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    setForm({
      carrierCode: order.carrierCode || '',
      trackingNumber: order.trackingNumber || '',
      estimatedDeliveryAt: toDateInput(order.estimatedDeliveryAt),
      provider: order.shipmentProvider || 'MANUAL',
    })
  }, [order.id, order.carrierCode, order.trackingNumber, order.estimatedDeliveryAt, order.shipmentProvider])

  if (!SHIPPABLE.includes(order.status)) {
    return (
      <section className="detail-section shipment-panel">
        <h3>Envío</h3>
        <p className="muted">
          {order.status === 'PENDING'
            ? 'Se podrá despachar cuando el pago esté confirmado.'
            : 'Este pedido no se despacha.'}
        </p>
      </section>
    )
  }

  const carriers = overview?.carriers || []
  const enviaReady = overview?.integrations?.envia?.configured
  const selected = carriers.find((c) => c.code === form.carrierCode)
  const needsGuide = form.carrierCode !== 'mensajero'
  const willShip = ['CONFIRMED', 'PROCESSING'].includes(order.status)
  const events = order.shipmentEvents || []
  const link = order.trackingNumber ? trackingLink(order.carrier, order.trackingNumber) : null

  const run = async (key, fn, okMsg) => {
    setBusy(key)
    try {
      const updated = await fn()
      if (updated?.id) onUpdated?.(updated)
      if (okMsg) showToast?.({ type: 'success', message: okMsg })
      return updated
    } catch (err) {
      showToast?.({ type: 'error', message: err.body?.errors?.[0]?.message || err.message || 'No se pudo guardar' })
      return null
    } finally {
      setBusy(null)
    }
  }

  const saveShipment = (e) => {
    e.preventDefault()
    run(
      'ship',
      () =>
        client.setShipment(order.id, {
          carrierCode: form.carrierCode,
          trackingNumber: form.trackingNumber.trim() || null,
          estimatedDeliveryAt: form.estimatedDeliveryAt
            ? new Date(`${form.estimatedDeliveryAt}T12:00:00-05:00`).toISOString()
            : null,
          provider: form.provider,
        }),
      willShip ? 'Pedido despachado: le avisamos al cliente por correo' : 'Datos del envío guardados',
    )
  }

  const addEvent = (e) => {
    e.preventDefault()
    run(
      'event',
      () =>
        client.addShipmentEvent(order.id, {
          status: eventForm.status,
          description: eventForm.description.trim() || SHIPMENT_STATUS[eventForm.status],
          location: eventForm.location.trim() || null,
        }),
      'Novedad agregada',
    ).then((ok) => {
      if (ok) setEventForm({ status: eventForm.status, description: '', location: '' })
    })
  }

  const sync = async () => {
    setBusy('sync')
    try {
      const r = await client.syncShipment(order.id)
      onUpdated?.(await client.orderDetail(order.id))
      showToast?.({
        type: 'success',
        message: r.inserted ? `${r.inserted} novedad(es) nueva(s) de Envia.com` : 'Sin novedades nuevas',
      })
    } catch (err) {
      showToast?.({ type: 'error', message: err.message || 'No se pudo consultar Envia.com' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="detail-section shipment-panel">
      <style>{`
        .shipment-panel { display: flex; flex-direction: column; gap: .75rem; }
        .shipment-panel h3 { margin: 0; font-size: 1rem; }
        .shipment-panel .muted { color: var(--color-gray-500); font-size: .85rem; margin: 0; }
        .shipment-panel .ship-summary { display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; align-items: center; padding: .75rem 1rem; background: var(--color-gray-50); border: 1px solid var(--color-gray-200); border-radius: 8px; font-size: .875rem; }
        .shipment-panel .ship-badge { font-size: .75rem; padding: .15rem .6rem; border-radius: 999px; background: #111; color: #fff; }
        .shipment-panel .ship-badge.warn { background: #e5202f; }
        .shipment-panel form { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: .6rem; align-items: end; }
        .shipment-panel label { display: flex; flex-direction: column; gap: .25rem; font-size: .75rem; color: var(--color-gray-600); }
        .shipment-panel input, .shipment-panel select { padding: .5rem .6rem; border: 1px solid var(--color-gray-300); border-radius: 6px; font-size: .875rem; }
        .shipment-panel .ship-events { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
        .shipment-panel .ship-events li { display: grid; grid-template-columns: 150px 1fr; gap: .75rem; font-size: .85rem; border-bottom: 1px solid var(--color-gray-100); padding-bottom: .45rem; }
        .shipment-panel .ship-events time { color: var(--color-gray-500); font-size: .78rem; }
        .shipment-panel .ship-src { font-size: .7rem; color: var(--color-gray-400); margin-left: .4rem; }
        .shipment-panel .btn-sm { padding: .35rem .75rem; font-size: .8rem; }
        .shipment-panel form .btn { padding: .55rem 1rem; font-size: .875rem; }
        .shipment-panel .btn:not(.btn-primary) { border: 1px solid var(--color-gray-300); background: #fff; }
        .shipment-panel h4 { margin: .5rem 0 0; font-size: .8rem; text-transform: uppercase; letter-spacing: .08em; color: var(--color-gray-500); }
      `}</style>
      <h3>Envío</h3>

      {order.trackingNumber || order.carrierCode ? (
        <div className="ship-summary">
          <span>
            <strong>{order.carrier?.name || order.carrierCode}</strong>
          </span>
          {order.trackingNumber && (
            <span>
              Guía <strong>{order.trackingNumber}</strong>
            </span>
          )}
          {order.shipmentStatus && (
            <span className={`ship-badge${['EXCEPTION', 'RETURNED'].includes(order.shipmentStatus) ? ' warn' : ''}`}>
              {SHIPMENT_STATUS[order.shipmentStatus]}
            </span>
          )}
          <span className="muted">
            {order.shipmentProvider === 'ENVIA' ? 'Rastreo automático (Envia.com)' : 'Rastreo manual'}
          </span>
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer">
              Abrir rastreo ↗
            </a>
          )}
          {order.shipmentProvider === 'ENVIA' && (
            <button type="button" className="btn btn-sm" onClick={sync} disabled={busy === 'sync'}>
              {busy === 'sync' ? 'Consultando…' : 'Consultar ahora'}
            </button>
          )}
        </div>
      ) : (
        <p className="muted">
          {willShip
            ? 'Cuando entregues el paquete a la transportadora, escribe la guía: el pedido pasa a «Enviado» y el cliente recibe un correo con el enlace para seguirlo.'
            : 'Este pedido no tiene guía registrada.'}
        </p>
      )}

      <form onSubmit={saveShipment}>
        <label>
          Transportadora
          <select
            value={form.carrierCode}
            onChange={(e) => setForm({ ...form, carrierCode: e.target.value })}
            required
            disabled={!overview}
          >
            <option value="" disabled>
              {overview ? 'Elige…' : 'Cargando…'}
            </option>
            {carriers
              .filter((c) => c.isActive || c.code === order.carrierCode)
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Número de guía {needsGuide ? '' : '(opcional)'}
          <input
            value={form.trackingNumber}
            onChange={(e) => setForm({ ...form, trackingNumber: e.target.value.replace(/\s+/g, '') })}
            placeholder="Ej. 700012345678"
            maxLength={60}
            pattern="[A-Za-z0-9-]*"
            required={needsGuide}
          />
        </label>
        <label>
          Entrega estimada (opcional)
          <input
            type="date"
            value={form.estimatedDeliveryAt}
            onChange={(e) => setForm({ ...form, estimatedDeliveryAt: e.target.value })}
          />
        </label>
        <label>
          Rastreo
          <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
            <option value="MANUAL">Manual (yo escribo las novedades)</option>
            <option value="ENVIA" disabled={!enviaReady}>
              Envia.com (automático){enviaReady ? '' : ' — sin configurar'}
            </option>
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy === 'ship' || !form.carrierCode}>
          {busy === 'ship' ? 'Guardando…' : willShip ? 'Despachar pedido' : 'Guardar cambios'}
        </button>
      </form>
      {selected && !selected.trackingUrl && needsGuide && (
        <p className="muted hint">
          {selected.name} no tiene enlace de rastreo configurado: el cliente verá la guía sin botón.
          {canConfigure ? ' Puedes añadirlo en Envíos → Transportadoras.' : ' El administrador puede añadirlo.'}
        </p>
      )}

      {(order.trackingNumber || order.carrierCode) && (
        <>
          <h4>Agregar novedad</h4>
          <form onSubmit={addEvent}>
            <label>
              Estado
              <select value={eventForm.status} onChange={(e) => setEventForm({ ...eventForm, status: e.target.value })}>
                {Object.entries(SHIPMENT_STATUS)
                  .filter(([k]) => k !== 'LABEL_CREATED' && (canDeliver || k !== 'DELIVERED'))
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Detalle (lo ve el cliente)
              <input
                value={eventForm.description}
                onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
                placeholder={SHIPMENT_STATUS[eventForm.status]}
                maxLength={500}
              />
            </label>
            <label>
              Ciudad (opcional)
              <input
                value={eventForm.location}
                onChange={(e) => setEventForm({ ...eventForm, location: e.target.value })}
                placeholder="Ej. Pasto"
                maxLength={200}
              />
            </label>
            <button type="submit" className="btn" disabled={busy === 'event'}>
              {busy === 'event' ? 'Guardando…' : 'Agregar'}
            </button>
          </form>
          {eventForm.status === 'DELIVERED' && order.status === 'SHIPPED' && (
            <p className="muted hint">Al marcarlo como entregado, el pedido pasa a «Entregado».</p>
          )}
        </>
      )}

      {events.length > 0 && (
        <>
          <h4>Novedades ({events.length})</h4>
          <ol className="ship-events">
            {events.map((ev) => (
              <li key={ev.id}>
                <time dateTime={ev.occurredAt}>{fmt(ev.occurredAt)}</time>
                <span>
                  <strong>{SHIPMENT_STATUS[ev.status] || ev.status}</strong> — {ev.description}
                  {ev.location ? ` · ${ev.location}` : ''}
                  <span className="ship-src">{ev.source === 'ENVIA' ? 'Envia.com' : 'manual'}</span>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
