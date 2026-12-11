import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import React from 'react'

vi.mock('../../src/lib/api.js', () => ({
  api: { admin: { dashboard: { profit: vi.fn() } } },
}))

import { api } from '../../src/lib/api.js'
import ProfitPanel from '../../src/components/admin/ProfitPanel.jsx'

describe('ProfitPanel', () => {
  it('muestra ventas, descuentos y ganancia del período, con los avisos', async () => {
    api.admin.dashboard.profit.mockResolvedValue({
      range: '30d',
      orders: 3,
      sales: 300000,
      fees: 14000,
      taxWithheld: 5700,
      shipping: 20000,
      cost: 120000,
      netProfit: 146000,
      margin: 48.7,
      ordersWithoutCost: 1,
      ordersWithoutFee: 0,
    })
    const { container } = render(<ProfitPanel />)
    await waitFor(() => expect(screen.getByText('$146.000')).toBeTruthy())
    expect(api.admin.dashboard.profit).toHaveBeenCalledWith({ range: '30d' })
    expect(screen.getByText('$300.000')).toBeTruthy()
    expect(screen.getByText('−$14.000')).toBeTruthy()
    expect(screen.getByText('48.7 % de las ventas')).toBeTruthy()
    expect(container.textContent).toContain('retuvo $5.700')
    expect(container.textContent).toContain('1 pedido tiene prendas sin costo')
  })
})
