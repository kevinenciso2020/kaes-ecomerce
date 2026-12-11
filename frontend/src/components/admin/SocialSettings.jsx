import React, { useEffect, useState } from 'react'
import { api, bootstrapAuth } from '../../lib/api.js'
import { SOCIAL_NETWORKS } from '../../lib/social.js'

/**
 * Redes sociales (sólo SUPER_ADMIN): un campo y un botón por red. Lo que se guarda
 * aparece en el footer y en /contacto; una red sin enlace no se muestra.
 */
export default function SocialSettings() {
  const [state, setState] = useState('loading') // loading | denied | ready | error
  const [saved, setSaved] = useState({}) // enlaces guardados
  const [draft, setDraft] = useState({}) // lo que hay escrito en cada campo
  const [busy, setBusy] = useState(null) // red que se está guardando
  const [msgs, setMsgs] = useState({}) // { [red]: { type, text } }

  const apply = (links) => {
    setSaved(links)
    setDraft(Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n.key, links[n.key] || ''])))
  }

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
        const links = await api.admin.social()
        if (mounted) {
          apply(links)
          setState('ready')
        }
      } catch {
        if (mounted) setState('error')
      }
    })()
    return () => {
      mounted = false
    }
  }, [])

  const save = async (key, value) => {
    setBusy(key)
    setMsgs((m) => ({ ...m, [key]: null }))
    try {
      const links = await api.admin.setSocial({ [key]: value })
      setSaved(links)
      setDraft((d) => ({ ...d, [key]: links[key] || '' }))
      setMsgs((m) => ({
        ...m,
        [key]: {
          type: 'ok',
          text: links[key]
            ? 'Guardado. Se verá en la tienda en 1 o 2 minutos.'
            : 'Quitada. Dejará de verse en la tienda en 1 o 2 minutos.',
        },
      }))
    } catch (err) {
      const text = err.body?.errors?.[0]?.message || err.message || 'No se pudo guardar'
      setMsgs((m) => ({ ...m, [key]: { type: 'error', text } }))
    } finally {
      setBusy(null)
    }
  }

  const remove = (key, label) => {
    if (!confirm(`¿Quitar ${label} de la tienda?`)) return
    save(key, '')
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
        <p>Solo el super administrador puede gestionar las redes sociales.</p>
      </div>
    )
  if (state === 'error')
    return (
      <div className="container" style={{ padding: '6rem 16px' }}>
        <p>No se pudieron cargar las redes. Recarga la página.</p>
      </div>
    )

  return (
    <div className="container social-admin" style={{ padding: 'calc(60px + 2rem) 16px 4rem', maxWidth: 720 }}>
      <style>{`
        .social-admin h1 { font-family: var(--font-serif); }
        .social-card { border: 1px solid var(--color-gray-200); border-radius: 8px; padding: 1rem 1.25rem; margin-top: 1rem; background: var(--color-white); }
        .social-head { display: flex; align-items: center; gap: .6rem; margin-bottom: .6rem; }
        .social-head img { width: 26px; height: 26px; }
        .social-head h2 { font-size: 1rem; margin: 0; flex: 1; }
        .social-status { font-size: .75rem; padding: .15rem .55rem; border-radius: 999px; background: var(--color-gray-100); color: var(--color-gray-600, #4b5563); }
        .social-status.on { background: #dcfce7; color: #166534; }
        .social-row { display: flex; flex-wrap: wrap; gap: .5rem; }
        .social-row input { flex: 1 1 260px; min-width: 0; }
        .social-msg { font-size: .85rem; margin: .5rem 0 0; }
        .social-open { font-size: .85rem; display: inline-block; margin-top: .5rem; word-break: break-all; }
        .social-admin .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
      `}</style>
      <a href="/admin">← Panel</a>
      <h1>Redes sociales</h1>
      <p>
        Pega el enlace de cada perfil y pulsa <strong>Guardar</strong>. Las redes con enlace aparecen en el footer
        (columna «Síguenos») y en la página de contacto; al tocarlas, el cliente va a tu perfil. Las que dejes vacías no
        se muestran. En WhatsApp puedes escribir solo el número (por ejemplo 317 777 5704); ese número también se usa
        para los pagos por Nequi.
      </p>

      {SOCIAL_NETWORKS.map((n) => {
        const current = saved[n.key]
        const value = draft[n.key] ?? ''
        const dirty = value.trim() !== (current || '')
        const msg = msgs[n.key]
        return (
          <section key={n.key} className="social-card" aria-labelledby={`social-${n.key}`}>
            <div className="social-head">
              <img src={`/redes/${n.key}.svg`} alt="" />
              <h2 id={`social-${n.key}`}>{n.label}</h2>
              <span className={`social-status${current ? ' on' : ''}`}>
                {current ? 'Visible en la tienda' : 'Oculta'}
              </span>
            </div>
            <form
              className="social-row"
              onSubmit={(e) => {
                e.preventDefault()
                save(n.key, value.trim())
              }}
            >
              <label htmlFor={`social-input-${n.key}`} className="sr-only">
                Enlace de {n.label}
              </label>
              <input
                id={`social-input-${n.key}`}
                type="text"
                inputMode="url"
                autoComplete="url"
                placeholder={n.placeholder}
                value={value}
                maxLength={300}
                onChange={(e) => setDraft((d) => ({ ...d, [n.key]: e.target.value }))}
                disabled={busy === n.key}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy === n.key || !dirty || value.trim() === ''}
              >
                {busy === n.key ? 'Guardando…' : `Guardar ${n.label}`}
              </button>
              {current && (
                <button type="button" className="btn" onClick={() => remove(n.key, n.label)} disabled={busy === n.key}>
                  Quitar
                </button>
              )}
            </form>
            {current && (
              <a className="social-open" href={current} target="_blank" rel="noopener noreferrer">
                Abrir {current} ↗
              </a>
            )}
            {msg && (
              <p
                className="social-msg"
                role="status"
                aria-live="polite"
                style={{ color: msg.type === 'error' ? '#991b1b' : '#166534' }}
              >
                {msg.text}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}
