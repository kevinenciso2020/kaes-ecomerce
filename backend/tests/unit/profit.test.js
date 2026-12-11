import { describe, it, expect } from 'vitest'
import { mpFees } from '../../src/config/mercadopago.js'
import { computeOrderProfit } from '../../src/services/profit.service.js'

describe('mpFees (comisión de MercadoPago)', () => {
  it('suma comisión y retenciones del vendedor desde charges_details (pago real de prueba)', () => {
    const payment = {
      fee_details: [{ amount: 1069.6, fee_payer: 'collector', type: 'mercadopago_fee' }],
      charges_details: [
        {
          name: 'mercadopago_fee',
          type: 'fee',
          amounts: { original: 1069.6, refunded: 0 },
          accounts: { from: 'collector', to: 'mp' },
        },
        {
          name: 'tax_withholding-ica_bogota',
          type: 'tax',
          amounts: { original: 12.42, refunded: 0 },
          accounts: { from: 'collector', to: 'mp' },
        },
        {
          name: 'tax_withholding-fuente',
          type: 'tax',
          amounts: { original: 45, refunded: 0 },
          accounts: { from: 'collector', to: 'mp' },
        },
      ],
      transaction_details: { net_received_amount: 1872.98 },
    }
    const fees = mpFees(payment)
    expect(fees.providerFee).toBeCloseTo(1069.6)
    expect(fees.taxWithheld).toBeCloseTo(57.42)
    expect(fees.netReceived).toBe(1872.98)
  })

  it('ignora cargos que paga el comprador y usa fee_details si no hay charges_details', () => {
    expect(
      mpFees({
        charges_details: [{ type: 'fee', amounts: { original: 500 }, accounts: { from: 'payer', to: 'mp' } }],
      }).providerFee,
    ).toBe(0)
    expect(
      mpFees({
        fee_details: [
          { amount: 900, fee_payer: 'collector' },
          { amount: 50, fee_payer: 'payer' },
        ],
      }),
    ).toEqual({ providerFee: 900, taxWithheld: null, netReceived: null })
  })

  it('devuelve null si MP no informa nada', () => {
    expect(mpFees({})).toEqual({ providerFee: null, taxWithheld: null, netReceived: null })
  })
})

describe('computeOrderProfit', () => {
  const order = (over = {}) => ({
    total: '100000',
    shipping: '10000',
    paymentProvider: 'MERCADOPAGO',
    items: [{ quantity: 2, unitCost: '30000' }],
    payment: { provider: 'MERCADOPAGO', providerFee: '4500', taxWithheld: '1914', netReceived: '93586' },
    ...over,
  })

  it('ganancia = total − comisión − envío − costo; las retenciones van aparte', () => {
    expect(computeOrderProfit(order())).toMatchObject({
      total: 100000,
      fee: 4500,
      taxWithheld: 1914,
      shipping: 10000,
      cost: 60000,
      netProfit: 25500,
      margin: 25.5,
      feeKnown: true,
      itemsWithoutCost: 0,
    })
  })

  it('avisa los ítems sin costo y la comisión desconocida', () => {
    const p = computeOrderProfit(order({ items: [{ quantity: 1, unitCost: null }], payment: null }))
    expect(p).toMatchObject({ itemsWithoutCost: 1, feeKnown: false, fee: null, cost: 0, netProfit: 90000 })
  })

  it('transferencia bancaria: sin comisión', () => {
    const p = computeOrderProfit(order({ paymentProvider: 'BANK_TRANSFER', payment: { provider: 'BANK_TRANSFER' } }))
    expect(p).toMatchObject({ fee: 0, feeKnown: true, netProfit: 30000 })
  })
})
