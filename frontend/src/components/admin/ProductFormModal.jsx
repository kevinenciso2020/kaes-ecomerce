import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api.js'
import ImageUploader from './ImageUploader.jsx'
import VariantEditor, { buildCombos, variantKey } from './VariantEditor.jsx'
import ColorSwatch from './ColorSwatch.jsx'
import { finalPrice, formatCOP, MAX_BASE_PRICE, MSG_PRECIO_MAX } from '../../lib/tax.js'

/**
 * Crear / editar un producto.
 *
 * Con calidades, el Estándar (este producto) y el Premium (su gemelo oculto, product.premium)
 * son independientes en todo salvo nombre, categoría, colección, género, IVA y visibilidad:
 * cada uno tiene su descripción, especificaciones, precio, costo, fotos, colores, tallas y stock.
 * El formulario los muestra en dos pestañas con los mismos campos.
 *
 * Props:
 *  - product?: producto completo (GET /admin/products/:id) → modo edición
 *  - categories, collections, colors, sizes: catálogos
 *  - onClose(), onSaved(product, { warning? })
 *  - onCatalogChange(): recargar categorías/colores tras crear uno nuevo
 */
const SCALE_LABELS = {
  LETTER: 'Letras (camisetas, buzos)',
  NUMERIC: 'Numéricas (pantalones, jeans)',
  SHOE: 'Calzado',
}

const QUALITY_LABEL = { ESTANDAR: 'Estándar', PREMIUM: 'Premium' }
const NO_IMAGES = []
const round2 = (n) => Math.round(Number(n) * 100) / 100

const initialCells = (product) => {
  const cells = {}
  for (const v of product?.variants || []) {
    cells[variantKey(v.size, v.color)] = {
      stock: v.stock ?? 0,
      sku: v.sku || '',
      basePrice: v.basePrice != null ? Number(v.basePrice) : '',
    }
  }
  return cells
}

/** Datos propios de una calidad (o del producto, si no tiene calidades). */
const editionFrom = (p, sizes) => {
  const sizeIds = new Set()
  const fromVariants = new Set((p?.variants || []).map((v) => v.size).filter(Boolean))
  for (const s of sizes) if (fromVariants.has(s.value)) sizeIds.add(s.id)
  for (const as of p?.availableSizes || []) sizeIds.add(as.sizeId)
  return {
    description: p?.description || '',
    specs: p?.qualitySpecs || '',
    price: p?.basePrice != null ? String(round2(p.basePrice)) : '',
    costPrice: p?.costPrice != null ? String(Number(p.costPrice)) : '',
    mode: (p?.variants || []).length > 0 ? 'variants' : 'simple',
    stock: p?.stock ?? 0,
    lowStockThreshold: p?.lowStockThreshold ?? 5,
    selectedColors: new Set((p?.variants || []).map((v) => v.color).filter(Boolean)),
    selectedSizes: sizeIds,
    cells: initialCells(p),
    // colorHex de colores que ya no están en el catálogo (p. ej. renombrados)
    knownHex: Object.fromEntries((p?.variants || []).filter((v) => v.color).map((v) => [v.color, v.colorHex])),
  }
}

const colorObjectsOf = (ed, colors) => {
  const known = colors.filter((c) => ed.selectedColors.has(c.name))
  const unknown = [...ed.selectedColors]
    .filter((n) => !colors.some((c) => c.name === n))
    .map((n) => ({ name: n, hex: ed.knownHex[n] || '#cccccc' }))
  return [...known, ...unknown]
}

const sizeObjectsOf = (ed, sizes) => sizes.filter((s) => ed.selectedSizes.has(s.id))

const buildVariantsOf = (ed, colors, sizes) =>
  buildCombos(colorObjectsOf(ed, colors), sizeObjectsOf(ed, sizes)).map((c) => {
    const cell = ed.cells[variantKey(c.size, c.color)] || {}
    return {
      size: c.size,
      color: c.color,
      colorHex: c.colorHex,
      stock: Number.parseInt(cell.stock, 10) || 0,
      sku: cell.sku?.trim() || null,
      basePrice: cell.basePrice !== '' && cell.basePrice != null ? Number(cell.basePrice) : null,
    }
  })

/** Errores de una calidad: { price?, variants? }. */
const validateEdition = (ed, colors, sizes, label) => {
  const errs = {}
  const p = Number(ed.price)
  if (!ed.price || Number.isNaN(p) || p <= 0) {
    errs.price = label ? `Escribe el precio de la calidad ${label}` : 'Escribe un precio mayor que 0'
  } else if (p > MAX_BASE_PRICE) errs.price = MSG_PRECIO_MAX
  if (ed.mode === 'variants' && ed.selectedColors.size === 0 && ed.selectedSizes.size === 0) {
    errs.variants = 'Elige al menos un color o una talla (o cambia a producto simple)'
  }
  const skus =
    ed.mode === 'variants'
      ? buildVariantsOf(ed, colors, sizes)
          .map((v) => v.sku)
          .filter(Boolean)
      : []
  if (new Set(skus).size !== skus.length) errs.variants = 'Hay SKUs repetidos'
  return errs
}

/**
 * Campos propios de una calidad: descripción, especificaciones, precio, costo, fotos e inventario.
 * Las dos pestañas se quedan montadas (la inactiva oculta) para no perder las fotos pendientes.
 */
function EditionPanel({
  ed,
  patch,
  errors = {},
  idPrefix,
  hidden,
  showSpecs,
  specsPlaceholder,
  rate,
  rateFailed,
  isEdit,
  exempt,
  hideCost,
  colors,
  sizes,
  sizesByScale,
  client,
  onCatalogChange,
  onError,
  productId,
  images,
  onImagesChange,
}) {
  const [newColor, setNewColor] = useState(null) // null | { name, hex }
  const [colorFilter, setColorFilter] = useState('')

  const colorObjects = useMemo(() => colorObjectsOf(ed, colors), [ed, colors])
  const sizeObjects = useMemo(() => sizeObjectsOf(ed, sizes), [ed, sizes])
  const visibleColors = colors.filter((c) => c.name.toLowerCase().includes(colorFilter.trim().toLowerCase()))
  const variantStock =
    ed.mode === 'variants' ? buildVariantsOf(ed, colors, sizes).reduce((s, v) => s + v.stock, 0) : null

  const toggleColor = (name) => {
    const next = new Set(ed.selectedColors)
    next.has(name) ? next.delete(name) : next.add(name)
    patch({ selectedColors: next })
  }
  const toggleSize = (id) => {
    const next = new Set(ed.selectedSizes)
    next.has(id) ? next.delete(id) : next.add(id)
    patch({ selectedSizes: next })
  }

  const createColor = async () => {
    if (!newColor?.name?.trim()) return onError('Escribe el nombre del color')
    try {
      const color = await client.createColor({ name: newColor.name.trim(), hex: newColor.hex })
      await onCatalogChange?.()
      patch((prev) => ({ selectedColors: new Set([...prev.selectedColors, color.name]) }))
      setNewColor(null)
      onError(null)
    } catch (err) {
      onError(err.message)
    }
  }

  const base = round2(ed.price)

  return (
    <div className="pf-edition" hidden={hidden}>
      {/* ── Descripción y precio ──────────────────────── */}
      <section className="pf-section">
        <h3>Descripción y precio</h3>
        <label className="pf-field">
          <span>Descripción</span>
          <textarea
            value={ed.description}
            onChange={(e) => patch({ description: e.target.value })}
            rows={4}
            maxLength={5000}
            placeholder="Material, horma, cuidados, medidas…"
          />
        </label>
        {showSpecs && (
          <label className="pf-field">
            <span>Especificaciones de la calidad</span>
            <textarea
              value={ed.specs}
              onChange={(e) => patch({ specs: e.target.value })}
              rows={3}
              maxLength={2000}
              placeholder={specsPlaceholder}
            />
          </label>
        )}
        <div className="pf-row">
          <div className="pf-field">
            <label className={`pf-field ${errors.price ? 'invalid' : ''}`}>
              <span>Precio sin IVA (COP) *</span>
              <input
                type="number"
                inputMode="decimal"
                min="1"
                step="any"
                value={ed.price}
                onChange={(e) => patch({ price: e.target.value })}
                placeholder={idPrefix === 'std' ? '50000' : '120000'}
              />
            </label>
            {Number(ed.price) > 0 &&
              (rate == null ? (
                <small>Calculando IVA…</small>
              ) : (
                <small>
                  IVA ({rate} %): {formatCOP(finalPrice(base, rate) - base)} ·{' '}
                  <strong>Precio final: {formatCOP(finalPrice(base, rate))}</strong>
                </small>
              ))}
            {rateFailed && !isEdit && !exempt && (
              <small>No se pudo leer la tasa de IVA; se usará la vigente al guardar.</small>
            )}
            {errors.price && <em>{errors.price}</em>}
          </div>
          {!hideCost && (
            <div className="pf-field">
              <label className="pf-field">
                <span>Costo de la prenda (COP)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={ed.costPrice}
                  onChange={(e) => patch({ costPrice: e.target.value })}
                  placeholder="Opcional — lo que te cuesta"
                />
              </label>
              {ed.costPrice !== '' && Number(ed.price) > 0 && rate != null && (
                <small>
                  Margen por prenda: <strong>{formatCOP(finalPrice(base, rate) - Number(ed.costPrice))}</strong> (antes
                  de la comisión de la pasarela y el envío). Solo lo ves tú.
                </small>
              )}
            </div>
          )}
        </div>
      </section>

      {/* ── Imágenes ──────────────────────────────────── */}
      <section className="pf-section">
        <h3>Fotos</h3>
        <ImageUploader client={client} productId={productId} images={images} onChange={onImagesChange} />
      </section>

      {/* ── Inventario ────────────────────────────────── */}
      <section className="pf-section">
        <h3>Inventario</h3>
        <div className="pf-mode" role="radiogroup" aria-label="Tipo de inventario">
          <label className={ed.mode === 'simple' ? 'on' : ''}>
            <input
              type="radio"
              name={`${idPrefix}-mode`}
              checked={ed.mode === 'simple'}
              onChange={() => patch({ mode: 'simple' })}
            />
            <strong>Producto simple</strong>
            <small>Sin tallas ni colores (ej. accesorio de talla única)</small>
          </label>
          <label className={ed.mode === 'variants' ? 'on' : ''}>
            <input
              type="radio"
              name={`${idPrefix}-mode`}
              checked={ed.mode === 'variants'}
              onChange={() => patch({ mode: 'variants' })}
            />
            <strong>Con tallas y/o colores</strong>
            <small>Stock independiente por cada combinación</small>
          </label>
        </div>

        {ed.mode === 'simple' ? (
          <div className="pf-row">
            <label className="pf-field">
              <span>Stock disponible</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={ed.stock}
                onChange={(e) => patch({ stock: e.target.value })}
              />
            </label>
            <label className="pf-field">
              <span>Alerta de stock bajo</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={ed.lowStockThreshold}
                onChange={(e) => patch({ lowStockThreshold: e.target.value })}
              />
            </label>
          </div>
        ) : (
          <>
            <div className="pf-subsection">
              <div className="pf-subhead">
                <span>
                  Colores <small>({ed.selectedColors.size} elegidos)</small>
                </span>
                <input
                  className="pf-filter"
                  placeholder="Buscar color…"
                  value={colorFilter}
                  onChange={(e) => setColorFilter(e.target.value)}
                />
              </div>
              <div className="pf-colors">
                {visibleColors.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className={`pf-color ${ed.selectedColors.has(c.name) ? 'on' : ''}`}
                    onClick={() => toggleColor(c.name)}
                    aria-pressed={ed.selectedColors.has(c.name)}
                  >
                    <ColorSwatch hex={c.hex} name={c.name} size={14} />
                  </button>
                ))}
                {newColor === null ? (
                  <button
                    type="button"
                    className="pf-color add"
                    onClick={() => setNewColor({ name: '', hex: '#888888' })}
                  >
                    + Color personalizado
                  </button>
                ) : (
                  <span className="pf-newcolor">
                    <input
                      type="color"
                      value={newColor.hex}
                      onChange={(e) => setNewColor({ ...newColor, hex: e.target.value.toUpperCase() })}
                      aria-label="Tono"
                    />
                    <input
                      value={newColor.name}
                      onChange={(e) => setNewColor({ ...newColor, name: e.target.value })}
                      placeholder="Nombre (ej. Terracota)"
                      maxLength={40}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          createColor()
                        }
                      }}
                    />
                    <button type="button" className="pf-small" onClick={createColor}>
                      Crear
                    </button>
                    <button type="button" className="pf-link" onClick={() => setNewColor(null)}>
                      Cancelar
                    </button>
                  </span>
                )}
              </div>
            </div>

            <div className="pf-subsection">
              <div className="pf-subhead">
                <span>
                  Tallas <small>({ed.selectedSizes.size} elegidas)</small>
                </span>
              </div>
              {Object.entries(sizesByScale).map(([scale, list]) => (
                <div key={scale} className="pf-scale">
                  <span className="pf-scale-label">{SCALE_LABELS[scale] || scale}</span>
                  <div className="pf-sizes">
                    {list.map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        className={`pf-size ${ed.selectedSizes.has(s.id) ? 'on' : ''}`}
                        onClick={() => toggleSize(s.id)}
                        aria-pressed={ed.selectedSizes.has(s.id)}
                      >
                        {s.value}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {errors.variants && <p className="pf-inline-error">{errors.variants}</p>}
            <VariantEditor
              colors={colorObjects}
              sizes={sizeObjects}
              cells={ed.cells}
              onChange={(cells) => patch({ cells })}
            />
            <div className="pf-row">
              <label className="pf-field pf-narrow">
                <span>Alerta de stock bajo (por variante)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={ed.lowStockThreshold}
                  onChange={(e) => patch({ lowStockThreshold: e.target.value })}
                />
              </label>
              <span className="pf-summary">{variantStock} unidades en total</span>
            </div>
          </>
        )}
      </section>
    </div>
  )
}

const emptyUploads = () => ({ files: [], urls: [] })

// `client`: api.admin (panel) o api.staff (portal del equipo, mismos nombres de métodos).
// `hideCost`: el equipo no ve ni fija el costo de la prenda.
export default function ProductFormModal({
  product,
  categories,
  collections = [],
  colors,
  sizes,
  onClose,
  onSaved,
  onCatalogChange,
  client = api.admin,
  hideCost = false,
}) {
  const isEdit = Boolean(product)

  const [name, setName] = useState(product?.name || '')
  // Tasa propia del producto existente (null si no es numérica → se trata como "sin taxRate")
  const ownRate =
    product && product.taxRate != null && Number.isFinite(Number(product.taxRate)) ? Number(product.taxRate) : null
  const [exempt, setExempt] = useState(ownRate === 0)
  const [generalRate, setGeneralRate] = useState(null)
  const [rateFailed, setRateFailed] = useState(false)
  useEffect(() => {
    let alive = true
    Promise.resolve()
      .then(() => client.tax())
      .then((t) => {
        if (!alive) return
        if (Number.isFinite(Number(t?.rate))) setGeneralRate(Number(t.rate))
        else setRateFailed(true)
      })
      .catch(() => {
        if (alive) setRateFailed(true)
      })
    return () => {
      alive = false
    }
  }, [])
  // Tasa de la vista previa: exento → 0; existente con tasa propia distinta de 0 → la suya;
  // en cualquier otro caso (nuevo, o existente que se quita de exento) → la vigente (null mientras no cargue)
  const rate = exempt ? 0 : isEdit && ownRate != null && ownRate !== 0 ? ownRate : generalRate
  const [categoryId, setCategoryId] = useState(product?.categoryId || product?.category?.id || '')
  const [collectionId, setCollectionId] = useState(product?.collectionId || '')
  const [newCollection, setNewCollection] = useState(null) // null | string
  const [gender, setGender] = useState(product?.gender || '')
  const [isActive, setIsActive] = useState(product?.isActive ?? true)
  const [isFeatured, setIsFeatured] = useState(product?.isFeatured ?? false)

  // Calidades: el Estándar es este producto; el Premium, su gemelo (product.premium).
  const premium = product?.premium || null
  const [qualitiesOn, setQualitiesOn] = useState(product?.quality === 'ESTANDAR' && Boolean(premium))
  const [tab, setTab] = useState('ESTANDAR')
  const [editions, setEditions] = useState(() => ({
    ESTANDAR: editionFrom(product, sizes),
    PREMIUM: editionFrom(premium, sizes),
  }))
  // Fotos nuevas por calidad (las existentes se gestionan directo en el API desde ImageUploader).
  const [uploads, setUploads] = useState(() => ({ ESTANDAR: emptyUploads(), PREMIUM: emptyUploads() }))

  const patchEdition = (key) => (changes) =>
    setEditions((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...(typeof changes === 'function' ? changes(prev[key]) : changes) },
    }))
  const setUploadsOf = (key) => (payload) => setUploads((prev) => ({ ...prev, [key]: payload }))

  // Copia al Premium todo lo del Estándar menos las fotos, para no empezar de cero.
  const copyStandardToPremium = () => {
    const std = editions.ESTANDAR
    setEditions((prev) => ({
      ...prev,
      PREMIUM: {
        ...std,
        specs: prev.PREMIUM.specs,
        selectedColors: new Set(std.selectedColors),
        selectedSizes: new Set(std.selectedSizes),
        cells: { ...std.cells },
      },
    }))
  }

  const [newCategory, setNewCategory] = useState(null) // null | string

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})

  // Cerrar con Escape
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const sizesByScale = useMemo(
    () =>
      sizes.reduce((acc, s) => {
        ;(acc[s.scale] ||= []).push(s)
        return acc
      }, {}),
    [sizes],
  )

  const createCategory = async () => {
    const value = (newCategory || '').trim()
    if (value.length < 2) return setError('El nombre de la categoría debe tener al menos 2 letras')
    try {
      const cat = await client.createCategory({ name: value })
      await onCatalogChange?.()
      setCategoryId(cat.id)
      setNewCategory(null)
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }

  const createCollection = async () => {
    const value = (newCollection || '').trim()
    if (value.length < 2) return setError('El nombre de la colección debe tener al menos 2 letras')
    try {
      const col = await client.createCollection({ name: value })
      await onCatalogChange?.()
      setCollectionId(col.id)
      setNewCollection(null)
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }

  const validate = () => {
    const errs = {}
    if (name.trim().length < 2) errs.name = 'Mínimo 2 caracteres'
    if (!categoryId) errs.category = 'Elige una categoría'
    const std = validateEdition(editions.ESTANDAR, colors, sizes)
    const prem = qualitiesOn ? validateEdition(editions.PREMIUM, colors, sizes, 'Premium') : {}
    if (Object.keys(std).length) errs.ESTANDAR = std
    if (Object.keys(prem).length) errs.PREMIUM = prem
    setFieldErrors(errs)
    // Llevar a la pestaña que tiene el error.
    if (qualitiesOn && errs[tab] === undefined && (errs.ESTANDAR || errs.PREMIUM)) {
      setTab(errs.ESTANDAR ? 'ESTANDAR' : 'PREMIUM')
    }
    return Object.keys(errs).length === 0
  }

  const imagesForm = ({ files, urls }) => {
    const form = new FormData()
    if (urls.length) form.append('imageUrls', JSON.stringify(urls))
    for (const f of files) form.append('images', f, f.name)
    return form
  }

  const submit = async (e) => {
    e.preventDefault()
    setError(null)
    if (!validate()) {
      setError('Revisa los campos marcados')
      return
    }
    // taxRate solo se envía cuando cambia el estado de exento; si no, el backend conserva/usa la vigente
    const wasExempt = isEdit && ownRate === 0
    let sendRate = null
    if (exempt && !wasExempt) sendRate = '0'
    else if (!exempt && wasExempt) {
      if (generalRate == null) {
        setError('No se pudo leer la tasa de IVA vigente; recarga la página para quitar la exención.')
        return
      }
      sendRate = String(generalRate)
    }
    setBusy(true)
    try {
      const std = editions.ESTANDAR
      const prem = editions.PREMIUM
      const form = new FormData()
      form.append('name', name.trim())
      form.append('description', std.description.trim())
      form.append('basePrice', String(round2(std.price)))
      if (!hideCost) form.append('costPrice', std.costPrice === '' ? '' : String(round2(std.costPrice)))
      if (sendRate != null) form.append('taxRate', sendRate)
      form.append('categoryId', categoryId)
      form.append('collectionId', collectionId)
      form.append(
        'qualities',
        JSON.stringify(
          qualitiesOn
            ? {
                enabled: true,
                standardSpecs: std.specs.trim(),
                premium: {
                  basePrice: round2(prem.price),
                  ...(hideCost ? {} : { costPrice: prem.costPrice === '' ? '' : round2(prem.costPrice) }),
                  specs: prem.specs.trim(),
                  description: prem.description.trim(),
                  stock: prem.mode === 'simple' ? Number.parseInt(prem.stock, 10) || 0 : 0,
                  lowStockThreshold: Number.parseInt(prem.lowStockThreshold, 10) || 0,
                  sizeIds: prem.mode === 'variants' ? [...prem.selectedSizes] : [],
                  variants: prem.mode === 'variants' ? buildVariantsOf(prem, colors, sizes) : [],
                },
              }
            : { enabled: false },
        ),
      )
      form.append('gender', gender)
      form.append('isActive', String(isActive))
      form.append('isFeatured', String(isFeatured))
      form.append('lowStockThreshold', String(Number.parseInt(std.lowStockThreshold, 10) || 0))
      form.append('stock', String(std.mode === 'simple' ? Number.parseInt(std.stock, 10) || 0 : 0))
      form.append('variants', JSON.stringify(std.mode === 'variants' ? buildVariantsOf(std, colors, sizes) : []))
      form.append('sizeIds', JSON.stringify(std.mode === 'variants' ? [...std.selectedSizes] : []))
      const stdUploads = uploads.ESTANDAR
      if (stdUploads.urls.length) form.append('imageUrls', JSON.stringify(stdUploads.urls))
      for (const f of stdUploads.files) form.append('images', f, f.name)

      const saved = isEdit ? await client.updateProduct(product.id, form) : await client.createProduct(form)

      // Las fotos nuevas del Premium van a su propio producto, ya creado.
      let warning
      const premUploads = uploads.PREMIUM
      if (qualitiesOn && (premUploads.files.length || premUploads.urls.length)) {
        const premiumId = saved?.premium?.id || premium?.id
        try {
          if (!premiumId) throw new Error('no se encontró el Premium')
          await client.addProductImages(premiumId, imagesForm(premUploads))
        } catch (err) {
          warning = `Producto guardado, pero no se pudieron subir las fotos del Premium: ${err.message}`
        }
      }
      onSaved?.(saved, { warning })
    } catch (err) {
      setError(err.message || 'No se pudo guardar el producto')
    } finally {
      setBusy(false)
    }
  }

  const panelProps = {
    rate,
    rateFailed,
    isEdit,
    exempt,
    hideCost,
    colors,
    sizes,
    sizesByScale,
    client,
    onCatalogChange,
    onError: setError,
  }

  return (
    <div
      className="pf-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pf-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose?.()
      }}
    >
      <form className="pf-modal" onSubmit={submit} noValidate>
        <header className="pf-header">
          <h2 id="pf-title">{isEdit ? `Editar: ${product.name}` : 'Nuevo producto'}</h2>
          <button type="button" className="pf-close" onClick={onClose} disabled={busy} aria-label="Cerrar">
            ×
          </button>
        </header>

        <div className="pf-body">
          {error && (
            <div className="pf-error" role="alert">
              {error}
            </div>
          )}

          {/* ── Información básica (común a las dos calidades) ─ */}
          <section className="pf-section">
            <h3>Información básica</h3>
            <label className={`pf-field ${fieldErrors.name ? 'invalid' : ''}`}>
              <span>Nombre *</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={200}
                placeholder="Ej. Camiseta oversize algodón"
                autoFocus
              />
              {fieldErrors.name && <em>{fieldErrors.name}</em>}
            </label>
            <div className="pf-row">
              <label className={`pf-field ${fieldErrors.category ? 'invalid' : ''}`}>
                <span>Categoría *</span>
                {newCategory === null ? (
                  <div className="pf-inline">
                    <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="">Seleccionar…</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="pf-link" onClick={() => setNewCategory('')}>
                      + Nueva
                    </button>
                  </div>
                ) : (
                  <div className="pf-inline">
                    <input
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      placeholder="Nombre de la categoría"
                      maxLength={60}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          createCategory()
                        }
                      }}
                    />
                    <button type="button" className="pf-small" onClick={createCategory}>
                      Crear
                    </button>
                    <button type="button" className="pf-link" onClick={() => setNewCategory(null)}>
                      Cancelar
                    </button>
                  </div>
                )}
                {fieldErrors.category && <em>{fieldErrors.category}</em>}
              </label>
              <label className="pf-field">
                <span>Colección</span>
                {newCollection === null ? (
                  <div className="pf-inline">
                    <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                      <option value="">Sin colección</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="pf-link" onClick={() => setNewCollection('')}>
                      + Nueva colección
                    </button>
                  </div>
                ) : (
                  <div className="pf-inline">
                    <input
                      value={newCollection}
                      onChange={(e) => setNewCollection(e.target.value)}
                      placeholder="Nombre de la colección (ej. Navidad 2026)"
                      maxLength={60}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          createCollection()
                        }
                      }}
                    />
                    <button type="button" className="pf-small" onClick={createCollection}>
                      Crear
                    </button>
                    <button type="button" className="pf-link" onClick={() => setNewCollection(null)}>
                      Cancelar
                    </button>
                  </div>
                )}
              </label>
              <label className="pf-field">
                <span>Género</span>
                <select value={gender} onChange={(e) => setGender(e.target.value)}>
                  <option value="">Sin clasificar</option>
                  <option value="HOMBRE">Hombre</option>
                  <option value="MUJER">Mujer</option>
                </select>
              </label>
            </div>
            <div className="pf-checks">
              <label>
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Visible en
                la tienda
              </label>
              <label>
                <input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} />{' '}
                Destacado en el inicio
              </label>
              <label>
                <input type="checkbox" checked={exempt} onChange={(e) => setExempt(e.target.checked)} />
                {'Producto exento de IVA'}
              </label>
            </div>
          </section>

          {/* ── Calidades ─────────────────────────────────── */}
          <section className="pf-section">
            <h3>Calidades</h3>
            <label className="pf-check">
              <input
                type="checkbox"
                checked={qualitiesOn}
                onChange={(e) => {
                  setQualitiesOn(e.target.checked)
                  if (!e.target.checked) setTab('ESTANDAR')
                }}
              />
              <span>
                Ofrecer este diseño en dos calidades: <strong>Estándar</strong> y <strong>Premium</strong>
              </span>
            </label>
            <small className="pf-hint">
              {qualitiesOn
                ? 'Cada calidad tiene su propia descripción, precio, fotos, colores, tallas y stock. El cliente las ve en una sola página y elige con un botón.'
                : 'Si no lo marcas, el producto se vende normal y no se muestran botones de calidad.'}
            </small>
            {qualitiesOn && (
              <div className="pf-tabs" role="tablist" aria-label="Calidad que estás editando">
                {['ESTANDAR', 'PREMIUM'].map((key) => (
                  <button
                    type="button"
                    key={key}
                    role="tab"
                    aria-selected={tab === key}
                    className={`pf-tab ${tab === key ? 'on' : ''} ${fieldErrors[key] ? 'has-error' : ''}`}
                    onClick={() => setTab(key)}
                  >
                    {QUALITY_LABEL[key]}
                    {fieldErrors[key] && <span aria-label="tiene errores"> •</span>}
                  </button>
                ))}
                {tab === 'PREMIUM' && (
                  <button type="button" className="pf-link pf-copy" onClick={copyStandardToPremium}>
                    Copiar datos del Estándar
                  </button>
                )}
              </div>
            )}
          </section>

          <EditionPanel
            {...panelProps}
            idPrefix="std"
            hidden={qualitiesOn && tab !== 'ESTANDAR'}
            ed={editions.ESTANDAR}
            patch={patchEdition('ESTANDAR')}
            errors={fieldErrors.ESTANDAR}
            showSpecs={qualitiesOn}
            specsPlaceholder="Ej. Algodón 160 g, estampado en vinilo"
            productId={isEdit ? product.id : undefined}
            images={product?.images || NO_IMAGES}
            onImagesChange={setUploadsOf('ESTANDAR')}
          />
          {qualitiesOn && (
            <EditionPanel
              {...panelProps}
              idPrefix="prem"
              hidden={tab !== 'PREMIUM'}
              ed={editions.PREMIUM}
              patch={patchEdition('PREMIUM')}
              errors={fieldErrors.PREMIUM}
              showSpecs
              specsPlaceholder="Ej. Algodón peinado 220 g, estampado DTF, costuras reforzadas"
              productId={premium?.id}
              images={premium?.images || NO_IMAGES}
              onImagesChange={setUploadsOf('PREMIUM')}
            />
          )}
        </div>

        <footer className="pf-footer">
          {qualitiesOn && <span className="pf-summary">Editando: {QUALITY_LABEL[tab]}</span>}
          <button type="button" className="pf-btn secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="pf-btn primary" disabled={busy}>
            {busy ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Crear producto'}
          </button>
        </footer>
      </form>

      <style>{`
        .pf-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 1000; display: flex; align-items: flex-start; justify-content: center; padding: 1.5rem 0.75rem; overflow-y: auto; }
        .pf-modal { background: #fff; border-radius: 14px; width: 100%; max-width: 860px; display: flex; flex-direction: column; max-height: calc(100dvh - 3rem); }
        .pf-header { display: flex; justify-content: space-between; align-items: center; padding: 1rem 1.25rem; border-bottom: 1px solid #eee; }
        .pf-header h2 { font-size: 1.1rem; margin: 0; }
        .pf-close { background: none; border: none; font-size: 1.6rem; cursor: pointer; line-height: 1; }
        .pf-body { padding: 1.25rem; overflow-y: auto; display: flex; flex-direction: column; gap: 1.25rem; }
        .pf-footer { display: flex; gap: 0.6rem; justify-content: flex-end; align-items: center; padding: 0.85rem 1.25rem; border-top: 1px solid #eee; background: #fafafa; border-radius: 0 0 14px 14px; }
        .pf-summary { margin-right: auto; font-size: 0.8rem; color: #555; }
        .pf-section { display: flex; flex-direction: column; gap: 0.75rem; padding-bottom: 1.25rem; border-bottom: 1px solid #f1f1f1; }
        .pf-section:last-child { border-bottom: none; }
        .pf-section h3 { font-size: 0.72rem; text-transform: uppercase; letter-spacing: .08em; color: #888; margin: 0; }
        .pf-field { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.85rem; flex: 1; min-width: 0; }
        .pf-field > span { font-weight: 500; }
        .pf-field input, .pf-field textarea, .pf-field select { padding: 0.55rem 0.7rem; border: 1px solid #ddd; border-radius: 7px; font: inherit; font-size: 0.9rem; min-width: 0; }
        .pf-check { display: flex; align-items: center; gap: 0.4rem; font-size: 0.82rem; }
        .pf-check input { padding: 0; }
        .pf-hint { color: #888; font-size: 0.75rem; }
        .pf-edition { display: flex; flex-direction: column; gap: 1.25rem; }
        .pf-edition[hidden] { display: none; }
        .pf-tabs { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
        .pf-tab { padding: 0.5rem 1.1rem; border: 1.5px solid #e5e5e5; background: #fff; border-radius: 999px; cursor: pointer; font-size: 0.85rem; font-weight: 500; }
        .pf-tab.on { background: #111; color: #fff; border-color: #111; }
        .pf-tab.has-error { border-color: #ef4444; }
        .pf-tab.has-error.on { background: #b91c1c; border-color: #b91c1c; }
        .pf-copy { margin-left: auto; }
        .pf-field small { color: #888; font-size: 0.72rem; }
        .pf-field em { color: #b91c1c; font-size: 0.75rem; font-style: normal; }
        .pf-field.invalid input, .pf-field.invalid select { border-color: #ef4444; }
        .pf-narrow { max-width: 260px; }
        .pf-row { display: flex; gap: 0.75rem; flex-wrap: wrap; }
        .pf-row > * { flex: 1 1 220px; }
        .pf-inline { display: flex; gap: 0.4rem; align-items: center; }
        .pf-inline select, .pf-inline input { flex: 1; min-width: 0; }
        .pf-link { background: none; border: none; color: #2563eb; cursor: pointer; font-size: 0.8rem; white-space: nowrap; padding: 0.25rem; }
        .pf-small { padding: 0.45rem 0.7rem; border: 1px solid #111; background: #111; color: #fff; border-radius: 6px; cursor: pointer; font-size: 0.78rem; }
        .pf-checks { display: flex; gap: 1.25rem; flex-wrap: wrap; font-size: 0.85rem; }
        .pf-checks label { display: flex; align-items: center; gap: 0.4rem; cursor: pointer; }
        .pf-mode { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
        .pf-mode label { border: 1.5px solid #e5e5e5; border-radius: 10px; padding: 0.7rem; display: flex; flex-direction: column; gap: 0.15rem; cursor: pointer; font-size: 0.85rem; }
        .pf-mode label.on { border-color: #111; background: #fafafa; }
        .pf-mode input { position: absolute; opacity: 0; pointer-events: none; }
        .pf-mode small { color: #777; font-size: 0.74rem; }
        .pf-subsection { display: flex; flex-direction: column; gap: 0.45rem; }
        .pf-subhead { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; font-size: 0.85rem; font-weight: 500; }
        .pf-subhead small { color: #888; font-weight: 400; }
        .pf-filter { padding: 0.35rem 0.55rem; border: 1px solid #ddd; border-radius: 6px; font-size: 0.8rem; width: 160px; }
        .pf-colors { display: flex; flex-wrap: wrap; gap: 0.35rem; max-height: 180px; overflow-y: auto; padding: 2px; }
        .pf-color { border: 1.5px solid #e5e5e5; background: #fff; border-radius: 999px; padding: 0.3rem 0.65rem; cursor: pointer; font-size: 0.78rem; }
        .pf-color.on { border-color: #111; background: #111; color: #fff; }
        .pf-color.add { border-style: dashed; color: #555; }
        .pf-newcolor { display: inline-flex; gap: 0.35rem; align-items: center; flex-wrap: wrap; }
        .pf-newcolor input[type=color] { width: 36px; height: 32px; padding: 0; border: 1px solid #ddd; border-radius: 6px; }
        .pf-newcolor input:not([type=color]) { padding: 0.4rem 0.55rem; border: 1px solid #ddd; border-radius: 6px; font-size: 0.8rem; width: 170px; }
        .pf-scale { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
        .pf-scale-label { font-size: 0.75rem; color: #666; min-width: 190px; }
        .pf-sizes { display: flex; gap: 0.3rem; flex-wrap: wrap; }
        .pf-size { min-width: 42px; padding: 0.35rem 0.6rem; border: 1.5px solid #e5e5e5; background: #fff; border-radius: 6px; cursor: pointer; font-size: 0.8rem; }
        .pf-size.on { background: #111; color: #fff; border-color: #111; }
        .pf-error { background: #fee2e2; color: #991b1b; padding: 0.7rem 0.9rem; border-radius: 8px; font-size: 0.85rem; }
        .pf-inline-error { color: #b91c1c; font-size: 0.8rem; margin: 0; }
        .pf-btn { padding: 0.6rem 1.1rem; border-radius: 8px; font-size: 0.875rem; cursor: pointer; border: 1px solid transparent; }
        .pf-btn.primary { background: #111; color: #fff; }
        .pf-btn.secondary { background: #fff; border-color: #ddd; }
        .pf-btn:disabled { opacity: .55; cursor: not-allowed; }
        @media (max-width: 600px) {
          .pf-mode { grid-template-columns: 1fr; }
          .pf-backdrop { padding: 0; }
          .pf-modal { border-radius: 0; max-height: 100dvh; min-height: 100dvh; }
          .pf-footer { border-radius: 0; }
          .pf-scale-label { min-width: 0; width: 100%; }
        }
      `}</style>
    </div>
  )
}
