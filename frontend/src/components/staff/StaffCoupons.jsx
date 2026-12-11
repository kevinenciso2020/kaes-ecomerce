import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { formatDate, money, staffCall } from '../../lib/staff.js'

const EMPTY = {
  code: '',
  type: 'PERCENTAGE',
  value: '',
  minPurchase: '',
  maxUses: '',
  endsAt: '',
  firstPurchaseOnly: false,
}

export default function StaffCoupons({ onPermissionLost }) {
  const [coupons, setCoupons] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    try {
      setCoupons(await staffCall(() => api.staff.coupons(), onPermissionLost))
    } catch (err) {
      setMsg({ type: 'error', text: err.message })
    }
  }, [onPermissionLost])

  useEffect(() => {
    load()
  }, [load])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const body = { code: form.code.trim().toUpperCase(), type: form.type, value: Number(form.value) }
      if (form.minPurchase) body.minPurchase = Number(form.minPurchase)
      if (form.maxUses) body.maxUses = Number.parseInt(form.maxUses, 10)
      if (form.firstPurchaseOnly) body.firstPurchaseOnly = true
      if (form.endsAt) body.endsAt = new Date(`${form.endsAt}T23:59:59-05:00`).toISOString()
      const c = await staffCall(() => api.staff.createCoupon(body), onPermissionLost)
      setForm(EMPTY)
      setMsg({ type: 'ok', text: `Cupón ${c.code} creado` })
      await load()
    } catch (err) {
      setMsg({ type: 'error', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  const today = new Date().toISOString().slice(0, 10)
  const fmt = (c) => (c.type === 'PERCENTAGE' ? `${Number(c.value)} %` : money(c.value))

  return (
    <>
      <section className="team-card">
        <h2>Nuevo cupón</h2>
        <form
          onSubmit={submit}
          style={{
            display: 'grid',
            gap: '.6rem',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            alignItems: 'end',
          }}
        >
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Código *
            <input
              value={form.code}
              onChange={set('code')}
              required
              minLength={2}
              maxLength={50}
              pattern="[A-Za-z0-9_\-]+"
              placeholder="VERANO10"
            />
          </label>
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Tipo
            <select value={form.type} onChange={set('type')}>
              <option value="PERCENTAGE">Porcentaje</option>
              <option value="FIXED">Valor fijo (COP)</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Valor *
            <input
              type="number"
              min="0"
              max={form.type === 'PERCENTAGE' ? 100 : undefined}
              step="any"
              value={form.value}
              onChange={set('value')}
              required
            />
          </label>
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Compra mínima
            <input type="number" min="0" step="any" value={form.minPurchase} onChange={set('minPurchase')} />
          </label>
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Usos máximos
            <input
              type="number"
              min="1"
              max="1000000"
              step="1"
              placeholder="Vacío = ilimitado"
              value={form.maxUses}
              onChange={set('maxUses')}
            />
          </label>
          <label style={{ display: 'grid', gap: '.2rem', fontSize: '.85rem' }}>
            Vence
            <input type="date" min={today} value={form.endsAt} onChange={set('endsAt')} />
          </label>
          <label style={{ display: 'flex', gap: '.4rem', alignItems: 'center', fontSize: '.85rem' }}>
            <input
              type="checkbox"
              checked={form.firstPurchaseOnly}
              onChange={(e) => setForm((f) => ({ ...f, firstPurchaseOnly: e.target.checked }))}
            />
            Solo primera compra
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Creando…' : 'Crear cupón'}
          </button>
        </form>
        {msg && (
          <p className={msg.type === 'error' ? 'team-err' : 'team-ok'} role="status">
            {msg.text}
          </p>
        )}
      </section>
      <section className="team-card">
        <h2>Cupones</h2>
        {!coupons ? (
          <p>Cargando…</p>
        ) : coupons.length === 0 ? (
          <p className="team-empty">Aún no hay cupones.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="team-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descuento</th>
                  <th className="hide-sm">Mínimo</th>
                  <th>Usos</th>
                  <th className="hide-sm">Vence</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.code}</strong>
                      {c.firstPurchaseOnly && (
                        <>
                          <br />
                          <small>1.ª compra</small>
                        </>
                      )}
                    </td>
                    <td>{fmt(c)}</td>
                    <td className="hide-sm">{c.minPurchase ? money(c.minPurchase) : '—'}</td>
                    <td>
                      {c.usedCount}
                      {c.maxUses ? ` / ${c.maxUses}` : ''}
                    </td>
                    <td className="hide-sm">{c.endsAt ? formatDate(c.endsAt) : 'Sin vencimiento'}</td>
                    <td>
                      <span className={`chip ${c.isActive ? 'DELIVERED' : 'CANCELLED'}`}>
                        {c.isActive ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
