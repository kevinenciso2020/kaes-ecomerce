import React, { useCallback, useEffect, useState } from 'react'
import { api, bootstrapAuth } from '../../lib/api.js'
import {
  STAFF_ROLE_INFO,
  DURATION_OPTIONS,
  toDuration,
  formatDateTime,
  formatDate,
  permissionStatusText,
  activityDetail,
  SWITCH_CSS,
} from '../../lib/staff.js'

const switchClass = (p) => (p.status === 'active' ? 'on' : p.status === 'off' ? '' : p.status)

/** Ficha de un supervisor o colaborador: datos, permisos (verde/rojo), métricas y actividad. */
export default function StaffDetail({ id }) {
  const [state, setState] = useState('loading') // loading | denied | ready | missing
  const [member, setMember] = useState(null)
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null)
  const [granting, setGranting] = useState(null) // permiso al que se le está eligiendo duración
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => setMember(await api.admin.staffMember(id)), [id])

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
        if (mounted) setState('ready')
      } catch {
        if (mounted) setState('missing')
      }
    })()
    return () => {
      mounted = false
    }
  }, [load])

  const run = async (key, fn, okText) => {
    setBusy(key)
    setMsg(null)
    try {
      const r = await fn()
      if (r && r.id) setMember(r)
      else await load()
      if (okText) setMsg({ type: 'ok', text: typeof okText === 'function' ? okText(r) : okText })
      return true
    } catch (err) {
      setMsg({ type: 'error', text: err.message || 'No se pudo completar la acción' })
      return false
    } finally {
      setBusy(null)
    }
  }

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
  if (state === 'missing')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        <p>No encontramos a esta persona.</p>
        <a href="/admin">← Panel</a>
      </div>
    )

  const role = STAFF_ROLE_INFO[member.role]
  const m = member.metrics

  const toggle = (p) => {
    if (p.active) {
      if (!confirm(`¿Revocar «${p.label}» a ${member.name}?\n\nDeja de tenerlo de inmediato.`)) return
      run(p.key, () => api.admin.setStaffPermission(member.id, p.key, false), `«${p.label}» revocado`)
    } else {
      setGranting(p.key)
    }
  }

  const grant = async (p, option, date) => {
    const duration = toDuration(option, date)
    if (!duration) {
      setMsg({ type: 'error', text: 'Elige la fecha de vencimiento' })
      return
    }
    const ok = await run(
      p.key,
      () => api.admin.setStaffPermission(member.id, p.key, true, duration),
      `«${p.label}» activado`,
    )
    if (ok) setGranting(null)
  }

  const toggleActive = () => {
    const next = !member.isActive
    if (
      !next &&
      !confirm(
        `¿Desactivar la cuenta de ${member.name}?\n\nSe cierra su sesión y no podrá entrar hasta que la reactives. Sus permisos se conservan.`,
      )
    )
      return
    run(
      'active',
      () => api.admin.updateStaff(member.id, { isActive: next }),
      next ? 'Cuenta reactivada' : 'Cuenta desactivada',
    )
  }

  const resend = () =>
    run(
      'resend',
      () => api.admin.resendStaffInvitation(member.id),
      (r) =>
        r?.emailSent
          ? `Invitación reenviada a ${member.email}`
          : 'No se pudo enviar el correo; intenta de nuevo más tarde',
    )

  const metricCards = [
    ['Ingresos', m.logins],
    ['Pedidos gestionados', m.ordersHandled],
    ['Cambios de estado', m.orderStatusChanges],
    ['Productos creados', m.productsCreated],
    ['Productos editados', m.productsUpdated],
    ['Actualizaciones de stock', m.stockUpdates],
    ['Cupones creados', m.couponsCreated],
    ['Mensajes leídos', m.messagesRead],
  ]

  return (
    <div className="container staff-detail" style={{ padding: 'calc(60px + 2rem) 16px 4rem', maxWidth: 960 }}>
      <style>
        {SWITCH_CSS +
          `
        .staff-detail h1 { font-family: var(--font-serif); margin: .25rem 0 .1rem; }
        .sd-head { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; align-items: flex-start; margin-bottom: 1.5rem; }
        .sd-sub { color: #666; margin: 0; font-size: .9rem; }
        .sd-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
        .sd-section { border: 1px solid var(--color-gray-200); border-radius: 10px; background: #fff; padding: 1.25rem; margin-bottom: 1.25rem; }
        .sd-section h2 { font-size: 1.05rem; margin: 0 0 .75rem; }
        .sd-perm { display: grid; grid-template-columns: auto 1fr; gap: .15rem .9rem; padding: .85rem 0; border-top: 1px solid #f2f2f2; }
        .sd-perm:first-of-type { border-top: none; }
        .sd-perm-title { font-weight: 600; }
        .sd-perm small { grid-column: 2; color: #666; }
        .sd-perm .status { grid-column: 2; font-size: .8rem; font-weight: 500; }
        .status.on { color: #166534; } .status.revoked, .status.expired { color: #b91c1c; } .status.off { color: #6b7280; }
        .sd-grant { grid-column: 2; display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin-top: .4rem; }
        .sd-renew { background: none; border: none; color: #111; text-decoration: underline; cursor: pointer; font-size: .8rem; padding: 0; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .75rem; }
        .metric { background: #fafafa; border-radius: 8px; padding: .75rem; }
        .metric b { display: block; font-size: 1.5rem; }
        .metric span { font-size: .78rem; color: #666; }
        .activity { list-style: none; margin: 0; padding: 0; }
        .activity li { display: flex; justify-content: space-between; gap: 1rem; padding: .5rem 0; border-top: 1px solid #f2f2f2; font-size: .88rem; }
        .activity time { color: #888; white-space: nowrap; font-size: .8rem; }
        .badge { font-size: .72rem; padding: .15rem .55rem; border-radius: 999px; background: #f3f4f6; }
        .badge.ok { background: #dcfce7; color: #166534; } .badge.warn { background: #fef3c7; color: #92400e; } .badge.off { background: #fee2e2; color: #991b1b; }
        .sd-data { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: .5rem 1rem; font-size: .9rem; }
        .sd-data dt { color: #777; font-size: .78rem; } .sd-data dd { margin: 0; word-break: break-all; }
      `}
      </style>
      <a href={role.path}>← {role.plural}</a>
      <div className="sd-head">
        <div>
          <h1>{member.name}</h1>
          <p className="sd-sub">
            {role.label} ·{' '}
            {!member.isActive ? (
              <span className="badge off">Desactivado</span>
            ) : member.invitationPending ? (
              <span className="badge warn">Invitación pendiente</span>
            ) : (
              <span className="badge ok">Activo</span>
            )}
          </p>
        </div>
        <div className="sd-actions">
          {member.invitationPending && member.isActive && (
            <button className="btn btn-outline" onClick={resend} disabled={busy === 'resend'}>
              Reenviar invitación
            </button>
          )}
          <button className="btn btn-outline" onClick={() => setEditing((v) => !v)}>
            Editar datos
          </button>
          <button
            className={`btn ${member.isActive ? 'btn-outline' : 'btn-primary'}`}
            onClick={toggleActive}
            disabled={busy === 'active'}
          >
            {member.isActive ? 'Desactivar cuenta' : 'Reactivar cuenta'}
          </button>
        </div>
      </div>

      {msg && (
        <p role="status" aria-live="polite" style={{ color: msg.type === 'error' ? '#991b1b' : '#166534' }}>
          {msg.text}
        </p>
      )}

      <section className="sd-section">
        <h2>Datos</h2>
        {editing ? (
          <EditData
            member={member}
            onCancel={() => setEditing(false)}
            onSave={async (data) => {
              if (await run('edit', () => api.admin.updateStaff(member.id, data), 'Datos guardados')) setEditing(false)
            }}
          />
        ) : (
          <dl className="sd-data">
            <div>
              <dt>Correo de ingreso</dt>
              <dd>{member.email}</dd>
            </div>
            <div>
              <dt>Teléfono</dt>
              <dd>{member.phone || '—'}</dd>
            </div>
            <div>
              <dt>Creado</dt>
              <dd>
                {formatDate(member.createdAt)}
                {member.invitedByName ? ` por ${member.invitedByName}` : ''}
              </dd>
            </div>
            <div>
              <dt>Último ingreso</dt>
              <dd>{member.lastLoginAt ? formatDateTime(member.lastLoginAt) : 'Nunca'}</dd>
            </div>
            <div>
              <dt>Última actividad</dt>
              <dd>{m.lastActivityAt ? formatDateTime(m.lastActivityAt) : 'Sin actividad'}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="sd-section">
        <h2>Permisos</h2>
        <p style={{ margin: '0 0 .5rem', fontSize: '.85rem', color: '#666' }}>
          Verde = activo. Rojo = revocado o vencido. Al activar uno eliges por cuánto tiempo. Los cambios aplican de
          inmediato.
        </p>
        {member.permissions.map((p) => (
          <div key={p.key} className="sd-perm">
            <button
              type="button"
              role="switch"
              aria-checked={p.active}
              aria-label={`${p.label}: ${permissionStatusText(p)}`}
              className={`perm-switch ${switchClass(p)}`}
              onClick={() => toggle(p)}
              disabled={busy === p.key}
            />
            <span className="sd-perm-title">{p.label}</span>
            <small>{p.description}</small>
            <span className={`status ${p.status === 'active' ? 'on' : p.status}`}>
              {permissionStatusText(p)}
              {p.active && granting !== p.key && (
                <>
                  {' '}
                  ·{' '}
                  <button className="sd-renew" onClick={() => setGranting(p.key)}>
                    cambiar duración
                  </button>
                </>
              )}
            </span>
            {granting === p.key && (
              <GrantPicker
                busy={busy === p.key}
                onCancel={() => setGranting(null)}
                onGrant={(o, d) => grant(p, o, d)}
                label={p.label}
              />
            )}
          </div>
        ))}
      </section>

      <section className="sd-section">
        <h2>Métricas · últimos {m.windowDays} días</h2>
        <div className="metrics">
          {metricCards.map(([label, value]) => (
            <div key={label} className="metric">
              <b>{value}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="sd-section">
        <h2>Actividad reciente</h2>
        {m.recentActivity.length === 0 ? (
          <p style={{ color: '#666', margin: 0 }}>Todavía no hay actividad.</p>
        ) : (
          <ul className="activity">
            {m.recentActivity.map((a) => (
              <li key={a.id}>
                <span>
                  {a.label}
                  {activityDetail(a)}
                </span>
                <time dateTime={a.createdAt}>{formatDateTime(a.createdAt)}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function GrantPicker({ onGrant, onCancel, busy, label }) {
  const [option, setOption] = useState('unlimited')
  const [date, setDate] = useState('')
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div className="sd-grant">
      <select value={option} onChange={(e) => setOption(e.target.value)} aria-label={`Duración de ${label}`}>
        {DURATION_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {option === 'date' && (
        <input
          type="date"
          min={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Fecha de vencimiento"
        />
      )}
      <button className="btn btn-primary" onClick={() => onGrant(option, date)} disabled={busy}>
        {busy ? 'Guardando…' : 'Activar'}
      </button>
      <button className="btn btn-outline" onClick={onCancel} disabled={busy}>
        Cancelar
      </button>
    </div>
  )
}

function EditData({ member, onSave, onCancel }) {
  const [name, setName] = useState(member.name)
  const [phone, setPhone] = useState(member.phone || '')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ name: name.trim(), phone: phone.trim() || null })
      }}
      style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}
    >
      <label style={{ display: 'grid', gap: '.25rem', fontSize: '.85rem' }}>
        Nombre
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
      </label>
      <label style={{ display: 'grid', gap: '.25rem', fontSize: '.85rem' }}>
        Teléfono
        <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} />
      </label>
      <button className="btn btn-primary" type="submit">
        Guardar
      </button>
      <button className="btn btn-outline" type="button" onClick={onCancel}>
        Cancelar
      </button>
      <small style={{ width: '100%', color: '#666' }}>
        El correo de ingreso no se cambia aquí: si cambió, crea una cuenta nueva y desactiva esta.
      </small>
    </form>
  )
}
