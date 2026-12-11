import React, { useState } from 'react'
import OrderStatusTimeline from './OrderStatusTimeline.jsx'
import EinvoicePanel from './EinvoicePanel.jsx'
import ShipmentPanel from './ShipmentPanel.jsx'
import { cloudinaryUrl, ANCHO_MINIATURA } from '../../lib/images.js'

const STATUS_LABELS = {
  PENDING: { label: 'Pendiente', cls: 'pending' },
  CONFIRMED: { label: 'Confirmado', cls: 'confirmed' },
  PROCESSING: { label: 'Procesando', cls: 'processing' },
  SHIPPED: { label: 'Enviado', cls: 'shipped' },
  DELIVERED: { label: 'Entregado', cls: 'delivered' },
  CANCELLED: { label: 'Cancelado', cls: 'cancelled' },
  REFUNDED: { label: 'Reembolsado', cls: 'refunded' },
}

// Debe coincidir con ALLOWED_TRANSITIONS del backend (admin-orders.service.js)
const ALLOWED_TRANSITIONS = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'SHIPPED', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['SHIPPED', 'CANCELLED', 'REFUNDED'],
  SHIPPED: ['DELIVERED', 'REFUNDED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
}

const TRANSITION_HINTS = {
  CONFIRMED:
    'Confirmar manualmente: descuenta el stock. Para transferencias usa mejor "Aprobar transferencia" (registra el pago).',
  CANCELLED:
    'Si la orden estaba pagada, el stock se devuelve. El reembolso del dinero se hace en el panel de Wompi/MercadoPago.',
  REFUNDED: 'Marca la orden como reembolsada y devuelve el stock. Haz el reembolso en el panel de la pasarela.',
}

const PROVIDER_LABELS = {
  WOMPI: 'Wompi',
  MERCADOPAGO: 'MercadoPago',
  ADDI: 'Addi',
  BANK_TRANSFER: 'Transferencia',
}

const PAYMENT_LABELS = {
  PENDING: { label: 'Pendiente', cls: 'pending' },
  COMPLETED: { label: 'Completado', cls: 'completed' },
  FAILED: { label: 'Fallido', cls: 'failed' },
  REFUNDED: { label: 'Reembolsado', cls: 'refunded' },
}

function TransferReview({ order, onReviewTransfer, showToast }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const pending = order.payment?.status === 'PENDING' && !order.stockDeducted

  const act = async (approve) => {
    if (
      approve &&
      !confirm(
        `¿Confirmas que recibiste $${Number(order.total).toLocaleString('es-CO')} en tu cuenta? Se descontará el stock y se confirmará el pedido.`,
      )
    )
      return
    if (!approve && !note.trim() && !confirm('¿Rechazar sin indicar el motivo al cliente?')) return
    setBusy(true)
    try {
      await onReviewTransfer(order.id, approve, note.trim() || undefined)
      setNote('')
    } catch (err) {
      showToast?.({ type: 'error', message: err.message || 'No se pudo registrar la revisión' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="detail-section transfer-review">
      <h3>Comprobante de transferencia</h3>
      {order.paymentProofUrl ? (
        <a href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer" className="proof-link">
          <img src={order.paymentProofUrl} alt="Comprobante de transferencia" className="proof-img" />
        </a>
      ) : (
        <p className="muted">El cliente aún no ha subido el comprobante.</p>
      )}
      {order.paymentProofAt && (
        <p className="muted">Subido: {new Date(order.paymentProofAt).toLocaleString('es-CO')}</p>
      )}
      {order.paymentProofUrl && pending && onReviewTransfer && (
        <>
          <p className="muted">
            Verifica en tu app del banco o Nequi que llegaron{' '}
            <strong>${Number(order.total).toLocaleString('es-CO')}</strong> con la referencia KAES-
            {order.id.slice(-8).toUpperCase()} antes de aprobar.
          </p>
          <div className="status-control">
            <input
              type="text"
              placeholder="Motivo del rechazo (se le envía al cliente)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              disabled={busy}
            />
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(true)}>
              Aprobar transferencia
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(false)}>
              Rechazar
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export default function OrderDetailModal({
  order,
  onClose,
  onStatusChange,
  onResolveReview,
  onReviewTransfer,
  onOrderUpdated,
  showToast,
}) {
  const allowed = ALLOWED_TRANSITIONS[order.status] || []
  const [newStatus, setNewStatus] = useState(allowed[0] || order.status)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  if (!order) return null

  const handleUpdate = async () => {
    if (newStatus === order.status) {
      showToast?.({ type: 'info', message: 'El estado no cambió' })
      return
    }
    setBusy(true)
    try {
      await onStatusChange(order.id, newStatus, note.trim() || undefined)
      setNote('')
    } catch (err) {
      showToast?.({ type: 'error', message: err.message || 'Error al actualizar estado' })
    } finally {
      setBusy(false)
    }
  }

  const sInfo = STATUS_LABELS[order.status] || { label: order.status, cls: '' }
  const pInfo = order.payment ? PAYMENT_LABELS[order.payment.status] || { label: order.payment.status, cls: '' } : null

  return (
    <div
      className="modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div className="modal-content large">
        <div className="modal-header">
          <h2>
            Orden #{order.id.slice(-6).toUpperCase()}
            <span className={`status-badge large ${sInfo.cls}`}>{sInfo.label}</span>
          </h2>
          <button className="modal-close" onClick={onClose} type="button">
            ×
          </button>
        </div>

        <div className="order-detail-body">
          {order.needsReview && (
            <section className="review-alert" role="alert">
              <strong>⚠️ Requiere revisión</strong>
              <p>{order.reviewNote || 'Esta orden necesita revisión manual.'}</p>
              {onResolveReview && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={async () => {
                    const resolution = prompt('¿Cómo se resolvió? (queda en el historial)')
                    if (resolution === null) return
                    setBusy(true)
                    try {
                      await onResolveReview(order.id, resolution)
                    } catch (err) {
                      showToast?.({ type: 'error', message: err.message })
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Marcar como resuelta
                </button>
              )}
            </section>
          )}
          <section className="detail-section">
            <div className="detail-grid">
              <div>
                <span className="detail-label">Cliente</span>
                <p className="detail-value">{order.user?.name || '—'}</p>
                <p className="detail-sub">{order.user?.email}</p>
                {order.user?.phone && <p className="detail-sub">{order.user.phone}</p>}
              </div>
              <div>
                <span className="detail-label">Fecha</span>
                <p className="detail-value">{new Date(order.createdAt).toLocaleString('es-CO')}</p>
              </div>
              <div>
                <span className="detail-label">Pago</span>
                <p className="detail-value">
                  {pInfo ? <span className={`status-badge ${pInfo.cls}`}>{pInfo.label}</span> : 'Sin pago'}
                </p>
                {order.payment && (
                  <p className="detail-sub">
                    {PROVIDER_LABELS[order.payment.provider] || order.payment.provider} · $
                    {Number(order.payment.amount).toLocaleString('es-CO')} {order.payment.currency}
                  </p>
                )}
              </div>
              {order.shippingAddress && (
                <div>
                  <span className="detail-label">Envío a</span>
                  <p className="detail-value">{order.shippingAddress.fullName || order.shippingAddress.label}</p>
                  <p className="detail-sub">{order.shippingAddress.street}</p>
                  <p className="detail-sub">
                    {order.shippingAddress.municipio}, {order.shippingAddress.departamento}
                  </p>
                  {order.shippingAddress.phone && <p className="detail-sub">📞 {order.shippingAddress.phone}</p>}
                </div>
              )}
            </div>
            {order.notes && (
              <div className="order-notes">
                <span className="detail-label">Notas del cliente</span>
                <p>{order.notes}</p>
              </div>
            )}
          </section>

          {order.paymentProvider === 'BANK_TRANSFER' && (
            <TransferReview order={order} onReviewTransfer={onReviewTransfer} showToast={showToast} />
          )}

          <EinvoicePanel order={order} showToast={showToast} />

          <section className="detail-section">
            <h3>Productos ({order.items?.length || 0})</h3>
            <table className="items-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Variante</th>
                  <th>Cant.</th>
                  <th>Precio</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {(order.items || []).map((item) => {
                  const img = item.product?.images?.[0]?.url
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="item-cell">
                          {img && (
                            <img
                              src={cloudinaryUrl(img, { width: ANCHO_MINIATURA })}
                              alt=""
                              className="item-thumb"
                              loading="lazy"
                            />
                          )}
                          <span>{item.product?.name || 'Producto'}</span>
                        </div>
                      </td>
                      <td>
                        <div className="variant-cell">
                          {item.color && (
                            <span
                              className="color-dot"
                              style={{
                                backgroundColor: item.variant?.colorHex || '#ccc',
                                border: `1px solid #ddd`,
                              }}
                              title={item.color}
                            />
                          )}
                          <span>{[item.color, item.size].filter(Boolean).join(' / ') || '—'}</span>
                        </div>
                      </td>
                      <td>{item.quantity}</td>
                      <td>${Number(item.price).toLocaleString('es-CO')}</td>
                      <td>${(item.quantity * Number(item.price)).toLocaleString('es-CO')}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="totals">
              <p>
                <span>Subtotal</span>
                <span>${Number(order.subtotal).toLocaleString('es-CO')}</span>
              </p>
              {Number(order.discount) > 0 && (
                <p className="discount">
                  <span>Descuento {order.couponCode && `(${order.couponCode})`}</span>
                  <span>-${Number(order.discount).toLocaleString('es-CO')}</span>
                </p>
              )}
              <p>
                <span>Envío</span>
                <span>
                  {Number(order.shipping) === 0 ? 'Gratis' : `$${Number(order.shipping).toLocaleString('es-CO')}`}
                </span>
              </p>
              <p className="total-row">
                <span>
                  <strong>Total</strong>
                </span>
                <span>
                  <strong>${Number(order.total).toLocaleString('es-CO')}</strong>
                </span>
              </p>
            </div>
          </section>

          {order.profit && <ProfitSection profit={order.profit} status={order.status} />}

          <ShipmentPanel order={order} onUpdated={onOrderUpdated} showToast={showToast} />

          <section className="detail-section">
            <h3>Cambiar estado</h3>
            {allowed.length === 0 ? (
              <p className="muted">Esta orden está {sInfo.label.toLowerCase()} y no admite más cambios de estado.</p>
            ) : (
              <>
                <div className="status-control">
                  <select value={newStatus} onChange={(e) => setNewStatus(e.target.value)} disabled={busy}>
                    {allowed.map((key) => (
                      <option key={key} value={key}>
                        {STATUS_LABELS[key]?.label || key}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Nota interna (opcional)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={1000}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleUpdate}
                    disabled={busy || newStatus === order.status}
                  >
                    {busy ? 'Guardando…' : 'Actualizar estado'}
                  </button>
                </div>
                {TRANSITION_HINTS[newStatus] && <p className="muted hint">{TRANSITION_HINTS[newStatus]}</p>}
              </>
            )}
          </section>

          <section className="detail-section">
            <h3>Historial de cambios ({order.statusLogs?.length || 0})</h3>
            <OrderStatusTimeline logs={order.statusLogs || []} />
          </section>
        </div>
      </div>

      <style>{`
        .modal-content.large { max-width: 820px; }
        .review-alert { background: #fff7ed; border: 1px solid #fb923c; color: #9a3412; border-radius: 8px; padding: 0.85rem 1rem; display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 1rem; }
        .review-alert p { margin: 0; font-size: 0.85rem; }
        .review-alert button { align-self: flex-start; }
        .muted { color: #777; font-size: 0.8rem; }
        .hint { margin-top: 0.5rem; }
        .modal-header h2 { display: flex; align-items: center; gap: 0.75rem; font-size: 1.1rem; margin: 0; }
        .status-badge.large { font-size: 0.75rem; padding: 0.25rem 0.7rem; }
        .order-detail-body { padding: 1.5rem; display: flex; flex-direction: column; gap: 1.5rem; max-height: 75vh; overflow-y: auto; }
        .detail-section { display: flex; flex-direction: column; gap: 0.75rem; }
        .detail-section h3 { font-size: 0.85rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--color-gray-500, #555); margin: 0; }
        .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; padding: 1rem; background: var(--color-gray-50, #fafafa); border-radius: 8px; }
        .detail-label { display: block; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--color-gray-500, #555); margin-bottom: 0.25rem; }
        .detail-value { margin: 0; font-weight: 500; font-size: 0.9rem; }
        .detail-sub { margin: 0; font-size: 0.8rem; color: var(--color-gray-500, #555); }
        .order-notes { padding: 0.75rem; background: #fef3c7; border-radius: 6px; font-size: 0.85rem; }
        .order-notes p { margin: 0.25rem 0 0; }
        .items-table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
        .items-table th, .items-table td { padding: 0.5rem; text-align: left; border-bottom: 1px solid var(--color-gray-100, #f5f5f5); }
        .items-table th { font-size: 0.7rem; text-transform: uppercase; color: var(--color-gray-500, #555); font-weight: 600; }
        .item-cell { display: flex; align-items: center; gap: 0.5rem; }
        .item-thumb { width: 32px; height: 32px; object-fit: cover; border-radius: 4px; }
        .variant-cell { display: flex; align-items: center; gap: 0.5rem; }
        .color-dot { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; }
        .totals { margin-top: 0.75rem; }
        .totals p { display: flex; justify-content: space-between; padding: 0.35rem 0; font-size: 0.85rem; border-bottom: 1px solid var(--color-gray-100, #f5f5f5); }
        .totals .total-row { font-size: 1rem; padding-top: 0.75rem; border-bottom: none; }
        .totals .discount { color: #16a34a; }
        .profit-row.minus span:last-child { color: var(--color-gray-600, #555); }
        .profit-row.result { font-size: 1rem; padding-top: 0.75rem; border-bottom: none; }
        .profit-row.result.negative span:last-child { color: #dc2626; }
        .profit-note { font-size: 0.78rem; color: var(--color-gray-500, #666); margin: 0.4rem 0 0; line-height: 1.45; }
        .profit-warn { font-size: 0.8rem; color: #b45309; background: #fffbeb; border-radius: 6px; padding: 0.45rem 0.6rem; margin: 0.5rem 0 0; }
        .status-control { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
        .status-control select, .status-control input {
          padding: 0.5rem 0.75rem; border: 1px solid var(--color-gray-200, #eee);
          border-radius: 6px; font-size: 0.875rem; font-family: inherit;
        }
        .status-control input { flex: 1; min-width: 200px; }
        .modal { position: fixed; inset: 0; background: rgba(0,0,0,0.5); display: flex; align-items: flex-start; justify-content: center; z-index: 1000; padding: 2rem 1rem; overflow-y: auto; }
        .modal-content { background: var(--color-white); border-radius: 12px; width: 100%; max-width: 600px; }
        .modal-header { display: flex; justify-content: space-between; align-items: center; padding: 1.25rem 1.5rem; border-bottom: 1px solid var(--color-gray-200); }
        .modal-close { background: none; border: none; font-size: 1.5rem; cursor: pointer; line-height: 1; padding: 4px 8px; }
        .btn { padding: 0.5rem 1rem; border-radius: 6px; font-size: 0.875rem; cursor: pointer; border: 1px solid transparent; }
        .btn-primary { background: var(--color-black, #000); color: var(--color-white, #fff); }
        .btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }
        .btn-danger { background: #dc2626; color: #fff; }
        .btn-danger:disabled { opacity: 0.5; cursor: not-allowed; }
        .transfer-review { padding: 1rem; border: 1px solid #93c5fd; background: #eff6ff; border-radius: 8px; }
        .proof-link { align-self: flex-start; }
        .proof-img { max-width: 260px; max-height: 360px; border-radius: 6px; border: 1px solid #ddd; display: block; }
        .status-badge.pending    { background: #fef3c7; color: #92400e; }
        .status-badge.confirmed  { background: #dbeafe; color: #1e40af; }
        .status-badge.processing { background: #e0e7ff; color: #3730a3; }
        .status-badge.shipped    { background: #d1fae5; color: #065f46; }
        .status-badge.delivered  { background: #dcfce7; color: #166534; }
        .status-badge.cancelled  { background: #fee2e2; color: #991b1b; }
        .status-badge.refunded   { background: #f3e8ff; color: #6b21a8; }
        .status-badge.completed  { background: #dcfce7; color: #166534; }
        .status-badge.failed     { background: #fee2e2; color: #991b1b; }
      `}</style>
    </div>
  )
}

const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`

const PAID_STATUSES = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']

// Ganancia del pedido (solo para el admin): total − comisión − envío − costo.
function ProfitSection({ profit, status }) {
  const paid = PAID_STATUSES.includes(status)
  return (
    <section className="detail-section">
      <h3>Ganancia</h3>
      {!paid && (
        <p className="profit-warn">
          Este pedido no cuenta como venta ({status === 'PENDING' ? 'aún no está pagado' : 'cancelado o reembolsado'}).
          El cálculo es solo de referencia.
        </p>
      )}
      <div className="totals">
        <p className="profit-row">
          <span>Total cobrado</span>
          <span>{money(profit.total)}</span>
        </p>
        <p className="profit-row minus">
          <span>Comisión de la pasarela</span>
          <span>{profit.feeKnown ? `−${money(profit.fee)}` : 'Sin dato'}</span>
        </p>
        <p className="profit-row minus">
          <span>Envío (transportadora)</span>
          <span>−{money(profit.shipping)}</span>
        </p>
        <p className="profit-row minus">
          <span>Costo de las prendas</span>
          <span>−{money(profit.cost)}</span>
        </p>
        <p className={`profit-row result ${profit.netProfit < 0 ? 'negative' : ''}`}>
          <span>
            <strong>Ganancia neta</strong>
          </span>
          <span>
            <strong>{money(profit.netProfit)}</strong> <small>({profit.margin} %)</small>
          </span>
        </p>
      </div>
      {profit.taxWithheld > 0 && (
        <p className="profit-note">
          Además la pasarela retuvo {money(profit.taxWithheld)} en impuestos (retención en la fuente / ICA). No se resta
          de la ganancia: es un anticipo que descuentas en tu declaración.
          {profit.netReceived != null && (
            <>
              {' '}
              Te llegó a la cuenta: <strong>{money(profit.netReceived)}</strong>.
            </>
          )}
        </p>
      )}
      {profit.itemsWithoutCost > 0 && (
        <p className="profit-warn">
          {profit.itemsWithoutCost === 1 ? 'Una prenda no tiene' : `${profit.itemsWithoutCost} prendas no tienen`} costo
          registrado: la ganancia está sobreestimada. Agrega el costo en el producto (aplica a las ventas nuevas).
        </p>
      )}
      {!profit.feeKnown && paid && (
        <p className="profit-warn">
          La pasarela no informó la comisión de este pago (pedidos anteriores a este cálculo).
        </p>
      )}
    </section>
  )
}
