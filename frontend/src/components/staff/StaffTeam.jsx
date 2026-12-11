import React, { useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { activityDetail, formatDateTime, staffCall } from '../../lib/staff.js'

/** Para el supervisor: los colaboradores y su actividad (solo lectura). */
export default function StaffTeam({ onPermissionLost }) {
  const [team, setTeam] = useState(null)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    staffCall(() => api.staff.team(), onPermissionLost)
      .then(setTeam)
      .catch((err) => setError(err.message))
  }, [onPermissionLost])

  if (selected) return <TeamMember id={selected} onBack={() => setSelected(null)} onPermissionLost={onPermissionLost} />

  return (
    <section className="team-card">
      <h2>Colaboradores</h2>
      {error && (
        <p className="team-err" role="alert">
          {error}
        </p>
      )}
      {!team ? (
        <p>Cargando…</p>
      ) : team.length === 0 ? (
        <p className="team-empty">Todavía no hay colaboradores.</p>
      ) : (
        <table className="team-table">
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Estado</th>
              <th className="hide-sm">Último ingreso</th>
              <th>Acciones (30 días)</th>
            </tr>
          </thead>
          <tbody>
            {team.map((u) => (
              <tr
                key={u.id}
                className="clickable"
                tabIndex={0}
                onClick={() => setSelected(u.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setSelected(u.id)
                }}
              >
                <td>
                  <strong>{u.name}</strong>
                </td>
                <td>
                  {!u.isActive ? (
                    <span className="chip CANCELLED">Desactivado</span>
                  ) : u.invitationPending ? (
                    <span className="chip PROCESSING">Invitación pendiente</span>
                  ) : (
                    <span className="chip DELIVERED">Activo</span>
                  )}
                </td>
                <td className="hide-sm">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Nunca'}</td>
                <td>{u.actions30d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function TeamMember({ id, onBack, onPermissionLost }) {
  const [m, setM] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    staffCall(() => api.staff.teamMember(id), onPermissionLost)
      .then(setM)
      .catch((err) => setError(err.message))
  }, [id, onPermissionLost])

  if (error)
    return (
      <section className="team-card">
        <button className="btn btn-outline" onClick={onBack}>
          ← Colaboradores
        </button>
        <p className="team-err">{error}</p>
      </section>
    )
  if (!m) return <section className="team-card">Cargando…</section>
  const x = m.metrics
  const cards = [
    ['Pedidos gestionados', x.ordersHandled],
    ['Cambios de estado', x.orderStatusChanges],
    ['Actualizaciones de stock', x.stockUpdates],
    ['Mensajes leídos', x.messagesRead],
    ['Ingresos', x.logins],
  ]
  return (
    <section className="team-card">
      <button className="btn btn-outline" onClick={onBack}>
        ← Colaboradores
      </button>
      <h2 style={{ marginTop: '1rem' }}>{m.name}</h2>
      <p style={{ color: '#666', marginTop: '-.5rem' }}>
        Último ingreso: {m.lastLoginAt ? formatDateTime(m.lastLoginAt) : 'nunca'} · últimos {x.windowDays} días
      </p>
      <div
        style={{
          display: 'grid',
          gap: '.75rem',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          marginBottom: '1rem',
        }}
      >
        {cards.map(([l, v]) => (
          <div key={l} style={{ background: '#fafafa', borderRadius: 8, padding: '.75rem' }}>
            <b style={{ display: 'block', fontSize: '1.4rem' }}>{v}</b>
            <span style={{ fontSize: '.8rem', color: '#666' }}>{l}</span>
          </div>
        ))}
      </div>
      <h3 style={{ fontSize: '.95rem' }}>Actividad reciente</h3>
      {x.recentActivity.length === 0 ? (
        <p style={{ color: '#666' }}>Sin actividad.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {x.recentActivity.map((a) => (
            <li
              key={a.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: '1rem',
                padding: '.45rem 0',
                borderTop: '1px solid #f2f2f2',
                fontSize: '.88rem',
              }}
            >
              <span>
                {a.label}
                {activityDetail(a)}
              </span>
              <time style={{ color: '#888', whiteSpace: 'nowrap', fontSize: '.8rem' }}>
                {formatDateTime(a.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
