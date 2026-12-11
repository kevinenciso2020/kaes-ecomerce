import React, { useState, useEffect } from 'react'
import { api } from '../../lib/api.js'

const RANGE_OPTIONS = [
  { value: '7d', label: 'Últimos 7 días' },
  { value: '30d', label: 'Últimos 30 días' },
  { value: '90d', label: 'Últimos 90 días' },
  { value: '12m', label: 'Último año' },
]

const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`

// Ganancia neta del período: ventas − comisiones − envíos − costo de las prendas.
export default function ProfitPanel() {
  const [range, setRange] = useState('30d')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api.admin.dashboard
      .profit({ range })
      .then((res) => {
        if (!cancelled) {
          setData(res)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message)
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [range])

  return (
    <section className="profit-panel">
      <div className="profit-header">
        <div>
          <h2 className="section-label">Ganancia neta</h2>
          <p className="profit-sub">
            Pedidos pagados en el período, después de comisión, envío y costo de las prendas.
          </p>
        </div>
        <select value={range} onChange={(e) => setRange(e.target.value)} className="range-select">
          {RANGE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="error-banner">{error}</div>
      ) : (
        <div className="profit-grid">
          <Card
            label="Ventas"
            value={loading ? '—' : money(data.sales)}
            sub={loading ? '' : `${data.orders} pedidos`}
          />
          <Card label="Comisiones de la pasarela" value={loading ? '—' : `−${money(data.fees)}`} />
          <Card label="Envíos" value={loading ? '—' : `−${money(data.shipping)}`} />
          <Card label="Costo de las prendas" value={loading ? '—' : `−${money(data.cost)}`} />
          <Card
            label="Ganancia neta"
            value={loading ? '—' : money(data.netProfit)}
            sub={loading ? '' : `${data.margin} % de las ventas`}
            accent
            negative={!loading && data.netProfit < 0}
          />
        </div>
      )}

      {!loading && !error && (
        <div className="profit-notes">
          {data.taxWithheld > 0 && (
            <p>
              La pasarela además retuvo {money(data.taxWithheld)} en impuestos (fuente / ICA): no se resta, es un
              anticipo que descuentas en tu declaración.
            </p>
          )}
          {data.ordersWithoutCost > 0 && (
            <p className="warn">
              {data.ordersWithoutCost === 1 ? '1 pedido tiene' : `${data.ordersWithoutCost} pedidos tienen`} prendas sin
              costo registrado: la ganancia real es menor. Agrega el costo en cada producto.
            </p>
          )}
          {data.ordersWithoutFee > 0 && (
            <p className="warn">
              {data.ordersWithoutFee === 1 ? '1 pedido no tiene' : `${data.ordersWithoutFee} pedidos no tienen`} la
              comisión registrada (pagos anteriores a este cálculo).
            </p>
          )}
        </div>
      )}

      <style>{`
        .profit-panel { margin-bottom: 2rem; }
        .profit-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 0.75rem; }
        .profit-header .section-label { margin: 0; }
        .profit-sub { font-size: 0.8rem; color: var(--color-gray-500, #666); margin: 0.25rem 0 0; }
        .profit-panel .range-select { padding: 0.35rem 0.6rem; border: 1px solid var(--color-gray-200); border-radius: 6px; font-size: 0.8rem; }
        .profit-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.75rem; }
        .profit-card { background: var(--color-white); border: 1px solid var(--color-gray-200); border-radius: 8px; padding: 1rem; }
        .profit-card.accent { border-color: #22c55e; background: #f0fdf4; }
        .profit-card.negative { border-color: #ef4444; background: #fef2f2; }
        .profit-card .label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-gray-500, #666); margin: 0 0 0.35rem; }
        .profit-card .value { font-size: 1.25rem; font-weight: 600; margin: 0; }
        .profit-card .sub { font-size: 0.75rem; color: var(--color-gray-500, #666); margin: 0.25rem 0 0; }
        .profit-notes p { font-size: 0.8rem; color: var(--color-gray-600, #555); margin: 0.6rem 0 0; line-height: 1.45; }
        .profit-notes .warn { color: #b45309; }
      `}</style>
    </section>
  )
}

function Card({ label, value, sub, accent, negative }) {
  return (
    <div className={`profit-card ${accent ? 'accent' : ''} ${negative ? 'negative' : ''}`}>
      <p className="label">{label}</p>
      <p className="value">{value}</p>
      {sub && <p className="sub">{sub}</p>}
    </div>
  )
}
