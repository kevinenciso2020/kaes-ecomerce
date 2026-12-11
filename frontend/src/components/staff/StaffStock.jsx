import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { cloudinaryUrl } from '../../lib/images.js'
import { money, staffCall } from '../../lib/staff.js'

/** Productos para el colaborador: consulta y, con «Actualizar stock», cambia existencias. */
export default function StaffStock({ canEdit, onPermissionLost }) {
  const [data, setData] = useState(null)
  const [search, setSearch] = useState('')
  const [lowStock, setLowStock] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(null)

  const load = useCallback(
    async (p = 1) => {
      setError(null)
      try {
        const params = { page: p, limit: 20, isActive: 'true' }
        if (search.trim()) params.search = search.trim()
        if (lowStock) params.lowStock = 'true'
        setData(await staffCall(() => api.staff.products(params), onPermissionLost))
        setPage(p)
      } catch (err) {
        setError(err.message)
      }
    },
    [search, lowStock, onPermissionLost],
  )

  useEffect(() => {
    const t = setTimeout(() => load(1), 300)
    return () => clearTimeout(t)
  }, [load])

  return (
    <section className="team-card">
      <h2>Productos{canEdit ? ' y existencias' : ''}</h2>
      <div className="team-filters">
        <input
          type="search"
          placeholder="Buscar producto…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select value={lowStock} onChange={(e) => setLowStock(e.target.value)} aria-label="Existencias">
          <option value="">Todo el stock</option>
          <option value="true">Stock bajo</option>
        </select>
      </div>
      {error && (
        <p className="team-err" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p>Cargando…</p>
      ) : data.products.length === 0 ? (
        <p className="team-empty">No hay productos con este filtro.</p>
      ) : (
        <div style={{ display: 'grid', gap: '.5rem' }}>
          {data.products.map((p) => (
            <ProductRow
              key={p.id}
              product={p}
              canEdit={canEdit}
              open={open === p.id}
              onToggle={() => setOpen(open === p.id ? null : p.id)}
              onSaved={() => load(page)}
              onPermissionLost={onPermissionLost}
            />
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

function ProductRow({ product, canEdit, open, onToggle, onSaved, onPermissionLost }) {
  const [detail, setDetail] = useState(null)
  const [values, setValues] = useState({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const stock = product.totalStock ?? product.stock ?? 0
  const img = product.images?.[0]?.url || '/placeholder.svg'

  useEffect(() => {
    if (!open || detail) return
    staffCall(() => api.staff.productDetail(product.id), onPermissionLost)
      .then((d) => {
        setDetail(d)
        setValues(
          d.variants?.length
            ? Object.fromEntries(d.variants.map((v) => [v.id, String(v.stock)]))
            : { _product: String(d.stock ?? 0) },
        )
      })
      .catch((err) => setMsg({ type: 'error', text: err.message }))
  }, [open, detail, product.id, onPermissionLost])

  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const toInt = (v) => Math.max(0, Number.parseInt(v, 10) || 0)
      const body = detail.variants?.length
        ? { variants: detail.variants.map((v) => ({ id: v.id, stock: toInt(values[v.id]) })) }
        : { stock: toInt(values._product) }
      const updated = await staffCall(() => api.staff.updateStock(product.id, body), onPermissionLost)
      setDetail(updated)
      setMsg({ type: 'ok', text: 'Existencias guardadas' })
      onSaved?.()
    } catch (err) {
      setMsg({ type: 'error', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ border: '1px solid #eee', borderRadius: 8 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        style={{
          display: 'flex',
          gap: '.75rem',
          alignItems: 'center',
          width: '100%',
          padding: '.6rem .75rem',
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <img
          src={cloudinaryUrl(img, { width: 96 })}
          alt=""
          width="48"
          height="48"
          loading="lazy"
          style={{ objectFit: 'cover', borderRadius: 6 }}
        />
        <span style={{ flex: 1 }}>
          <strong>{product.name}</strong>
          <br />
          <small style={{ color: '#666' }}>
            {product.category?.name || ''} · {money(product.price)}
          </small>
        </span>
        <span className={`chip ${stock === 0 ? 'CANCELLED' : product.lowStockCount > 0 ? 'PROCESSING' : 'DELIVERED'}`}>
          {stock === 0 ? 'Agotado' : `${stock} uds.`}
        </span>
      </button>
      {open && (
        <div style={{ padding: '0 .75rem .75rem' }}>
          {!detail ? (
            <p>Cargando…</p>
          ) : (
            <>
              <table className="team-table">
                <thead>
                  <tr>
                    <th>{detail.variants?.length ? 'Talla / color' : 'Producto'}</th>
                    <th>Existencias</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail.variants?.length
                    ? detail.variants
                    : [{ id: '_product', size: null, color: null, stock: detail.stock }]
                  ).map((v) => (
                    <tr key={v.id}>
                      <td>
                        {v.id === '_product' ? 'Sin tallas' : [v.size, v.color].filter(Boolean).join(' / ') || 'Única'}
                      </td>
                      <td>
                        {canEdit ? (
                          <input
                            type="number"
                            min="0"
                            max="1000000"
                            inputMode="numeric"
                            value={values[v.id] ?? ''}
                            style={{ width: 90 }}
                            onChange={(e) => setValues((s) => ({ ...s, [v.id]: e.target.value }))}
                            aria-label={`Existencias ${[v.size, v.color].filter(Boolean).join(' ')}`}
                          />
                        ) : (
                          v.stock
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {canEdit && (
                <button className="btn btn-primary" style={{ marginTop: '.5rem' }} onClick={save} disabled={busy}>
                  {busy ? 'Guardando…' : 'Guardar existencias'}
                </button>
              )}
            </>
          )}
          {msg && (
            <p className={msg.type === 'error' ? 'team-err' : 'team-ok'} role="status">
              {msg.text}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
