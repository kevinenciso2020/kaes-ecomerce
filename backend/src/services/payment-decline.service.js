import { prisma } from '../config/prisma.js'

// Razón de un pago rechazado, en palabras para el cliente.
// MercadoPago manda el motivo en `status_detail`; se guarda en el payload del
// PaymentEvent (rutas de webhook y verify). Wompi manda `status_message` en texto
// libre (a veces en inglés), así que para Wompi no se muestra razón.

const MP_REASONS = {
  cc_rejected_insufficient_amount: 'Tu tarjeta no tiene fondos suficientes.',
  cc_rejected_bad_filled_card_number: 'El número de la tarjeta no es correcto. Revísalo e inténtalo de nuevo.',
  cc_rejected_bad_filled_date: 'La fecha de vencimiento de la tarjeta no es correcta.',
  cc_rejected_bad_filled_security_code: 'El código de seguridad (CVV) de la tarjeta no es correcto.',
  cc_rejected_bad_filled_other: 'Algún dato de la tarjeta no es correcto. Revísalos e inténtalo de nuevo.',
  cc_rejected_call_for_authorize: 'Tu banco necesita que autorices este pago. Llama a tu banco y vuelve a intentarlo.',
  cc_rejected_card_disabled: 'Tu tarjeta no está activa. Llama a tu banco para activarla.',
  cc_rejected_card_error: 'No se pudo procesar la tarjeta. Intenta con otra tarjeta u otro medio de pago.',
  cc_rejected_duplicated_payment:
    'Ya hiciste un pago por este mismo valor hace poco. Si necesitas pagar de nuevo, usa otra tarjeta u otro medio de pago.',
  cc_rejected_high_risk: 'El pago fue rechazado por seguridad. Intenta con otro medio de pago.',
  rejected_high_risk: 'El pago fue rechazado por seguridad. Intenta con otro medio de pago.',
  cc_rejected_max_attempts: 'Llegaste al límite de intentos con esta tarjeta. Usa otra tarjeta u otro medio de pago.',
  cc_rejected_invalid_installments: 'Tu tarjeta no acepta ese número de cuotas. Elige otro número de cuotas.',
  cc_rejected_card_type_not_allowed:
    'Este tipo de tarjeta no se acepta para este pago. Usa otra tarjeta u otro medio de pago.',
  cc_amount_rate_limit_exceeded:
    'Superaste el cupo disponible de este medio de pago. Usa otra tarjeta u otro medio de pago.',
  cc_rejected_3ds_challenge: 'No se completó la verificación de seguridad de tu banco.',
  cc_rejected_3ds_mandatory: 'No se completó la verificación de seguridad de tu banco.',
  cc_rejected_blacklist: 'Tu banco no aprobó el pago. Intenta con otra tarjeta u otro medio de pago.',
  cc_rejected_other_reason: 'Tu banco no aprobó el pago. Intenta con otra tarjeta u otro medio de pago.',
  rejected_by_bank: 'Tu banco no aprobó el pago. Intenta con otra tarjeta u otro medio de pago.',
  rejected_by_regulations:
    'El pago fue rechazado por normas del banco o de la pasarela. Intenta con otro medio de pago.',
  rejected_insufficient_data: 'Faltaron datos para procesar el pago. Inténtalo de nuevo.',
}

/** Mensaje en español para un `status_detail` de MercadoPago, o null si no se conoce. */
export const mpDeclineMessage = (statusDetail) => MP_REASONS[statusDetail] || null

/**
 * Razón del último rechazo registrado para la orden, o null.
 * Solo se consulta cuando el pago de la orden quedó FAILED.
 */
export const getDeclineReason = async (orderId, db = prisma) => {
  const event = await db.paymentEvent.findFirst({
    where: { orderId, status: 'DECLINED' },
    orderBy: { createdAt: 'desc' },
    select: { provider: true, payload: true },
  })
  if (!event || event.provider !== 'MERCADOPAGO') return null
  return mpDeclineMessage(event.payload?.status_detail)
}

/** Agrega `declineReason` a la respuesta de estado de una orden cuyo pago falló. */
export const withDeclineReason = async (order, db = prisma) => {
  if (!order || order.payment?.status !== 'FAILED') return order
  const declineReason = await getDeclineReason(order.id, db)
  return declineReason ? { ...order, declineReason } : order
}
