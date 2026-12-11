import React, { useState } from 'react'
import { api } from '../../lib/api.js'
import { clearAuth } from '../../stores/auth.store.js'

const passwordProblem = (p) => {
  if (p.length < 8 || p.length > 72) return 'La contraseña debe tener entre 8 y 72 caracteres'
  if (!/[A-Za-z]/.test(p)) return 'La contraseña debe tener al menos una letra'
  if (!/\d/.test(p)) return 'La contraseña debe tener al menos un número'
  return null
}

/** Mis datos y cambio de contraseña (cierra la sesión para entrar con la nueva). */
export default function StaffAccount({ me }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const submit = async (e) => {
    e.preventDefault()
    setMsg(null)
    const problem = passwordProblem(next)
    if (problem) {
      setMsg({ type: 'error', text: problem })
      return
    }
    if (next !== repeat) {
      setMsg({ type: 'error', text: 'Las contraseñas nuevas no coinciden' })
      return
    }
    setBusy(true)
    try {
      await api.auth.changePassword({ currentPassword: current, newPassword: next })
      setMsg({ type: 'ok', text: 'Contraseña cambiada. Vuelve a entrar con la nueva…' })
      await clearAuth().catch(() => {})
      setTimeout(() => {
        window.location.href = '/auth/login?redirect=/equipo'
      }, 1500)
    } catch (err) {
      setMsg({
        type: 'error',
        text:
          err?.status === 429
            ? 'Demasiados intentos. Espera unos minutos.'
            : err?.message || 'No se pudo cambiar la contraseña',
      })
      setBusy(false)
    }
  }

  const field = { display: 'grid', gap: '.25rem', fontSize: '.85rem', maxWidth: 360 }

  return (
    <>
      <section className="team-card">
        <h2>Mis datos</h2>
        <dl style={{ display: 'grid', gap: '.4rem', margin: 0 }}>
          <div>
            <dt style={{ fontSize: '.78rem', color: '#777' }}>Nombre</dt>
            <dd style={{ margin: 0 }}>{me.name}</dd>
          </div>
          <div>
            <dt style={{ fontSize: '.78rem', color: '#777' }}>Correo de ingreso</dt>
            <dd style={{ margin: 0 }}>{me.email}</dd>
          </div>
          <div>
            <dt style={{ fontSize: '.78rem', color: '#777' }}>Rol</dt>
            <dd style={{ margin: 0 }}>{me.roleLabel}</dd>
          </div>
        </dl>
        <p style={{ fontSize: '.82rem', color: '#666', marginBottom: 0 }}>
          Para cambiar tu nombre o correo, pídeselo al administrador.
        </p>
      </section>
      <section className="team-card">
        <h2>Cambiar contraseña</h2>
        <form onSubmit={submit} style={{ display: 'grid', gap: '.7rem' }}>
          <label style={field}>
            Contraseña actual
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
              maxLength={200}
            />
          </label>
          <label style={field}>
            Contraseña nueva
            <input
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              required
              maxLength={72}
            />
            <small style={{ color: '#666' }}>Mínimo 8 caracteres, con al menos una letra y un número.</small>
          </label>
          <label style={field}>
            Repite la contraseña nueva
            <input
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              required
              maxLength={72}
            />
          </label>
          <div>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? 'Guardando…' : 'Cambiar contraseña'}
            </button>
          </div>
        </form>
        {msg && (
          <p className={msg.type === 'error' ? 'team-err' : 'team-ok'} role="status">
            {msg.text}
          </p>
        )}
      </section>
    </>
  )
}

export { passwordProblem }
