import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'
import React from 'react'

vi.mock('../../src/lib/api.js', () => ({
  api: {
    admin: {
      einvoice: vi.fn().mockResolvedValue({ enabled: false, documents: [] }),
      shipping: vi.fn().mockResolvedValue({ carriers: [], integrations: { envia: { configured: false } } }),
    },
  },
}))
vi.mock('../../src/components/admin/EinvoicePanel.jsx', () => ({ default: () => null }))

import OrderDetailModal from '../../src/components/admin/OrderDetailModal.jsx'

const baseOrder = {
  id: 'cmorden000000001',
  status: 'CONFIRMED',
  subtotal: 100000,
  discount: 0,
  shipping: 10000,
  total: 110000,
  createdAt: '2026-12-08T00:00:00Z',
  items: [],
  statusLogs: [],
  payment: { status: 'COMPLETED', provider: 'MERCADOPAGO' },
  user: { name: 'Ana', email: 'ana@test.co' },
}

describe('OrderDetailModal: sección Ganancia', () => {
  it('muestra el desglose, las retenciones y el aviso de prendas sin costo', () => {
    const order = {
      ...baseOrder,
      profit: {
        total: 110000,
        fee: 4570,
        taxWithheld: 2105,
        netReceived: 103325,
        shipping: 10000,
        cost: 50000,
        itemsWithoutCost: 1,
        feeKnown: true,
        netProfit: 45430,
        margin: 41.3,
      },
    }
    const { container } = render(<OrderDetailModal order={order} onClose={() => {}} />)
    const text = container.textContent
    expect(text).toContain('Ganancia neta')
    expect(text).toContain('−$4.570')
    expect(text).toContain('$45.430')
    expect(text).toContain('retuvo $2.105')
    expect(text).toContain('Te llegó a la cuenta: $103.325')
    expect(text).toContain('Una prenda no tiene costo registrado')
  })

  it('sin profit (respuesta vieja) no muestra la sección', () => {
    const { container } = render(<OrderDetailModal order={baseOrder} onClose={() => {}} />)
    expect(container.textContent).not.toContain('Ganancia neta')
  })
})
