import { describe, it, expect, vi, beforeEach } from 'vitest'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'

// Rutas de pago con la BD y los proveedores mockeados. La lógica transaccional
// real (idempotencia, stock, carreras) se prueba contra PostgreSQL en
// tests/db/payments.db.test.js.

const mocks = vi.hoisted(() => ({
  prisma: {
    order: { findUnique: vi.fn(), update: vi.fn() },
    product: { findUnique: vi.fn() },
    productVariant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    paymentEvent: { findFirst: vi.fn() },
  },
  processPaymentUpdate: vi.fn(),
  preferenceCreate: vi.fn(),
  paymentGet: vi.fn(),
  paymentSearch: vi.fn(),
  getTransaction: vi.fn(),
  addiCreateApplication: vi.fn(),
  addiGetAmountLimits: vi.fn(),
  uploadProof: vi.fn(),
}))

vi.mock('../../src/config/prisma.js', () => ({ prisma: mocks.prisma }))

vi.mock('../../src/middleware/upload.middleware.js', async () => {
  const { makeUploadMock } = await import('../mocks/upload.mock.js')
  return makeUploadMock()
})

vi.mock('../../src/services/payment.service.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, processPaymentUpdate: mocks.processPaymentUpdate }
})

vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(),
  Preference: vi.fn().mockImplementation(function () {
    return { create: mocks.preferenceCreate }
  }),
  Payment: vi.fn().mockImplementation(function () {
    return { get: mocks.paymentGet, search: mocks.paymentSearch }
  }),
}))

vi.mock('../../src/config/wompi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getTransaction: mocks.getTransaction,
    default: { ...actual.default, getTransaction: mocks.getTransaction },
  }
})

vi.mock('../../src/config/addi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, createApplication: mocks.addiCreateApplication, getAmountLimits: mocks.addiGetAmountLimits }
})

vi.mock('../../src/services/bank-transfer.service.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, uploadProof: mocks.uploadProof }
})

import request from 'supertest'
import app from '../../src/app.js'
import { signGuestToken } from '../../src/services/guest.service.js'

const tokenFor = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '15m' })
const customerToken = () => tokenFor({ id: 'u1', email: 'c@d.com', role: 'CUSTOMER', emailVerified: true })
const otherToken = () => tokenFor({ id: 'u2', email: 'x@d.com', role: 'CUSTOMER', emailVerified: true })

const baseOrder = (overrides = {}) => ({
  id: 'ord1',
  userId: 'u1',
  status: 'PENDING',
  stockDeducted: false,
  total: '64900',
  paymentProvider: null,
  mpPreferenceId: null,
  user: { email: 'c@d.com', name: 'Cliente' },
  shippingAddress: { fullName: 'Cliente Uno', phone: '3001234567' },
  items: [{ productId: 'p1', variantId: null, quantity: 1 }],
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.WOMPI_PUBLIC_KEY = 'pub_test_abc'
  process.env.WOMPI_INTEGRITY_SECRET = 'test_integrity'
  process.env.WOMPI_EVENTS_SECRET = 'test_events'
  process.env.MP_WEBHOOK_SECRET = 'mp_secret'
  process.env.FRONTEND_URL = 'http://localhost:4321'
  process.env.BACKEND_URL = 'https://api.kaes.test'
  mocks.prisma.product.findUnique.mockResolvedValue({ stock: 10 })
  mocks.prisma.order.update.mockResolvedValue({})
  mocks.processPaymentUpdate.mockResolvedValue({ outcome: 'CONFIRMED', duplicate: false })
})

// ─────────────────────────────────────────────────────────────
// Wompi checkout
// ─────────────────────────────────────────────────────────────
describe('POST /api/v1/payments/wompi/checkout', () => {
  const post = (token, body) =>
    request(app).post('/api/v1/payments/wompi/checkout').set('Authorization', `Bearer ${token}`).send(body)

  it('401 sin sesión', async () => {
    const res = await request(app).post('/api/v1/payments/wompi/checkout').send({ orderId: 'ord1' })
    expect(res.status).toBe(401)
  })

  it('devuelve la URL del Web Checkout con el TOTAL de la orden y firma de integridad', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await post(customerToken(), { orderId: 'ord1' })
    expect(res.status).toBe(200)
    const url = new URL(res.body.checkoutUrl)
    expect(url.hostname).toBe('checkout.wompi.co')
    expect(url.searchParams.get('amount-in-cents')).toBe('6490000')
    expect(url.searchParams.get('reference')).toMatch(/^KAES-ord1-/)
    expect(url.searchParams.get('redirect-url')).toBe(
      'http://localhost:4321/checkout/resultado?orderId=ord1&provider=wompi',
    )
    expect(url.searchParams.get('signature:integrity')).toMatch(/^[a-f0-9]{64}$/)
    expect(mocks.prisma.order.update).toHaveBeenCalledWith({
      where: { id: 'ord1' },
      data: { paymentProvider: 'WOMPI', mpPreferenceId: res.body.reference },
    })
  })

  it('404 si la orden es de otro usuario (no revela que existe)', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await post(otherToken(), { orderId: 'ord1' })
    expect(res.status).toBe(404)
  })

  it('409 si la orden ya está pagada o cancelada', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder({ status: 'CONFIRMED', stockDeducted: true }))
    expect((await post(customerToken(), { orderId: 'ord1' })).body.code).toBe('ORDER_ALREADY_PAID')
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder({ status: 'CANCELLED' }))
    expect((await post(customerToken(), { orderId: 'ord1' })).status).toBe(409)
  })

  it('409 ORDER_IN_REVIEW si ya hay un pago aprobado sin confirmar (evita doble cobro)', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(
      baseOrder({ needsReview: true, payment: { status: 'COMPLETED' } }),
    )
    const res = await post(customerToken(), { orderId: 'ord1' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ORDER_IN_REVIEW')

    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder({ payment: { status: 'COMPLETED' } }))
    expect((await post(customerToken(), { orderId: 'ord1' })).body.code).toBe('ORDER_IN_REVIEW')
    expect(mocks.prisma.order.update).not.toHaveBeenCalled()
  })

  it('409 si un producto se agotó antes de pagar', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.prisma.product.findUnique.mockResolvedValueOnce({ stock: 0 })
    const res = await post(customerToken(), { orderId: 'ord1' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('INSUFFICIENT_STOCK')
  })

  it('503 si Wompi no está configurado', async () => {
    delete process.env.WOMPI_INTEGRITY_SECRET
    const res = await post(customerToken(), { orderId: 'ord1' })
    expect(res.status).toBe(503)
  })

  it('403 si el email no está verificado (confirmado contra la BD)', async () => {
    mocks.prisma.user.findUnique.mockResolvedValueOnce({ emailVerified: false, isActive: true })
    const res = await post(tokenFor({ id: 'u1', role: 'CUSTOMER', emailVerified: false }), { orderId: 'ord1' })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED')
  })

  it('deja pasar si el token está desactualizado pero la BD dice verificado', async () => {
    mocks.prisma.user.findUnique.mockResolvedValueOnce({ emailVerified: true, isActive: true })
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await post(tokenFor({ id: 'u1', role: 'CUSTOMER', emailVerified: false }), { orderId: 'ord1' })
    expect(res.status).toBe(200)
  })
})

// ─────────────────────────────────────────────────────────────
// Wompi webhook
// ─────────────────────────────────────────────────────────────
describe('POST /api/v1/payments/wompi/webhook', () => {
  const signedEvent = (tx, secret = 'test_events') => {
    const event = {
      event: 'transaction.updated',
      data: { transaction: tx },
      signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'] },
      timestamp: 1790000000,
    }
    event.signature.checksum = crypto
      .createHash('sha256')
      .update(`${tx.id}${tx.status}${tx.amount_in_cents}${event.timestamp}${secret}`)
      .digest('hex')
      .toUpperCase()
    return event
  }
  const tx = { id: 'tx-1', status: 'APPROVED', amount_in_cents: 6490000, reference: 'KAES-ord1-abc', currency: 'COP' }

  const send = (event) =>
    request(app)
      .post('/api/v1/payments/wompi/webhook')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(event))

  beforeEach(() => {
    // La API de Wompi es la fuente de verdad: por defecto confirma lo mismo que el evento.
    mocks.getTransaction.mockResolvedValue(tx)
  })

  it('procesa un evento firmado (sin Origin: exento de CSRF) y responde 200', async () => {
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(200)
    expect(mocks.getTransaction).toHaveBeenCalledWith('tx-1')
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'WOMPI',
        orderId: 'ord1',
        providerPaymentId: 'tx-1',
        status: 'APPROVED',
        amount: 64900,
        source: 'webhook',
      }),
    )
  })

  it('usa el estado y el monto que da la API de Wompi, no los del evento', async () => {
    mocks.getTransaction.mockResolvedValueOnce({ ...tx, status: 'DECLINED', amount_in_cents: 100 })
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPaymentId: 'tx-1',
        status: 'DECLINED',
        amount: 1,
      }),
    )
  })

  it('no procesa si la transacción de la API es de otra orden', async () => {
    mocks.getTransaction.mockResolvedValueOnce({ ...tx, reference: 'KAES-otraorden-abc' })
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('500 sin procesar si la API de Wompi no responde (Wompi reintenta)', async () => {
    mocks.getTransaction.mockRejectedValueOnce(new Error('timeout'))
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(500)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('con Wompi apagado ignora el evento aunque la firma sea válida', async () => {
    delete process.env.WOMPI_PUBLIC_KEY
    delete process.env.WOMPI_INTEGRITY_SECRET
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(200)
    expect(mocks.getTransaction).not.toHaveBeenCalled()
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it.each(['your-webhook-secret', 'tu_webhook_secret_wompi', 'test_events_xxxxxxxxxxxxx'])(
    'un secreto de ejemplo (%s) cuenta como Wompi apagado',
    async (placeholder) => {
      delete process.env.WOMPI_EVENTS_SECRET
      process.env.WOMPI_WEBHOOK_SECRET = placeholder
      try {
        const res = await send(signedEvent(tx, placeholder))
        expect(res.status).toBe(200)
        expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
      } finally {
        delete process.env.WOMPI_WEBHOOK_SECRET
      }
    },
  )

  it('401 con firma inválida o evento alterado', async () => {
    const event = signedEvent(tx)
    event.data.transaction.amount_in_cents = 100
    const res = await send(event)
    expect(res.status).toBe(401)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('401 si la firma fue hecha con otro secreto', async () => {
    const res = await send(signedEvent(tx, 'secreto_falso'))
    expect(res.status).toBe(401)
  })

  it('500 si el procesamiento falla (Wompi reintenta; es idempotente)', async () => {
    mocks.processPaymentUpdate.mockRejectedValueOnce(new Error('db caída'))
    const res = await send(signedEvent(tx))
    expect(res.status).toBe(500)
  })

  it('200 sin procesar si la referencia no es de esta tienda', async () => {
    const res = await send(signedEvent({ ...tx, reference: 'otra-tienda-123' }))
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────
// MercadoPago
// ─────────────────────────────────────────────────────────────
describe('POST /api/v1/payments/create-preference', () => {
  it('crea una preferencia por el TOTAL de la orden con notification_url en /api/v1', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.preferenceCreate.mockResolvedValueOnce({
      id: 'pref-1',
      init_point: 'https://mp/init',
      sandbox_init_point: 'https://sandbox/init',
    })

    const res = await request(app)
      .post('/api/v1/payments/create-preference')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })

    expect(res.status).toBe(200)
    // Nunca se usa sandbox_init_point
    expect(res.body.checkoutUrl).toBe('https://mp/init')
    const body = mocks.preferenceCreate.mock.calls[0][0].body
    expect(body.items).toEqual([expect.objectContaining({ quantity: 1, unit_price: 64900, currency_id: 'COP' })])
    expect(body.notification_url).toBe('https://api.kaes.test/api/v1/payments/webhook')
    expect(body.external_reference).toBe('ord1')
  })

  it('envía unit_price en pesos enteros (MercadoPago rechaza decimales en COP)', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce({ ...baseOrder(), total: 45990.5 })
    mocks.preferenceCreate.mockResolvedValueOnce({ id: 'pref-2', init_point: 'https://mp/init' })

    const res = await request(app)
      .post('/api/v1/payments/create-preference')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })

    expect(res.status).toBe(200)
    const body = mocks.preferenceCreate.mock.calls[0][0].body
    expect(Number.isInteger(body.items[0].unit_price)).toBe(true)
    expect(body.items[0].unit_price).toBe(45991)
  })

  it('404 para la orden de otro usuario', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await request(app)
      .post('/api/v1/payments/create-preference')
      .set('Authorization', `Bearer ${otherToken()}`)
      .send({ orderId: 'ord1' })
    expect(res.status).toBe(404)
    expect(mocks.preferenceCreate).not.toHaveBeenCalled()
  })

  it('responde (no se cuelga) si MercadoPago falla', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.preferenceCreate.mockRejectedValueOnce(new Error('MP caído'))
    const res = await request(app)
      .post('/api/v1/payments/create-preference')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('Error interno del servidor')
  })
})

// ─────────────────────────────────────────────────────────────
// Inicio de pago con fallback entre pasarelas
// ─────────────────────────────────────────────────────────────
describe('POST /api/v1/payments/start (fallback)', () => {
  const start = (body, token = customerToken()) =>
    request(app).post('/api/v1/payments/start').set('Authorization', `Bearer ${token}`).send(body)

  it('400 si el método no es válido', async () => {
    const res = await start({ orderId: 'ord1', method: 'paypal' })
    expect(res.status).toBe(400)
  })

  it('usa el método elegido sin fallback cuando funciona', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await start({ orderId: 'ord1', method: 'wompi' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ method: 'wompi', requestedMethod: 'wompi', fallback: false })
    expect(new URL(res.body.checkoutUrl).hostname).toBe('checkout.wompi.co')
    expect(mocks.preferenceCreate).not.toHaveBeenCalled()
  })

  it('si MercadoPago falla, cae a Wompi y lo informa', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.preferenceCreate.mockRejectedValueOnce(new Error('MP caído'))
    const res = await start({ orderId: 'ord1', method: 'mercadopago' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ method: 'wompi', requestedMethod: 'mercadopago', fallback: true })
    expect(mocks.prisma.order.update).toHaveBeenCalledWith({
      where: { id: 'ord1' },
      data: expect.objectContaining({ paymentProvider: 'WOMPI' }),
    })
  })

  it('si Wompi no está disponible, cae a MercadoPago', async () => {
    delete process.env.WOMPI_INTEGRITY_SECRET
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.preferenceCreate.mockResolvedValueOnce({ id: 'pref-1', init_point: 'https://mp/init' })
    const res = await start({ orderId: 'ord1', method: 'wompi' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ method: 'mercadopago', fallback: true, checkoutUrl: 'https://mp/init' })
  })

  it('503 NO_PAYMENT_GATEWAY si ninguna pasarela responde', async () => {
    delete process.env.WOMPI_INTEGRITY_SECRET
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.preferenceCreate.mockRejectedValueOnce(new Error('MP caído'))
    const res = await start({ orderId: 'ord1', method: 'wompi' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('NO_PAYMENT_GATEWAY')
  })

  it('un error de la orden (ya pagada) NO activa el fallback', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder({ status: 'CONFIRMED', stockDeducted: true }))
    const res = await start({ orderId: 'ord1', method: 'wompi' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ORDER_ALREADY_PAID')
    expect(mocks.preferenceCreate).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────
// Pagos de invitado (token en x-guest-token, sin cuenta)
// ─────────────────────────────────────────────────────────────
describe('Pagos como invitado', () => {
  const guestOrder = (over = {}) =>
    baseOrder({
      userId: null,
      user: null,
      shippingAddress: null,
      guestEmail: 'ana@correo.com',
      guestName: 'Ana',
      guestPhone: '3001234567',
      guestShipping: {
        fullName: 'Ana P',
        phone: '3001234567',
        street: 'Calle 1',
        departamento: 'Antioquia',
        municipio: 'Medellín',
      },
      ...over,
    })
  const startAs = (token, body = { orderId: 'ord1', method: 'wompi' }) =>
    request(app).post('/api/v1/payments/start').set('x-guest-token', token).send(body)

  it('paga con el token de SU orden, sin cuenta ni email verificado', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(guestOrder())
    const res = await startAs(signGuestToken('ord1'))
    expect(res.status).toBe(200)
    const url = new URL(res.body.checkoutUrl)
    expect(url.searchParams.get('customer-data:email')).toBe('ana@correo.com')
  })

  it('404 con el token de otra orden', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(guestOrder())
    expect((await startAs(signGuestToken('otra'))).status).toBe(404)
  })

  it('401 sin sesión ni token; un token de invitado no abre órdenes de cuentas', async () => {
    expect((await request(app).post('/api/v1/payments/start').send({ orderId: 'ord1', method: 'wompi' })).status).toBe(
      401,
    )
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    expect((await startAs(signGuestToken('ord1'))).status).toBe(404)
  })

  it('consulta el estado de su orden con el token', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce({
      id: 'ord1',
      userId: null,
      status: 'PENDING',
      total: '64900',
      payment: null,
    })
    const res = await request(app).get('/api/v1/payments/status/ord1').set('x-guest-token', signGuestToken('ord1'))
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('PENDING')
  })
})

describe('POST /api/v1/payments/webhook (MercadoPago)', () => {
  const sign = (dataId, requestId, ts = '1790000000') => {
    const v1 = crypto
      .createHmac('sha256', 'mp_secret')
      .update(`id:${dataId};request-id:${requestId};ts:${ts};`)
      .digest('hex')
    return `ts=${ts},v1=${v1}`
  }

  it('verifica la firma con data.id del query y procesa el pago consultado a la API de MP', async () => {
    mocks.paymentGet.mockResolvedValueOnce({
      id: 555,
      status: 'approved',
      transaction_amount: 64900,
      currency_id: 'COP',
      external_reference: 'ord1',
    })
    const res = await request(app)
      .post('/api/v1/payments/webhook?data.id=555&type=payment')
      .set('x-signature', sign('555', 'req-1'))
      .set('x-request-id', 'req-1')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ type: 'payment', data: { id: '555' } }))

    expect(res.status).toBe(200)
    expect(mocks.paymentGet).toHaveBeenCalledWith({ id: '555' })
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'MERCADOPAGO',
        orderId: 'ord1',
        providerPaymentId: '555',
        status: 'APPROVED',
        amount: 64900,
        fees: { providerFee: null, taxWithheld: null, netReceived: null },
      }),
    )
  })

  it('401 si la firma no coincide', async () => {
    const res = await request(app)
      .post('/api/v1/payments/webhook?data.id=555&type=payment')
      .set('x-signature', sign('999', 'req-1'))
      .set('x-request-id', 'req-1')
      .send({})
    expect(res.status).toBe(401)
    expect(mocks.paymentGet).not.toHaveBeenCalled()
  })

  it('IPN (?topic=payment&id=…) con x-signature no verificable se acepta y se consulta a la API', async () => {
    mocks.paymentGet.mockResolvedValueOnce({
      id: 555,
      status: 'approved',
      transaction_amount: 64900,
      currency_id: 'COP',
      external_reference: 'ord1',
    })
    const res = await request(app)
      .post('/api/v1/payments/webhook?topic=payment&id=555')
      .set('x-signature', sign('otra-cosa', 'req-1'))
      .set('x-request-id', 'req-1')
      .send({})
    expect(res.status).toBe(200)
    expect(mocks.paymentGet).toHaveBeenCalledWith({ id: '555' })
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ providerPaymentId: '555', status: 'APPROVED' }),
    )
  })

  it('IPN de merchant_order con x-signature responde 200 sin consultar pagos', async () => {
    const res = await request(app)
      .post('/api/v1/payments/webhook?topic=merchant_order&id=1')
      .set('x-signature', sign('1', 'otra'))
      .set('x-request-id', 'req-1')
      .send({})
    expect(res.status).toBe(200)
    expect(mocks.paymentGet).not.toHaveBeenCalled()
  })

  it('ignora (200) notificaciones que no son de pagos', async () => {
    const res = await request(app).post('/api/v1/payments/webhook?topic=merchant_order&id=1').send({})
    expect(res.status).toBe(200)
    expect(mocks.paymentGet).not.toHaveBeenCalled()
  })

  it('la ruta antigua sin /v1 ya no es la notification_url', async () => {
    const res = await request(app).post('/api/payments/webhook').send({})
    expect(res.status).not.toBe(200)
  })
})

// ─────────────────────────────────────────────────────────────
// Verificación manual y estado
// ─────────────────────────────────────────────────────────────
describe('POST /api/v1/payments/verify/:orderId', () => {
  it('consulta la transacción en Wompi y la procesa como un webhook', async () => {
    mocks.prisma.order.findUnique
      .mockResolvedValueOnce({ id: 'ord1', userId: 'u1', mpPreferenceId: 'KAES-ord1-abc', paymentProvider: 'WOMPI' })
      .mockResolvedValueOnce({
        id: 'ord1',
        status: 'CONFIRMED',
        paidAt: new Date(),
        total: '64900',
        needsReview: false,
        payment: { status: 'COMPLETED', provider: 'WOMPI' },
      })
    mocks.getTransaction.mockResolvedValueOnce({
      id: 'tx-9',
      status: 'APPROVED',
      amount_in_cents: 6490000,
      reference: 'KAES-ord1-abc',
      currency: 'COP',
    })

    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ provider: 'wompi', transactionId: 'tx-9' })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('CONFIRMED')
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ providerPaymentId: 'tx-9', source: 'verify' }),
    )
  })

  it('ignora transacciones cuya referencia es de otra orden', async () => {
    mocks.prisma.order.findUnique
      .mockResolvedValueOnce({ id: 'ord1', userId: 'u1', mpPreferenceId: null, paymentProvider: 'WOMPI' })
      .mockResolvedValueOnce({ id: 'ord1', status: 'PENDING' })
    mocks.getTransaction.mockResolvedValueOnce({
      id: 'tx-x',
      status: 'APPROVED',
      amount_in_cents: 100,
      reference: 'KAES-otra-abc',
    })

    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ provider: 'wompi', transactionId: 'tx-x' })
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('MercadoPago con payment_id=null (checkout abandonado) busca por referencia en vez de consultar el id', async () => {
    mocks.prisma.order.findUnique
      .mockResolvedValueOnce({ id: 'ord1', userId: 'u1', mpPreferenceId: 'pref-1', paymentProvider: 'MERCADOPAGO' })
      .mockResolvedValueOnce({ id: 'ord1', status: 'PENDING' })
    mocks.paymentSearch.mockResolvedValueOnce({ results: [] })

    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ provider: 'mercadopago', paymentId: 'null' })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('PENDING')
    expect(mocks.paymentGet).not.toHaveBeenCalled()
    expect(mocks.paymentSearch).toHaveBeenCalledWith({ options: { external_reference: 'ord1' } })
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('pago rechazado por MercadoPago: devuelve la razón en español', async () => {
    mocks.prisma.order.findUnique
      .mockResolvedValueOnce({ id: 'ord1', userId: 'u1', mpPreferenceId: 'pref-1', paymentProvider: 'MERCADOPAGO' })
      .mockResolvedValueOnce({ id: 'ord1', status: 'PENDING', payment: { status: 'FAILED', provider: 'MERCADOPAGO' } })
    mocks.paymentGet.mockResolvedValueOnce({
      id: 555,
      status: 'rejected',
      status_detail: 'cc_rejected_insufficient_amount',
      transaction_amount: 5000,
      external_reference: 'ord1',
    })
    mocks.prisma.paymentEvent.findFirst.mockResolvedValueOnce({
      provider: 'MERCADOPAGO',
      payload: { status_detail: 'cc_rejected_insufficient_amount' },
    })

    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ provider: 'mercadopago', paymentId: '555' })

    expect(res.status).toBe(200)
    expect(res.body.declineReason).toBe('Tu tarjeta no tiene fondos suficientes.')
    expect(mocks.prisma.paymentEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orderId: 'ord1', status: 'DECLINED' } }),
    )
  })

  it('sin pago fallido no busca razón de rechazo', async () => {
    mocks.prisma.order.findUnique
      .mockResolvedValueOnce({ id: 'ord1', userId: 'u1', mpPreferenceId: 'pref-1', paymentProvider: 'MERCADOPAGO' })
      .mockResolvedValueOnce({ id: 'ord1', status: 'PENDING', payment: { status: 'PENDING', provider: 'MERCADOPAGO' } })
    mocks.paymentSearch.mockResolvedValueOnce({ results: [] })

    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ provider: 'mercadopago' })

    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('declineReason')
    expect(mocks.prisma.paymentEvent.findFirst).not.toHaveBeenCalled()
  })

  it('404 para órdenes ajenas', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'ord1', userId: 'u1' })
    const res = await request(app)
      .post('/api/v1/payments/verify/ord1')
      .set('Authorization', `Bearer ${otherToken()}`)
      .send({})
    expect(res.status).toBe(404)
  })
})

describe('GET /api/v1/payments/status/:orderId', () => {
  it('SUPER_ADMIN también puede consultar cualquier orden', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce({
      id: 'ord1',
      userId: 'u1',
      status: 'PENDING',
      total: '1',
      needsReview: false,
    })
    const res = await request(app)
      .get('/api/v1/payments/status/ord1')
      .set('Authorization', `Bearer ${tokenFor({ id: 'sa', role: 'SUPER_ADMIN' })}`)
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('userId')
  })
})

// ─────────────────────────────────────────────────────────────
// Addi
// ─────────────────────────────────────────────────────────────
const setAddiEnv = () => {
  process.env.ADDI_CLIENT_ID = 'cid'
  process.env.ADDI_CLIENT_SECRET = 'csecret'
  process.env.ADDI_ALLY_SLUG = 'kaes'
  process.env.ADDI_CALLBACK_USER = 'addi'
  process.env.ADDI_CALLBACK_PASSWORD = 'clave-larga-de-prueba-addi-2026'
}
const clearAddiEnv = () => {
  for (const k of [
    'ADDI_CLIENT_ID',
    'ADDI_CLIENT_SECRET',
    'ADDI_ALLY_SLUG',
    'ADDI_CALLBACK_USER',
    'ADDI_CALLBACK_PASSWORD',
  ])
    delete process.env[k]
}
const basicAuth = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`

describe('POST /api/v1/payments/addi/checkout', () => {
  beforeEach(() => {
    setAddiEnv()
    mocks.addiGetAmountLimits.mockResolvedValue({ min: 50000, max: 3000000 })
    mocks.addiCreateApplication.mockResolvedValue('https://addi.test/flujo')
  })

  it('crea la solicitud con callback en /api/v1 y marca la orden como ADDI', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await request(app)
      .post('/api/v1/payments/addi/checkout')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })

    expect(res.status).toBe(200)
    expect(res.body.checkoutUrl).toBe('https://addi.test/flujo')
    const args = mocks.addiCreateApplication.mock.calls[0][0]
    expect(args.callbackUrl).toBe('https://api.kaes.test/api/v1/payments/addi/callback')
    expect(args.redirectionUrl).toBe('http://localhost:4321/checkout/resultado?orderId=ord1&provider=addi')
    expect(mocks.prisma.order.update).toHaveBeenCalledWith({ where: { id: 'ord1' }, data: { paymentProvider: 'ADDI' } })
  })

  it('409 si el total está fuera del rango que financia Addi', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder({ total: '20000' }))
    const res = await request(app)
      .post('/api/v1/payments/addi/checkout')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })
    expect(res.status).toBe(409)
    expect(res.body.code || res.body.error).toBeTruthy()
    expect(mocks.addiCreateApplication).not.toHaveBeenCalled()
  })

  it('503 si Addi no está configurado', async () => {
    clearAddiEnv()
    const res = await request(app)
      .post('/api/v1/payments/addi/checkout')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })
    expect(res.status).toBe(503)
  })
})

describe('POST /api/v1/payments/addi/callback', () => {
  beforeEach(setAddiEnv)

  const payload = {
    orderId: 'ord1',
    applicationId: 'app-9',
    approvedAmount: 64900,
    currency: 'COP',
    status: 'APPROVED',
  }

  it('procesa el resultado (sin Origin: exento de CSRF) y responde con el mismo cuerpo', async () => {
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send(payload)

    expect(res.status).toBe(200)
    expect(res.body).toEqual(payload)
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'ADDI',
        orderId: 'ord1',
        providerPaymentId: 'app-9',
        status: 'APPROVED',
        amount: 64900,
        source: 'webhook',
      }),
    )
  })

  it('401 con credenciales inválidas', async () => {
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'mala'))
      .send(payload)
    expect(res.status).toBe(401)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('400 si falta orderId o applicationId', async () => {
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send({ status: 'APPROVED' })
    expect(res.status).toBe(400)
  })

  it('500 si el procesamiento falla (Addi reintenta; es idempotente)', async () => {
    mocks.processPaymentUpdate.mockRejectedValueOnce(new Error('db'))
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send(payload)
    expect(res.status).toBe(500)
  })

  it('una aprobación sin monto no confirma el pedido', async () => {
    const { approvedAmount, ...sinMonto } = payload
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send(sinMonto)
    expect(res.status).toBe(400)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('un rechazo sin monto sí se registra (no confirma nada)', async () => {
    const { approvedAmount, ...rechazo } = { ...payload, status: 'REJECTED' }
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send(rechazo)
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'DECLINED' }))
  })

  it('con Addi apagado ignora el aviso aunque las credenciales coincidan', async () => {
    delete process.env.ADDI_CLIENT_ID
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'clave-larga-de-prueba-addi-2026'))
      .send(payload)
    expect(res.status).toBe(200)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })

  it('401 si la contraseña del callback es corta (menos de 24 caracteres)', async () => {
    process.env.ADDI_CALLBACK_PASSWORD = 'corta'
    const res = await request(app)
      .post('/api/v1/payments/addi/callback')
      .set('Authorization', basicAuth('addi', 'corta'))
      .send(payload)
    expect(res.status).toBe(401)
    expect(mocks.processPaymentUpdate).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────
// Transferencia manual
// ─────────────────────────────────────────────────────────────
const setTransferEnv = () => {
  process.env.BANK_TRANSFER_ENABLED = 'true'
  process.env.BANK_TRANSFER_HOLDER_NAME = 'KAES SAS'
  process.env.BANK_TRANSFER_NEQUI = '3001112233'
  process.env.BANK_TRANSFER_BREB_KEY = '@kaes'
}
const clearTransferEnv = () => {
  for (const k of [
    'BANK_TRANSFER_ENABLED',
    'BANK_TRANSFER_HOLDER_NAME',
    'BANK_TRANSFER_NEQUI',
    'BANK_TRANSFER_BREB_KEY',
  ])
    delete process.env[k]
}

describe('Transferencia manual', () => {
  beforeEach(setTransferEnv)

  it('POST /transfer/start devuelve cuentas, total y referencia', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await request(app)
      .post('/api/v1/payments/transfer/start')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      orderId: 'ord1',
      total: 64900,
      reference: 'KAES-ORD1',
      holder: { name: 'KAES SAS' },
    })
    expect(res.body.accounts.map((a) => a.type)).toEqual(['NEQUI', 'BREB'])
    expect(mocks.prisma.order.update).toHaveBeenCalledWith({
      where: { id: 'ord1' },
      data: { paymentProvider: 'BANK_TRANSFER' },
    })
  })

  it('503 si la transferencia está apagada', async () => {
    clearTransferEnv()
    const res = await request(app)
      .post('/api/v1/payments/transfer/start')
      .set('Authorization', `Bearer ${customerToken()}`)
      .send({ orderId: 'ord1' })
    expect(res.status).toBe(503)
  })

  it('POST /transfer/:id/proof sube el comprobante de una orden pagable', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    mocks.uploadProof.mockResolvedValueOnce({ orderId: 'ord1', paymentStatus: 'PENDING' })
    const res = await request(app)
      .post('/api/v1/payments/transfer/ord1/proof')
      .set('Authorization', `Bearer ${customerToken()}`)
    expect(res.status).toBe(201)
    expect(mocks.uploadProof).toHaveBeenCalledTimes(1)
  })

  it('no deja subir comprobante a una orden ajena', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(baseOrder())
    const res = await request(app)
      .post('/api/v1/payments/transfer/ord1/proof')
      .set('Authorization', `Bearer ${otherToken()}`)
    expect(res.status).toBe(404)
    expect(mocks.uploadProof).not.toHaveBeenCalled()
  })

  it('GET /transfer/:id muestra el estado al dueño', async () => {
    mocks.prisma.order.findUnique.mockResolvedValueOnce(
      baseOrder({
        paymentProvider: 'BANK_TRANSFER',
        paymentProofAt: new Date('2026-11-03T10:00:00Z'),
        payment: { provider: 'BANK_TRANSFER', status: 'PENDING' },
        needsReview: false,
      }),
    )
    const res = await request(app)
      .get('/api/v1/payments/transfer/ord1')
      .set('Authorization', `Bearer ${customerToken()}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ orderStatus: 'PENDING', paymentStatus: 'PENDING', reference: 'KAES-ORD1' })
  })
})

describe('GET /api/v1/payments/methods', () => {
  it('informa qué medios están activos', async () => {
    setAddiEnv()
    setTransferEnv()
    const res = await request(app).get('/api/v1/payments/methods')
    expect(res.body).toMatchObject({ wompi: true, addi: true, transfer: true })
    clearAddiEnv()
    clearTransferEnv()
    const off = await request(app).get('/api/v1/payments/methods')
    expect(off.body).toMatchObject({ addi: false, transfer: false })
  })

  it('informa si se emite factura electrónica (el checkout oculta la sección si no)', async () => {
    const prev = process.env.EINVOICE_ENABLED
    process.env.EINVOICE_ENABLED = 'false'
    expect((await request(app).get('/api/v1/payments/methods')).body.einvoice).toBe(false)
    process.env.EINVOICE_ENABLED = 'true'
    expect((await request(app).get('/api/v1/payments/methods')).body.einvoice).toBe(true)
    if (prev === undefined) delete process.env.EINVOICE_ENABLED
    else process.env.EINVOICE_ENABLED = prev
  })
})
