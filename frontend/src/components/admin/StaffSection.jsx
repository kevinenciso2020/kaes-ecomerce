import React, { useCallback, useEffect, useState } from 'react'
import { api, bootstrapAuth } from '../../lib/api.js'
import {
  STAFF_ROLE_INFO,
  PERMISSION_INFO,
  ROLE_PERMISSIONS,
  DURATION_OPTIONS,
  toDuration,
  formatDateTime,
  SWITCH_CSS,
} from '../../lib/staff.js'

const dotClass = (p) => (p.status === 'active' ? 'on' : p.status)

/**
 * /admin/supervisores y /admin/colaboradores (sólo SUPER_ADMIN): lista del equipo
 * con el estado de sus permisos y el formulario para invitar a alguien nuevo.
 */
export default function StaffSection({ role }) {
  const info = STAFF_ROLE_INFO[role]
  const [state, setState] = useState('loading') // loading | denied | ready
  const [members, setMembers] = useState([])
  const [error, setError] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [notice, setNotice] = useState(null)

  const load = useCallback(async () => {
    setMembers(await api.admin.staffList(role))
  }, [role])

  useEffect(() => {
    let mounted = true
    ;(async () => {
      const user = await bootstrapAuth()
      if (!mounted) return
      if (!user || user.role !== 'SUPER_ADMIN') {
        setState('denied')
        return
      }
      try {
        await load()
      } catch (err) {
        setError(err.message)
      }
      if (mounted) setState('ready')
    })()
    return () => {
      mounted = false
    }
  }, [load])

  if (state === 'loading')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        Cargando…
      </div>
    )
  if (state === 'denied')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        <p>Solo el super administrador puede gestionar el equipo.</p>
      </div>
    )

  const onCreated = async (member) => {
    setShowForm(false)
    setNotice(
      member.emailSent
        ? {
            ok: true,
            text: `Listo: ${member.name} recibirá un correo en ${member.email} para crear su contraseña (el enlace vence en 48 horas).`,
          }
        : {
            ok: false,
            text: `Se creó la cuenta de ${member.name}, pero el correo de invitación no salió. Ábrelo y pulsa «Reenviar invitación».`,
          },
    )
    try {
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="container staff-page" style={{ padding: 'calc(60px + 2rem) 16px 4rem', maxWidth: 960 }}>
      <style>
        {SWITCH_CSS +
          `
        .staff-page h1 { font-family: var(--font-serif); margin: .25rem 0; }
        .staff-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; flex-wrap: wrap; margin-bottom: 1rem; }
        .staff-list { display: grid; gap: .75rem; }
        .staff-card { display: grid; grid-template-columns: 1fr auto; gap: .5rem 1rem; align-items: center; padding: 1rem 1.25rem; border: 1px solid var(--color-gray-200); border-radius: 10px; background: #fff; color: inherit; text-decoration: none; transition: border-color 150ms ease, box-shadow 150ms ease; }
        .staff-card:hover { border-color: #111; box-shadow: 0 2px 10px rgba(0,0,0,.06); }
        .staff-name { font-weight: 600; font-size: 1.05rem; }
        .staff-email { color: #666; font-size: .85rem; word-break: break-all; }
        .staff-badges { display: flex; gap: .4rem; flex-wrap: wrap; justify-content: flex-end; }
        .badge { font-size: .72rem; padding: .15rem .55rem; border-radius: 999px; background: #f3f4f6; color: #374151; white-space: nowrap; }
        .badge.ok { background: #dcfce7; color: #166534; }
        .badge.warn { background: #fef3c7; color: #92400e; }
        .badge.off { background: #fee2e2; color: #991b1b; }
        .staff-perms { grid-column: 1 / -1; display: flex; gap: .75rem; flex-wrap: wrap; font-size: .8rem; color: #555; }
        .staff-perms span { display: inline-flex; align-items: center; gap: .35rem; }
        .staff-meta { grid-column: 1 / -1; font-size: .78rem; color: #888; }
        .staff-empty { padding: 2rem; text-align: center; border: 1px dashed #ddd; border-radius: 10px; color: #666; }
        .notice { background: #ecfdf5; color: #065f46; padding: .75rem 1rem; border-radius: 8px; margin-bottom: 1rem; }
        .notice.warn { background: #fef3c7; color: #92400e; }
        .err { background: #fee2e2; color: #991b1b; padding: .75rem 1rem; border-radius: 8px; margin-bottom: 1rem; }
      `}
      </style>
      <a href="/admin">← Panel</a>
      <div className="staff-head">
        <div>
          <h1>{info.plural}</h1>
          <p style={{ margin: 0, color: '#666' }}>
            {role === 'SUPERVISOR'
              ? 'Los supervisores entran a su propio panel (/equipo) con su correo. Tú decides qué puede hacer cada uno y por cuánto tiempo.'
              : 'Los colaboradores entran a su propio panel (/equipo) con permisos más limitados que un supervisor.'}
          </p>
        </div>
        {!showForm && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setShowForm(true)
              setNotice(null)
            }}
          >
            + Nuevo {info.label.toLowerCase()}
          </button>
        )}
      </div>

      {notice && (
        <div className={`notice${notice.ok ? '' : ' warn'}`} role="status">
          {notice.text}
        </div>
      )}
      {error && (
        <div className="err" role="alert">
          {error}
        </div>
      )}
      {showForm && <InviteForm role={role} onCancel={() => setShowForm(false)} onCreated={onCreated} />}

      {members.length === 0 ? (
        <div className="staff-empty">
          Todavía no tienes {info.plural.toLowerCase()}. Crea el primero con el botón de arriba.
        </div>
      ) : (
        <div className="staff-list">
          {members.map((m) => (
            <a key={m.id} className="staff-card" href={`/admin/equipo/${m.id}`}>
              <div>
                <div className="staff-name">{m.name}</div>
                <div className="staff-email">{m.email}</div>
              </div>
              <div className="staff-badges">
                {!m.isActive ? (
                  <span className="badge off">Desactivado</span>
                ) : m.invitationPending ? (
                  <span className="badge warn">Invitación pendiente</span>
                ) : (
                  <span className="badge ok">Activo</span>
                )}
                <span className="badge">
                  {m.activePermissions}/{m.permissions.length} permisos
                </span>
              </div>
              <div className="staff-perms" aria-label="Permisos">
                {m.permissions.map((p) => (
                  <span
                    key={p.key}
                    title={
                      p.status === 'active'
                        ? 'Activo'
                        : p.status === 'off'
                          ? 'Sin otorgar'
                          : p.status === 'expired'
                            ? 'Vencido'
                            : 'Revocado'
                    }
                  >
                    <i className={`perm-dot ${dotClass(p)}`} aria-hidden="true" />
                    {p.label}
                  </span>
                ))}
              </div>
              <div className="staff-meta">
                Último ingreso: {m.lastLoginAt ? formatDateTime(m.lastLoginAt) : 'nunca'}
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function InviteForm({ role, onCancel, onCreated }) {
  const info = STAFF_ROLE_INFO[role]
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  // { [permiso]: { on, option, date } }
  const [perms, setPerms] = useState(() =>
    Object.fromEntries(ROLE_PERMISSIONS[role].map((k) => [k, { on: false, option: 'unlimited', date: '' }])),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const setPerm = (k, patch) => setPerms((p) => ({ ...p, [k]: { ...p[k], ...patch } }))

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    const permissions = []
    for (const [permission, v] of Object.entries(perms)) {
      if (!v.on) continue
      const duration = toDuration(v.option, v.date)
      if (!duration) {
        setError(`Elige la fecha de vencimiento de «${PERMISSION_INFO[permission].label}»`)
        return
      }
      permissions.push({ permission, duration })
    }
    setBusy(true)
    try {
      const member = await api.admin.inviteStaff({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        role,
        permissions,
      })
      onCreated(member)
    } catch (err) {
      setError(err.message || 'No se pudo crear la cuenta')
    } finally {
      setBusy(false)
    }
  }

  const today = new Date().toISOString().slice(0, 10)

  return (
    <form
      onSubmit={submit}
      className="invite-form"
      style={{
        border: '1px solid var(--color-gray-200)',
        borderRadius: 10,
        padding: '1.25rem',
        background: '#fff',
        marginBottom: '1.25rem',
      }}
    >
      <style>{`
        .invite-form h2 { font-size: 1.1rem; margin: 0 0 1rem; }
        .invite-grid { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
        .invite-grid label { display: grid; gap: .25rem; font-size: .85rem; }
        .invite-perm { display: grid; grid-template-columns: auto 1fr; gap: .25rem .75rem; align-items: start; padding: .75rem 0; border-top: 1px solid #f0f0f0; }
        .invite-perm small { color: #666; grid-column: 2; }
        .invite-perm .dur { grid-column: 2; display: flex; gap: .5rem; flex-wrap: wrap; }
        .invite-actions { display: flex; gap: .5rem; margin-top: 1rem; flex-wrap: wrap; }
      `}</style>
      <h2>Nuevo {info.label.toLowerCase()}</h2>
      <div className="invite-grid">
        <label>
          Nombre completo *<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
        </label>
        <label>
          Correo (con el que entrará) *
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
        </label>
        <label>
          Teléfono
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} />
        </label>
      </div>
      <h3 style={{ fontSize: '.95rem', margin: '1.25rem 0 .25rem' }}>Permisos iniciales</h3>
      <p style={{ margin: '0 0 .5rem', fontSize: '.85rem', color: '#666' }}>
        Puedes cambiarlos cuando quieras desde su ficha.
      </p>
      {ROLE_PERMISSIONS[role].map((k) => {
        const v = perms[k]
        return (
          <div key={k} className="invite-perm">
            <button
              type="button"
              role="switch"
              aria-checked={v.on}
              aria-label={PERMISSION_INFO[k].label}
              className={`perm-switch${v.on ? ' on' : ''}`}
              onClick={() => setPerm(k, { on: !v.on })}
            />
            <strong>{PERMISSION_INFO[k].label}</strong>
            <small>{PERMISSION_INFO[k].description}</small>
            {v.on && (
              <div className="dur">
                <select
                  value={v.option}
                  onChange={(e) => setPerm(k, { option: e.target.value })}
                  aria-label={`Duración de ${PERMISSION_INFO[k].label}`}
                >
                  {DURATION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {v.option === 'date' && (
                  <input
                    type="date"
                    min={today}
                    value={v.date}
                    onChange={(e) => setPerm(k, { date: e.target.value })}
                    aria-label="Fecha de vencimiento"
                  />
                )}
              </div>
            )}
          </div>
        )
      })}
      {error && (
        <p role="alert" style={{ color: '#991b1b' }}>
          {error}
        </p>
      )}
      <div className="invite-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Creando…' : 'Crear y enviar invitación'}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
      </div>
    </form>
  )
}
