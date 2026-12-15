import React, { useState } from 'react'
import { api } from '../../lib/api.js'

/**
 * Colecciones (agrupador aparte de la categoría, ej. «Navidad 2026»).
 * Props: items, onChanged(), notify({type,message})
 */
export default function CollectionManager({ items, onChanged, notify }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (fn, okMessage) => {
    setBusy(true)
    try {
      await fn()
      await onChanged?.()
      notify?.({ type: 'success', message: okMessage })
      return true
    } catch (err) {
      notify?.({ type: 'error', message: err.message })
      return false
    } finally {
      setBusy(false)
    }
  }

  const create = async (e) => {
    e.preventDefault()
    if (name.trim().length < 2) return notify?.({ type: 'error', message: 'El nombre debe tener al menos 2 letras' })
    if (await run(() => api.admin.createCollection({ name: name.trim() }), 'Colección creada')) setName('')
  }

  const remove = async (item) => {
    const n = item._count?.products || 0
    const extra = n ? ` Sus ${n} producto(s) quedarán sin colección (no se borran).` : ''
    if (!confirm(`¿Eliminar la colección "${item.name}"?${extra}`)) return
    await run(() => api.admin.deleteCollection(item.id), 'Colección eliminada')
  }

  return (
    <section className="cm">
      <form className="cm-form" onSubmit={create}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nueva colección (ej. Navidad 2026)"
          maxLength={60}
          aria-label="Nombre de la colección"
        />
        <button type="submit" disabled={busy}>
          Crear colección
        </button>
      </form>
      {items.length === 0 ? (
        <p className="cm-empty">Aún no hay colecciones. También puedes crearlas desde el formulario de producto.</p>
      ) : (
        <ul className="cm-list">
          {items.map((c) => (
            <li key={c.id}>
              <span>
                <strong>{c.name}</strong> <small>{c._count?.products || 0} producto(s)</small>
              </span>
              <button type="button" onClick={() => remove(c)} disabled={busy}>
                Eliminar
              </button>
            </li>
          ))}
        </ul>
      )}
      <style>{`
        .cm { display: flex; flex-direction: column; gap: 1rem; }
        .cm-form { display: flex; gap: 0.5rem; flex-wrap: wrap; }
        .cm-form input { flex: 1 1 240px; padding: 0.55rem 0.7rem; border: 1px solid #ddd; border-radius: 7px; font: inherit; }
        .cm-form button { padding: 0.55rem 1rem; background: #111; color: #fff; border: none; border-radius: 7px; cursor: pointer; }
        .cm-empty { color: #777; font-size: 0.9rem; }
        .cm-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; }
        .cm-list li { display: flex; justify-content: space-between; align-items: center; padding: 0.6rem 0.8rem; border: 1px solid #eee; border-radius: 8px; }
        .cm-list small { color: #888; margin-left: 0.4rem; }
        .cm-list button { background: none; border: 1px solid #e5e5e5; border-radius: 6px; padding: 0.3rem 0.7rem; cursor: pointer; color: #b91c1c; }
      `}</style>
    </section>
  )
}
