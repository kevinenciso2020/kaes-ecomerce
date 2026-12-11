import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { formatDateTime, staffCall } from '../../lib/staff.js'

export default function StaffMessages({ onPermissionLost }) {
  const [data, setData] = useState(null)
  const [filter, setFilter] = useState('false')
  const [page, setPage] = useState(1)
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(null)

  const load = useCallback(
    async (p = 1) => {
      setError(null)
      try {
        const params = { page: p, limit: 20 }
        if (filter) params.isRead = filter
        setData(await staffCall(() => api.staff.messages(params), onPermissionLost))
        setPage(p)
      } catch (err) {
        setError(err.message)
      }
    },
    [filter, onPermissionLost],
  )

  useEffect(() => {
    load(1)
  }, [load])

  const toggleOpen = async (m) => {
    setOpen(open === m.id ? null : m.id)
    if (!m.isRead) {
      try {
        await staffCall(() => api.staff.markMessageRead(m.id, true), onPermissionLost)
        setData((d) => ({
          ...d,
          unread: Math.max(0, d.unread - 1),
          messages: d.messages.map((x) => (x.id === m.id ? { ...x, isRead: true } : x)),
        }))
      } catch {
        /* se sigue mostrando aunque no se marque */
      }
    }
  }

  return (
    <section className="team-card">
      <h2>Mensajes {data?.unread > 0 && <span className="chip PROCESSING">{data.unread} sin leer</span>}</h2>
      <div className="team-filters">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtro">
          <option value="false">Sin leer</option>
          <option value="true">Leídos</option>
          <option value="">Todos</option>
        </select>
      </div>
      {error && (
        <p className="team-err" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p>Cargando…</p>
      ) : data.messages.length === 0 ? (
        <p className="team-empty">No hay mensajes.</p>
      ) : (
        <div style={{ display: 'grid', gap: '.5rem' }}>
          {data.messages.map((m) => (
            <div
              key={m.id}
              style={{ border: '1px solid #eee', borderRadius: 8, background: m.isRead ? '#fff' : '#fffbeb' }}
            >
              <button
                type="button"
                onClick={() => toggleOpen(m)}
                aria-expanded={open === m.id}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '.65rem .8rem',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                <strong>{m.subject || 'Sin asunto'}</strong>{' '}
                {!m.isRead && <span className="chip PROCESSING">Nuevo</span>}
                <br />
                <small style={{ color: '#666' }}>
                  {m.name} · {formatDateTime(m.createdAt)}
                </small>
              </button>
              {open === m.id && (
                <div style={{ padding: '0 .8rem .8rem' }}>
                  <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 .5rem' }}>{m.message}</p>
                  <a
                    className="btn btn-outline"
                    href={`mailto:${m.email}?subject=${encodeURIComponent('Re: ' + (m.subject || 'Tu mensaje a Kaes'))}`}
                  >
                    Responder a {m.email}
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {data && data.totalPages > 1 && (
        <div
          style={{ display: 'flex', gap: '.5rem', alignItems: 'center', justifyContent: 'center', marginTop: '1rem' }}
        >
          <button className="btn btn-outline" disabled={page <= 1} onClick={() => load(page - 1)}>
            ← Anterior
          </button>
          <span>
            Página {page} de {data.totalPages}
          </span>
          <button className="btn btn-outline" disabled={page >= data.totalPages} onClick={() => load(page + 1)}>
            Siguiente →
          </button>
        </div>
      )}
    </section>
  )
}
