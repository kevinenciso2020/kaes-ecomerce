import React, { useState } from 'react'
import { api } from '../../lib/api.js'
import { passwordProblem } from './StaffAccount.jsx'

const readToken = () => {
  if (typeof window === 'undefined') return ''
  const t = new URLSearchParams(window.location.search).get('token') || ''
  return /^[a-f0-9]{64}$/.test(t) ? t : ''
}

/** /equipo/activar?token=… — la persona invitada crea su contraseña. */
export default function AcceptInvitation() {
  const [token] = useState(readToken)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    const problem = passwordProblem(password)
    if (problem) {
      setError(problem)
      return
    }
    if (password !== repeat) {
      setError('Las contraseñas no coinciden')
      return
    }
    setBusy(true)
    try {
      setDone(await api.auth.acceptInvitation(token, password))
    } catch (err) {
      setError(
        err?.status === 429
          ? 'Demasiados intentos. Espera unos minutos.'
          : err?.message || 'No se pudo activar la cuenta',
      )
    } finally {
      setBusy(false)
    }
  }

  const box = { maxWidth: 420, margin: '0 auto', padding: 'calc(60px + 3rem) 16px 4rem' }

  if (!token) {
    return (
      <div style={box}>
        <h1 style={{ fontFamily: 'var(--font-serif)' }}>Enlace no válido</h1>
        <p>
          Abre el enlace completo del correo de invitación. Si ya venció, pídele al administrador que te la reenvíe.
        </p>
      </div>
    )
  }

  if (done) {
    return (
      <div style={box}>
        <h1 style={{ fontFamily: 'var(--font-serif)' }}>¡Cuenta activada!</h1>
        <p>Ya puedes entrar con tu correo{done.email ? ` (${done.email})` : ''} y la contraseña que acabas de crear.</p>
        <a className="btn btn-primary" href="/auth/login?redirect=/equipo">
          Iniciar sesión
        </a>
      </div>
    )
  }

  const field = { display: 'grid', gap: '.25rem', fontSize: '.9rem' }
  return (
    <div style={box}>
      <h1 style={{ fontFamily: 'var(--font-serif)' }}>Crea tu contraseña</h1>
      <p style={{ color: '#555' }}>Te invitaron al equipo de la tienda. Elige una contraseña para entrar a tu panel.</p>
      <form onSubmit={submit} style={{ display: 'grid', gap: '.8rem' }}>
        <label style={field}>
          Contraseña
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            maxLength={72}
          />
          <small style={{ color: '#666' }}>Mínimo 8 caracteres, con al menos una letra y un número.</small>
        </label>
        <label style={field}>
          Repite la contraseña
          <input
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            required
            maxLength={72}
          />
        </label>
        {error && (
          <p role="alert" style={{ color: '#991b1b', margin: 0 }}>
            {error}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'Activando…' : 'Activar mi cuenta'}
        </button>
      </form>
    </div>
  )
}
