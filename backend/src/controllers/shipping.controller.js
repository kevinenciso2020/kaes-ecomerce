import * as Shipping from '../services/shipping.service.js'
import { sendOrderShipped } from '../services/email.service.js'

// Aviso "va en camino" sin bloquear la respuesta (si el correo falla, sólo se registra).
const notifyShipped = (req, orderId) => {
  Promise.resolve()
    .then(() => sendOrderShipped(orderId))
    .catch((err) => req.log?.error({ err, orderId }, 'email.order_shipped_failed'))
}

/** Público: transportadoras activas (código y nombre) para los logos del footer y el checkout. */
export const getPublicCarriers = async (req, res, next) => {
  try {
    const carriers = await Shipping.listCarriers({ activeOnly: true })
    res.set('Cache-Control', 'public, max-age=60')
    res.json(carriers.map(({ code, name }) => ({ code, name })))
  } catch (err) {
    next(err)
  }
}

export const overview = async (req, res, next) => {
  try {
    res.json(await Shipping.getShippingOverview())
  } catch (err) {
    next(err)
  }
}

export const updateCarrier = async (req, res, next) => {
  try {
    res.json(await Shipping.updateCarrier(req.params.code, req.body))
  } catch (err) {
    next(err)
  }
}

export const enviaCarriers = async (req, res, next) => {
  try {
    res.json({ carriers: await Shipping.listEnviaCarriers() })
  } catch (err) {
    next(err)
  }
}

export const board = async (req, res, next) => {
  try {
    res.json(await Shipping.listShipmentBoard(req.query))
  } catch (err) {
    next(err)
  }
}

export const setShipment = async (req, res, next) => {
  try {
    const { order, shippedNow } = await Shipping.setShipment(req.params.id, req.body, { userId: req.user?.id })
    if (shippedNow) notifyShipped(req, order.id)
    res.json(order)
  } catch (err) {
    next(err)
  }
}

export const addEvent = async (req, res, next) => {
  try {
    const { order, shippedNow } = await Shipping.addShipmentEvent(req.params.id, req.body, { userId: req.user?.id })
    if (shippedNow) notifyShipped(req, order.id)
    res.json(order)
  } catch (err) {
    next(err)
  }
}

export const sync = async (req, res, next) => {
  try {
    const result = await Shipping.syncShipment(req.params.id)
    if (result.shippedNow) notifyShipped(req, req.params.id)
    res.json(result)
  } catch (err) {
    next(err)
  }
}

/** Webhook de Envia.com: firma HMAC sobre el cuerpo crudo (ver config/envia.js). */
export const enviaWebhook = async (req, res, next) => {
  try {
    const result = await Shipping.handleEnviaWebhook({ headers: req.headers, rawBody: req.body })
    if (result.shippedNow) notifyShipped(req, result.orderId)
    req.log?.info(
      {
        reqId: req.id,
        orderId: result.orderId,
        ignored: result.ignored,
        reason: result.reason,
        inserted: result.inserted,
      },
      'shipping.envia_webhook',
    )
    res.json({ received: true })
  } catch (err) {
    if (err.status === 401) req.log?.warn({ reqId: req.id, reason: err.reason }, 'shipping.envia_webhook_rejected')
    next(err)
  }
}
