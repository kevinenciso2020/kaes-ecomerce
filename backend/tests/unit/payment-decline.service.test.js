import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/config/prisma.js', () => ({ prisma: {} }))

const { mpDeclineMessage, getDeclineReason, withDeclineReason } = await import(
  '../../src/services/payment-decline.service.js'
)

const dbWith = (event) => ({ paymentEvent: { findFirst: vi.fn().mockResolvedValue(event) } })

describe('payment-decline.service', () => {
  it('traduce los códigos de MercadoPago', () => {
    expect(mpDeclineMessage('cc_rejected_insufficient_amount')).toBe('Tu tarjeta no tiene fondos suficientes.')
    expect(mpDeclineMessage('cc_rejected_bad_filled_security_code')).toMatch(/CVV/)
    expect(mpDeclineMessage('codigo_desconocido')).toBeNull()
    expect(mpDeclineMessage(undefined)).toBeNull()
  })

  it('usa el último evento DECLINED de MercadoPago', async () => {
    const db = dbWith({ provider: 'MERCADOPAGO', payload: { status_detail: 'cc_rejected_card_disabled' } })
    expect(await getDeclineReason('ord1', db)).toMatch(/no está activa/)
    expect(db.paymentEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orderId: 'ord1', status: 'DECLINED' }, orderBy: { createdAt: 'desc' } }),
    )
  })

  it('sin evento, con Wompi o con código desconocido no da razón', async () => {
    expect(await getDeclineReason('ord1', dbWith(null))).toBeNull()
    expect(await getDeclineReason('ord1', dbWith({ provider: 'WOMPI', payload: {} }))).toBeNull()
    expect(
      await getDeclineReason('ord1', dbWith({ provider: 'MERCADOPAGO', payload: { status_detail: 'x' } })),
    ).toBeNull()
  })

  it('withDeclineReason solo consulta si el pago falló', async () => {
    const db = dbWith({ provider: 'MERCADOPAGO', payload: { status_detail: 'cc_rejected_insufficient_amount' } })
    const ok = { id: 'o', payment: { status: 'COMPLETED' } }
    expect(await withDeclineReason(ok, db)).toBe(ok)
    expect(db.paymentEvent.findFirst).not.toHaveBeenCalled()
    const failed = await withDeclineReason({ id: 'o', payment: { status: 'FAILED' } }, db)
    expect(failed.declineReason).toBe('Tu tarjeta no tiene fondos suficientes.')
    expect(await withDeclineReason(null, db)).toBeNull()
  })
})
