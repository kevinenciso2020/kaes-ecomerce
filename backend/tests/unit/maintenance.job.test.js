import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: {
    refreshToken: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    emailVerificationToken: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  },
}))
vi.mock('../../src/config/sentry.js', () => ({ captureError: vi.fn(), captureMessage: vi.fn() }))
vi.mock('../../src/services/payment.service.js', () => ({ expireStaleOrders: vi.fn(), purgeAbandonedOrders: vi.fn() }))
vi.mock('../../src/services/tax-check.service.js', () => ({ checkTaxRate: vi.fn() }))
vi.mock('../../src/services/einvoice/einvoice.service.js', () => ({ processPending: vi.fn() }))
vi.mock('../../src/services/shipping.service.js', () => ({
  syncActiveShipments: vi.fn().mockResolvedValue({ checked: 0 }),
}))
vi.mock('../../src/services/address.service.js', () => ({ backfillDivipolaCodes: vi.fn() }))

const { runMaintenance } = await import('../../src/jobs/maintenance.js')
const { expireStaleOrders, purgeAbandonedOrders } = await import('../../src/services/payment.service.js')
const { checkTaxRate } = await import('../../src/services/tax-check.service.js')
const { processPending } = await import('../../src/services/einvoice/einvoice.service.js')
const { backfillDivipolaCodes } = await import('../../src/services/address.service.js')

describe('runMaintenance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    expireStaleOrders.mockResolvedValue(0)
    purgeAbandonedOrders.mockResolvedValue(0)
    checkTaxRate.mockResolvedValue({ status: 'unchanged' })
    processPending.mockResolvedValue({ processed: 0, delivered: 0 })
    backfillDivipolaCodes.mockResolvedValue({ checked: 0, resolved: 0 })
  })

  it('completa códigos DIVIPOLA aunque fallen los pasos anteriores, y su fallo no lanza', async () => {
    expireStaleOrders.mockRejectedValue(new Error('db caída'))
    processPending.mockRejectedValue(new Error('DIAN caída'))
    await runMaintenance()
    expect(backfillDivipolaCodes).toHaveBeenCalledTimes(1)
    backfillDivipolaCodes.mockRejectedValue(new Error('falla'))
    await expect(runMaintenance()).resolves.toBeUndefined()
  })

  it('procesa la facturación electrónica aunque fallen los pasos anteriores', async () => {
    expireStaleOrders.mockRejectedValue(new Error('db caída'))
    checkTaxRate.mockRejectedValue(new Error('inesperado'))
    await runMaintenance()
    expect(processPending).toHaveBeenCalledTimes(1)
  })

  it('no lanza aunque la facturación electrónica falle', async () => {
    processPending.mockRejectedValue(new Error('DIAN caída'))
    await expect(runMaintenance()).resolves.toBeUndefined()
  })

  it('revisa el IVA aunque expireStaleOrders lance', async () => {
    expireStaleOrders.mockRejectedValue(new Error('db caída'))
    await runMaintenance()
    expect(checkTaxRate).toHaveBeenCalledTimes(1)
  })

  it('no lanza aunque checkTaxRate lance', async () => {
    checkTaxRate.mockRejectedValue(new Error('inesperado'))
    await expect(runMaintenance()).resolves.toBeUndefined()
  })
})

describe('runMaintenance — pedidos abandonados', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    expireStaleOrders.mockResolvedValue(0)
    purgeAbandonedOrders.mockResolvedValue(0)
    checkTaxRate.mockResolvedValue({ status: 'unchanged' })
    processPending.mockResolvedValue({ processed: 0, delivered: 0 })
  })

  it('purga los pedidos abandonados en cada corrida', async () => {
    await runMaintenance()
    expect(purgeAbandonedOrders).toHaveBeenCalledTimes(1)
  })

  it('si la purga falla, el IVA y la facturación siguen corriendo', async () => {
    purgeAbandonedOrders.mockRejectedValue(new Error('FK'))
    await expect(runMaintenance()).resolves.toBeUndefined()
    expect(checkTaxRate).toHaveBeenCalledTimes(1)
    expect(processPending).toHaveBeenCalledTimes(1)
  })
})
