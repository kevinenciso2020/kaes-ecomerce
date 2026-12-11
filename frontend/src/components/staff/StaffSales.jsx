import React, { useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { money, staffCall } from '../../lib/staff.js'

const dayFmt = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', timeZone: 'America/Bogota' })

/** Ventas del día y de la semana (solo ingresos y pedidos, sin ganancias). */
export default function StaffSales({ onPermissionLost }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    staffCall(() => api.staff.sales(), onPermissionLost)
      .then(setData)
      .catch((err) => setError(err.message))
  }, [onPermissionLost])

  if (error)
    return (
      <section className="team-card">
        <p className="team-err">{error}</p>
      </section>
    )
  if (!data) return <section className="team-card">Cargando…</section>

  const max = Math.max(1, ...data.series.map((d) => d.revenue))
  const cards = [
    ['Ventas de hoy', money(data.todayRevenue)],
    ['Pedidos de hoy', data.todayOrders],
    ['Ventas 7 días', money(data.weekRevenue)],
    ['Pedidos 7 días', data.weekOrders],
  ]

  return (
    <>
      <section className="team-card">
        <h2>Resumen</h2>
        <div style={{ display: 'grid', gap: '.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {cards.map(([l, v]) => (
            <div key={l} style={{ background: '#fafafa', borderRadius: 8, padding: '.75rem' }}>
              <b style={{ display: 'block', fontSize: '1.4rem' }}>{v}</b>
              <span style={{ fontSize: '.8rem', color: '#666' }}>{l}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="team-card">
        <h2>Últimos 7 días</h2>
        <div role="table" aria-label="Ventas por día" style={{ display: 'grid', gap: '.4rem' }}>
          {data.series.map((d) => (
            <div
              key={d.date}
              role="row"
              style={{
                display: 'grid',
                gridTemplateColumns: '70px 1fr auto',
                gap: '.6rem',
                alignItems: 'center',
                fontSize: '.85rem',
              }}
            >
              <span role="cell" style={{ textTransform: 'capitalize' }}>
                {dayFmt.format(new Date(d.date))}
              </span>
              <span role="cell" aria-hidden="true" style={{ background: '#f3f4f6', borderRadius: 4, height: 14 }}>
                <span
                  style={{
                    display: 'block',
                    height: '100%',
                    width: `${(d.revenue / max) * 100}%`,
                    background: '#111',
                    borderRadius: 4,
                  }}
                />
              </span>
              <span role="cell">
                {money(d.revenue)} · {d.orders} ped.
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
