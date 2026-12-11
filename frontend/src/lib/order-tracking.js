// Rastreo del pedido para el cliente (/perfil/ordenes/[id] y /pedido): barra de
// pasos, datos de la guía y novedades de la transportadora. Devuelve HTML (todo
// el texto pasa por escapeHtml) y los estilos están en styles/order-tracking.css.
import { escapeHtml } from './sanitize.js'

export const TRACKING_STEPS = [
  { key: 'placed', label: 'Pedido recibido' },
  { key: 'paid', label: 'Pago confirmado' },
  { key: 'preparing', label: 'Preparando' },
  { key: 'shipped', label: 'En camino' },
  { key: 'out', label: 'En reparto' },
  { key: 'delivered', label: 'Entregado' },
]

/** Paso actual (índice en TRACKING_STEPS) o -1 si el pedido se canceló/reembolsó. */
export const currentStep = (order) => {
  const ship = order?.tracking?.status
  switch (order?.status) {
    case 'PENDING':
      return 0
    case 'CONFIRMED':
      return 1
    case 'PROCESSING':
      return 2
    case 'SHIPPED':
      return ship === 'OUT_FOR_DELIVERY' ? 4 : 3
    case 'DELIVERED':
      return 5
    default:
      return -1
  }
}

const dateFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})
const dayFmt = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'America/Bogota',
})

const fmt = (d, f = dateFmt) => {
  const date = d ? new Date(d) : null
  return date && !Number.isNaN(date.getTime()) ? f.format(date) : ''
}

const isUnsafeUrl = (url) => !/^https:\/\//i.test(url || '')

export const renderTracking = (order) => {
  const step = currentStep(order)
  if (step < 0) return ''
  const t = order.tracking

  const steps = TRACKING_STEPS.map((s, i) => {
    const state = i < step ? 'done' : i === step ? 'current' : 'todo'
    return `<li class="trk-step is-${state}"${i === step ? ' aria-current="step"' : ''}>
      <span class="trk-dot" aria-hidden="true"></span>
      <span class="trk-label">${escapeHtml(s.label)}</span>
    </li>`
  }).join('')

  const headline = {
    0: 'Esperando el pago de tu pedido',
    1: 'Pago confirmado: pronto preparamos tu pedido',
    2: 'Estamos preparando tu pedido',
    3: 'Tu pedido va en camino',
    4: 'Tu pedido está en reparto',
    5: 'Pedido entregado',
  }[step]

  let eta = ''
  if (step === 5 && t?.deliveredAt) eta = `Entregado el ${escapeHtml(fmt(t.deliveredAt, dayFmt))}`
  else if (step >= 3 && t?.estimatedDeliveryAt)
    eta = `Llega aproximadamente el ${escapeHtml(fmt(t.estimatedDeliveryAt, dayFmt))}`

  const exception =
    t?.status === 'EXCEPTION' || t?.status === 'RETURNED'
      ? `<p class="trk-alert" role="status">${escapeHtml(t.statusLabel || 'Novedad en el envío')}. Si necesitas ayuda, escríbenos y lo resolvemos.</p>`
      : ''

  const guide =
    t && (t.carrierName || t.trackingNumber)
      ? `
    <div class="trk-guide">
      <div class="trk-guide-info">
        ${t.carrierName ? `<span class="trk-guide-label">Transportadora</span><strong>${escapeHtml(t.carrierName)}</strong>` : ''}
        ${
          t.trackingNumber
            ? `
          <span class="trk-guide-label">Número de guía</span>
          <span class="trk-guide-number">
            <strong>${escapeHtml(t.trackingNumber)}</strong>
            <button type="button" class="trk-copy" data-copy="${escapeHtml(t.trackingNumber)}">Copiar</button>
          </span>`
            : ''
        }
      </div>
      ${
        t.trackingUrl && !isUnsafeUrl(t.trackingUrl)
          ? `<a class="btn btn-primary trk-link" href="${escapeHtml(t.trackingUrl)}" target="_blank" rel="noopener noreferrer">Rastrear en ${escapeHtml(t.carrierName || 'la transportadora')} ↗</a>`
          : ''
      }
    </div>`
      : ''

  const events = (t?.events || []).length
    ? `
    <h3 class="trk-events-title">Novedades del envío</h3>
    <ol class="trk-events">
      ${t.events
        .map(
          (e, i) => `
        <li class="trk-event${i === 0 ? ' is-latest' : ''}">
          <span class="trk-event-dot" aria-hidden="true"></span>
          <div>
            <p class="trk-event-desc">${escapeHtml(e.description)}</p>
            <p class="trk-event-meta">${escapeHtml(fmt(e.occurredAt))}${e.location ? ` · ${escapeHtml(e.location)}` : ''}</p>
          </div>
        </li>`,
        )
        .join('')}
    </ol>`
    : ''

  return `
    <div class="trk-head">
      <h2 class="card-title">Seguimiento</h2>
      <p class="trk-headline">${escapeHtml(headline)}</p>
      ${eta ? `<p class="trk-eta">${eta}</p>` : ''}
    </div>
    <ol class="trk-steps" style="--trk-progress:${step / (TRACKING_STEPS.length - 1)}">${steps}</ol>
    ${exception}
    ${guide}
    ${events}
  `
}

/** Pinta el rastreo en `el` (lo oculta si no aplica) y activa el botón "Copiar". */
export const mountTracking = (el, order) => {
  if (!el) return
  const html = renderTracking(order)
  el.hidden = !html
  el.innerHTML = html
  el.querySelectorAll('.trk-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy)
        btn.textContent = 'Copiada'
      } catch {
        btn.textContent = 'No se pudo copiar'
      }
      setTimeout(() => {
        btn.textContent = 'Copiar'
      }, 2000)
    })
  })
}
