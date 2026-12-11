import { describe, it, expect, vi, afterEach } from 'vitest'

const { getCurrentRate, getTaxSetting } = await import('../../src/services/tax-settings.service.js')

// Base sin la fila de tax_settings (base nueva o fila borrada por error).
const dbWithout = () => ({ taxSetting: { findUnique: vi.fn().mockResolvedValue(null) } })
const dbWith = (rate) => ({ taxSetting: { findUnique: vi.fn().mockResolvedValue({ id: 1, rate }) } })

afterEach(() => {
  delete process.env.TAX_DEFAULT_RATE
})

describe('tasa de IVA cuando falta la configuración', () => {
  it('usa 0 % (vendedor no responsable de IVA), no 19 %', async () => {
    expect(await getCurrentRate(dbWithout())).toBe(0)
    expect((await getTaxSetting(dbWithout())).rate).toBe(0)
  })

  it('TAX_DEFAULT_RATE permite otro valor por defecto', async () => {
    process.env.TAX_DEFAULT_RATE = '19'
    expect(await getCurrentRate(dbWithout())).toBe(19)
  })

  it('un TAX_DEFAULT_RATE inválido se ignora y queda 0 %', async () => {
    process.env.TAX_DEFAULT_RATE = 'diecinueve'
    expect(await getCurrentRate(dbWithout())).toBe(0)
  })

  it('si la fila existe manda la fila', async () => {
    process.env.TAX_DEFAULT_RATE = '19'
    expect(await getCurrentRate(dbWith('5'))).toBe(5)
  })
})
