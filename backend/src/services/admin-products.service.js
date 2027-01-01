import { prisma } from '../config/prisma.js'
import { generateSlug } from '../utils/slug.utils.js'
import { cleanupTempFiles } from '../middleware/upload.middleware.js'
import { parseImageUrls, importRemoteImages, uploadProductFiles, destroyImages } from '../utils/cloudinary.utils.js'
import { logger } from '../config/logger.js'
import { finalPrice } from './tax.service.js'
import { getCurrentRate } from './tax-settings.service.js'

const log = logger.child({ component: 'admin-products' })

/**
 * Guardar un producto hace una consulta por variante, talla y gemelo Premium, y cada una es un
 * viaje a Neon. Con muchas variantes se pasaba de los 5 s que Prisma da por defecto a una
 * transacción interactiva, que se cerraba a medias («Transaction not found») y devolvía 500.
 */
const PRODUCT_TX = { maxWait: 10_000, timeout: 30_000 }

/**
 * Build a Prisma `where` clause for filtering products in the admin list.
 * All params are already validated by the route validators.
 */
const buildListWhere = ({ search, category, isActive, lowStock }) => {
  // Los gemelos Premium se editan desde su producto Estándar: no salen en la lista.
  const where = { qualityParentId: null }
  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
    ]
  }
  if (category) where.category = { slug: category }
  if (isActive !== undefined) where.isActive = isActive === 'true' || isActive === true

  // lowStock: usamos un threshold fijo (5) como filtro SQL rápido en la lista.
  // El listado detallado de variantes bajas se hace vía /admin/products/low-stock
  // que sí respeta el threshold por variante.
  if (lowStock === 'true' || lowStock === true) {
    const low = [{ variants: { some: { stock: { lte: 5 } } } }, { variants: { none: {} }, stock: { lte: 5 } }]
    where.AND = [...(where.AND || []), { OR: low }]
  }

  return where
}

// Costo de la prenda (opcional): vacío → null (sin costo definido).
const parseCostPrice = (v) => {
  if (v === undefined) return undefined
  if (v === null || String(v).trim() === '') return null
  return Math.round(parseFloat(v) * 100) / 100
}

export const listProducts = async ({ page = 1, limit = 20, ...filters } = {}) => {
  const where = buildListWhere(filters)
  const skip = (page - 1) * limit

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: Number(limit),
      orderBy: { createdAt: 'desc' },
      omit: { costPrice: false }, // oculto por defecto (config/prisma.js); el admin lo ve
      include: {
        category: { select: { id: true, name: true, slug: true } },
        collection: { select: { id: true, name: true, slug: true } },
        images: { where: { isMain: true }, take: 1 },
        availableSizes: { include: { size: true } },
        _count: { select: { variants: true, images: true } },
        variants: {
          select: { stock: true, lowStockThreshold: true },
        },
      },
    }),
    prisma.product.count({ where }),
  ])

  // Para cada producto computar totalStock y si tiene variantes con stock bajo.
  const enriched = products.map((p) => {
    // Con variantes el stock real es la suma de variantes; sin variantes es el del producto.
    const hasVariants = p.variants.length > 0
    const totalStock = hasVariants ? p.variants.reduce((sum, v) => sum + v.stock, 0) : p.stock
    const lowStockCount = hasVariants
      ? p.variants.filter((v) => v.stock <= (v.lowStockThreshold ?? p.lowStockThreshold)).length
      : p.stock <= p.lowStockThreshold
        ? 1
        : 0
    return {
      ...p,
      totalStock,
      lowStockCount,
      variants: undefined,
    }
  })

  return {
    products: enriched,
    total,
    page: Number(page),
    totalPages: Math.ceil(total / limit),
  }
}

export const getProductById = async (id) => {
  const product = await prisma.product.findUnique({
    where: { id },
    omit: { costPrice: false }, // oculto por defecto (config/prisma.js); el admin lo ve
    include: {
      category: true,
      collection: true,
      images: { orderBy: { order: 'asc' } },
      variants: { orderBy: [{ color: 'asc' }, { size: 'asc' }] },
      availableSizes: { include: { size: true } },
      discounts: { where: { discount: { isActive: true } }, include: { discount: true } },
      qualityOptions: {
        where: { quality: 'PREMIUM' },
        take: 1,
        omit: { costPrice: false },
        include: {
          images: { orderBy: { order: 'asc' } },
          variants: { orderBy: [{ color: 'asc' }, { size: 'asc' }] },
          availableSizes: { include: { size: true } },
        },
      },
    },
  })
  if (!product) {
    const err = new Error('Producto no encontrado')
    err.status = 404
    throw err
  }
  const { qualityOptions = [], ...rest } = product
  // premium: el gemelo (activo solo si el producto tiene calidades).
  return { ...rest, premium: product.quality === 'ESTANDAR' ? qualityOptions[0] || null : null }
}

export const listLowStock = async ({ limit = 20 } = {}) => {
  // Devuelve productos que tienen al menos una variante con stock <= threshold,
  // junto con el detalle de qué variantes están bajas.
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      variants: {
        some: {
          stock: { lte: 5 }, // crude — refinamos en JS con el threshold real
        },
      },
    },
    include: {
      category: { select: { name: true, slug: true } },
      images: { where: { isMain: true }, take: 1 },
      variants: {
        where: { stock: { lte: 5 } },
        orderBy: [{ size: 'asc' }, { color: 'asc' }],
      },
    },
    take: Number(limit),
  })

  return products
    .map((p) => ({
      ...p,
      lowStockVariants: p.variants.filter((v) => v.stock <= (v.lowStockThreshold ?? p.lowStockThreshold ?? 5)),
    }))
    .filter((p) => p.lowStockVariants.length > 0)
}

const httpError = (status, message) => Object.assign(new Error(message), { status })

const parseJsonArray = (value, field) => {
  if (value === undefined || value === null || value === '') return []
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed)) throw new Error(`${field} debe ser array`)
    return parsed
  } catch (e) {
    throw httpError(400, `${field} inválido: ${e.message}`)
  }
}

const toBool = (v) => v === true || v === 'true'

const normalizeVariant = (v, rate) => {
  const hasBase = v.basePrice !== undefined && v.basePrice !== null && v.basePrice !== ''
  const basePrice = hasBase ? Math.round(parseFloat(v.basePrice) * 100) / 100 : null
  return {
    size: v.size ? String(v.size).trim() : null,
    color: v.color ? String(v.color).trim() : null,
    colorHex: v.colorHex || null,
    sku: v.sku ? String(v.sku).trim() : null,
    stock: Math.max(0, parseInt(v.stock) || 0),
    lowStockThreshold:
      v.lowStockThreshold !== undefined && v.lowStockThreshold !== null && v.lowStockThreshold !== ''
        ? parseInt(v.lowStockThreshold)
        : null,
    basePrice,
    price: basePrice === null ? null : finalPrice(basePrice, rate),
  }
}

/** La tasa guardada debe ser numérica: nunca se calcula ni se escribe NaN. */
const assertTasaGuardada = (value) => {
  const n = Number(value)
  if (value === null || value === undefined || !Number.isFinite(n)) {
    throw httpError(500, 'La tasa de IVA guardada del producto no es válida; corrígela antes de continuar')
  }
  return n
}

const parseTaxRate = (value) => (value === undefined || value === null || value === '' ? undefined : Number(value))

/** Genera un slug libre: "camiseta", "camiseta-2", "camiseta-3"… */
const uniqueSlug = async (db, name, excludeId) => {
  const base = generateSlug(name) || 'producto'
  let candidate = base
  for (let i = 2; i < 200; i++) {
    const clash = await db.product.findUnique({ where: { slug: candidate }, select: { id: true } })
    if (!clash || clash.id === excludeId) return candidate
    candidate = `${base}-${i}`
  }
  return `${base}-${Date.now().toString(36)}`
}

const resolveCategoryId = async (data) => {
  if (data.categoryId) {
    const cat = await prisma.category.findUnique({ where: { id: data.categoryId }, select: { id: true } })
    if (!cat) throw httpError(400, 'La categoría no existe')
    return cat.id
  }
  if (data.categorySlug) {
    const cat = await prisma.category.findUnique({ where: { slug: data.categorySlug }, select: { id: true } })
    if (!cat) throw httpError(400, 'La categoría no existe')
    return cat.id
  }
  return null
}

// collectionId: undefined → no se toca; '' o null → sin colección; id → debe existir.
const resolveCollectionId = async (data) => {
  if (data.collectionId === undefined) return undefined
  if (data.collectionId === null || String(data.collectionId).trim() === '') return null
  const col = await prisma.collection.findUnique({ where: { id: String(data.collectionId) }, select: { id: true } })
  if (!col) throw httpError(400, 'La colección no existe')
  return col.id
}

/**
 * Calidades (JSON en `qualities`):
 *   undefined                 → no se tocan
 *   { enabled: false }        → el producto queda sin calidades (el Premium se archiva)
 *   { enabled: true, standardSpecs, premium: { basePrice, costPrice?, specs, description, stock,
 *     lowStockThreshold?, sizeIds?, variants } }
 * Cada calidad es independiente salvo nombre, categoría, colección, género, IVA y visibilidad.
 */
const parseQualities = (value, rate) => {
  if (value === undefined) return undefined
  let q
  try {
    q = typeof value === 'string' ? JSON.parse(value) : value
  } catch {
    throw httpError(400, 'qualities inválido')
  }
  if (!q || typeof q !== 'object' || !q.enabled) return { enabled: false }
  const pr = q.premium || {}
  const basePrice = Math.round(parseFloat(pr.basePrice) * 100) / 100
  if (!Number.isFinite(basePrice) || basePrice <= 0) throw httpError(400, 'Escribe el precio de la calidad Premium')
  return {
    enabled: true,
    standardSpecs: String(q.standardSpecs || '').trim(),
    premium: {
      basePrice,
      costPrice: parseCostPrice(pr.costPrice),
      specs: String(pr.specs || '').trim(),
      description: String(pr.description || '').trim(),
      stock: Math.max(0, parseInt(pr.stock) || 0),
      lowStockThreshold:
        pr.lowStockThreshold !== undefined && pr.lowStockThreshold !== null && pr.lowStockThreshold !== ''
          ? Math.max(0, parseInt(pr.lowStockThreshold) || 0)
          : undefined,
      sizeIds: pr.sizeIds !== undefined ? parseJsonArray(pr.sizeIds, 'premium.sizeIds').map(String) : undefined,
      variants: parseJsonArray(pr.variants, 'premium.variants').map((v) => normalizeVariant(v, rate)),
    },
  }
}

const premiumName = (name) => `${name} (Premium)`

/** El gemelo Premium de un producto (activo o archivado), o null. */
const findPremium = (db, parentId) =>
  db.product.findFirst({ where: { qualityParentId: parentId, quality: 'PREMIUM' }, select: { id: true } })

/**
 * Crea o actualiza el gemelo Premium con los datos compartidos del Estándar (`parent`, ya guardado:
 * nombre, categoría, colección, género, IVA, visibilidad) y los propios de la calidad (descripción,
 * precio, costo, stock, tallas, colores). Sus fotos son propias y se gestionan con su id.
 * Va dentro de la transacción del Estándar.
 */
const upsertPremium = async (tx, parent, premium) => {
  const shared = {
    name: premiumName(parent.name),
    description: premium.description,
    categoryId: parent.categoryId,
    collectionId: parent.collectionId,
    gender: parent.gender,
    taxRate: parent.taxRate,
    isActive: parent.isActive,
    isFeatured: false,
    quality: 'PREMIUM',
    qualitySpecs: premium.specs,
    qualityParentId: parent.id,
    basePrice: premium.basePrice,
    price: finalPrice(premium.basePrice, Number(parent.taxRate)),
    stock: premium.stock,
  }
  if (premium.costPrice !== undefined) shared.costPrice = premium.costPrice
  if (premium.lowStockThreshold !== undefined) shared.lowStockThreshold = premium.lowStockThreshold
  const existing = await findPremium(tx, parent.id)
  let childId
  if (existing) {
    childId = existing.id
    const slug = await uniqueSlug(tx, `${parent.name} premium`, childId)
    await tx.product.update({ where: { id: childId }, data: { ...shared, slug } })
  } else {
    const slug = await uniqueSlug(tx, `${parent.name} premium`)
    const child = await tx.product.create({ data: { ...shared, slug } })
    childId = child.id
  }
  await syncVariants(tx, childId, premium.variants)
  if (premium.sizeIds !== undefined) {
    await tx.productAvailableSize.deleteMany({ where: { productId: childId } })
    if (premium.sizeIds.length) {
      await tx.productAvailableSize.createMany({
        data: premium.sizeIds.map((sizeId) => ({ productId: childId, sizeId })),
      })
    }
  }
  return childId
}

/**
 * Sin cambios de calidades, el gemelo sigue al Estándar en lo compartido (nombre, categoría,
 * colección, género, visibilidad, IVA). Si cambió el IVA, recalcula sus precios.
 */
const syncPremiumShared = async (tx, parent, rateChanged) => {
  const existing = await findPremium(tx, parent.id)
  if (!existing) return
  const data = {
    name: premiumName(parent.name),
    categoryId: parent.categoryId,
    collectionId: parent.collectionId,
    gender: parent.gender,
    // Un Estándar sin calidades deja su gemelo archivado.
    isActive: parent.quality === 'ESTANDAR' ? parent.isActive : false,
  }
  if (rateChanged) {
    const child = await tx.product.findUnique({ where: { id: existing.id }, select: { basePrice: true } })
    data.taxRate = parent.taxRate
    data.price = finalPrice(Number(child.basePrice), Number(parent.taxRate))
    const own = await tx.productVariant.findMany({ where: { productId: existing.id, basePrice: { not: null } } })
    for (const v of own) {
      await tx.productVariant.update({
        where: { id: v.id },
        data: { price: finalPrice(Number(v.basePrice), Number(parent.taxRate)) },
      })
    }
  }
  if (parent.name) data.slug = await uniqueSlug(tx, `${parent.name} premium`, existing.id)
  await tx.product.update({ where: { id: existing.id }, data })
}

/**
 * Borra de Cloudinary solo las fotos que ya ninguna fila usa: los Premium creados antes de que
 * cada calidad tuviera sus fotos comparten publicId con su Estándar.
 */
const destroyUnreferencedImages = async (publicIds) => {
  const ids = [...new Set(publicIds.filter(Boolean))]
  if (!ids.length) return
  const still = await prisma.productImage.findMany({ where: { publicId: { in: ids } }, select: { publicId: true } })
  const used = new Set(still.map((r) => r.publicId))
  await destroyImages(ids.filter((id) => !used.has(id)))
}

/**
 * Crea un producto con imágenes y variantes.
 * Acepta (multipart/form-data):
 *   - images[]: archivos JPG/PNG/WEBP (se suben a Cloudinary)
 *   - imageUrls: JSON o lista separada por comas/saltos de línea con URLs https (Cloudinary las descarga y aloja)
 *   - variants: JSON [{ size, color, colorHex?, stock, sku?, lowStockThreshold?, basePrice? }]
 *   - sizeIds: JSON [id de Size]
 *   - name, description, basePrice (sin IVA), taxRate?, stock, lowStockThreshold, categoryId|categorySlug, isFeatured, isActive
 */
export const createProduct = async (data, files = []) => {
  const categoryId = await resolveCategoryId(data)
  if (!categoryId) {
    await cleanupTempFiles(files)
    throw httpError(400, 'La categoría es requerida')
  }

  let taxRate
  try {
    taxRate = assertTasaGuardada(parseTaxRate(data.taxRate) ?? (await getCurrentRate(prisma)))
  } catch (err) {
    await cleanupTempFiles(files)
    throw err
  }
  const basePrice = Math.round(parseFloat(data.basePrice) * 100) / 100

  let variants, sizeIds, urlImages, collectionId, qualities
  try {
    variants = parseJsonArray(data.variants, 'variants').map((v) => normalizeVariant(v, taxRate))
    sizeIds = parseJsonArray(data.sizeIds, 'sizeIds')
    urlImages = parseImageUrls(data.imageUrls)
    collectionId = await resolveCollectionId(data)
    qualities = parseQualities(data.qualities, taxRate)
  } catch (err) {
    await cleanupTempFiles(files)
    throw err
  }

  // 1) Subir archivos a Cloudinary ANTES de abrir la transacción.
  const uploaded = await uploadProductFiles(files)
  let imported
  try {
    imported = await importRemoteImages(urlImages)
  } catch (err) {
    await destroyImages(uploaded.map((u) => u.publicId))
    throw err
  }
  const images = [...uploaded, ...imported.images]

  try {
    const product = await prisma.$transaction(async (tx) => {
      const slug = await uniqueSlug(tx, data.name)
      const created = await tx.product.create({
        data: {
          name: data.name,
          slug,
          description: data.description || '',
          basePrice,
          taxRate,
          price: finalPrice(basePrice, taxRate),
          costPrice: parseCostPrice(data.costPrice) ?? null,
          stock: Math.max(0, parseInt(data.stock) || 0),
          lowStockThreshold:
            data.lowStockThreshold !== undefined && data.lowStockThreshold !== ''
              ? parseInt(data.lowStockThreshold)
              : 5,
          isFeatured: toBool(data.isFeatured),
          isActive: data.isActive === undefined ? true : toBool(data.isActive),
          categoryId,
          collectionId: collectionId ?? null,
          gender: data.gender || null,
          quality: qualities?.enabled ? 'ESTANDAR' : null,
          qualitySpecs: qualities?.enabled ? qualities.standardSpecs : null,
          variants: variants.length ? { create: variants } : undefined,
          availableSizes: sizeIds.length ? { create: sizeIds.map((sizeId) => ({ sizeId })) } : undefined,
          images: images.length
            ? {
                create: images.map((img, idx) => ({
                  url: img.url,
                  publicId: img.publicId,
                  isMain: idx === 0,
                  order: idx,
                  alt: data.name,
                })),
              }
            : undefined,
        },
      })
      if (qualities?.enabled) {
        await upsertPremium(tx, created, qualities.premium)
      }
      return created
    }, PRODUCT_TX)
    log.info(
      { productId: product.id, images: images.length, variants: variants.length, premium: Boolean(qualities?.enabled) },
      'product.created',
    )
    return getProductById(product.id)
  } catch (err) {
    // Si la BD falla, no dejar imágenes huérfanas en Cloudinary.
    await destroyImages([...uploaded.map((u) => u.publicId), ...imported.uploadedIds])
    throw err
  }
}

export const updateProduct = async (id, data, files = []) => {
  const existing = await prisma.product.findUnique({ where: { id } })
  if (!existing) {
    await cleanupTempFiles(files)
    throw httpError(404, 'Producto no encontrado')
  }

  let tasaGuardada
  try {
    tasaGuardada = assertTasaGuardada(existing.taxRate)
  } catch (err) {
    await cleanupTempFiles(files)
    throw err
  }
  const taxRate = parseTaxRate(data.taxRate) ?? tasaGuardada
  const rateChanged = taxRate !== tasaGuardada

  let categoryId, variants, sizeIds, urlImages, collectionId, qualities
  try {
    categoryId = await resolveCategoryId(data)
    collectionId = await resolveCollectionId(data)
    qualities = parseQualities(data.qualities, taxRate)
    variants =
      data.variants !== undefined
        ? parseJsonArray(data.variants, 'variants').map((v) => normalizeVariant(v, taxRate))
        : undefined
    sizeIds = data.sizeIds !== undefined ? parseJsonArray(data.sizeIds, 'sizeIds') : undefined
    urlImages = parseImageUrls(data.imageUrls)
  } catch (err) {
    await cleanupTempFiles(files)
    throw err
  }

  const uploaded = await uploadProductFiles(files)
  let imported
  try {
    imported = await importRemoteImages(urlImages)
  } catch (err) {
    await destroyImages(uploaded.map((u) => u.publicId))
    throw err
  }
  const newImages = [...uploaded, ...imported.images]

  try {
    await prisma.$transaction(async (tx) => {
      const updateData = {}
      if (data.name && data.name !== existing.name) {
        updateData.name = data.name
        updateData.slug = await uniqueSlug(tx, data.name, id)
      }
      if (data.description !== undefined) updateData.description = data.description
      if (data.basePrice !== undefined) {
        const base = Math.round(parseFloat(data.basePrice) * 100) / 100
        updateData.basePrice = base
        updateData.price = finalPrice(base, taxRate)
      } else if (rateChanged) {
        updateData.price = finalPrice(Number(existing.basePrice), taxRate)
      }
      if (rateChanged) updateData.taxRate = taxRate
      if (data.costPrice !== undefined) updateData.costPrice = parseCostPrice(data.costPrice)
      if (data.stock !== undefined) updateData.stock = Math.max(0, parseInt(data.stock) || 0)
      if (data.lowStockThreshold !== undefined && data.lowStockThreshold !== '')
        updateData.lowStockThreshold = parseInt(data.lowStockThreshold)
      if (data.isFeatured !== undefined) updateData.isFeatured = toBool(data.isFeatured)
      if (data.isActive !== undefined) updateData.isActive = toBool(data.isActive)
      if (categoryId) updateData.categoryId = categoryId
      if (collectionId !== undefined) updateData.collectionId = collectionId
      if (data.gender !== undefined) updateData.gender = data.gender || null
      if (qualities !== undefined) {
        updateData.quality = qualities.enabled ? 'ESTANDAR' : null
        updateData.qualitySpecs = qualities.enabled ? qualities.standardSpecs : null
      }

      const saved = await tx.product.update({ where: { id }, data: updateData })

      if (rateChanged && variants === undefined) {
        const own = await tx.productVariant.findMany({ where: { productId: id, basePrice: { not: null } } })
        for (const v of own) {
          await tx.productVariant.update({
            where: { id: v.id },
            data: { price: finalPrice(Number(v.basePrice), taxRate) },
          })
        }
      }

      if (variants !== undefined) await syncVariants(tx, id, variants)

      if (sizeIds !== undefined) {
        await tx.productAvailableSize.deleteMany({ where: { productId: id } })
        if (sizeIds.length) {
          await tx.productAvailableSize.createMany({ data: sizeIds.map((sizeId) => ({ productId: id, sizeId })) })
        }
      }

      if (qualities?.enabled) await upsertPremium(tx, saved, qualities.premium)
      else await syncPremiumShared(tx, saved, rateChanged)

      if (newImages.length) {
        const agg = await tx.productImage.aggregate({ where: { productId: id }, _max: { order: true }, _count: true })
        const start = (agg._max.order ?? -1) + 1
        const hasImages = agg._count > 0
        await tx.productImage.createMany({
          data: newImages.map((img, idx) => ({
            productId: id,
            url: img.url,
            publicId: img.publicId,
            alt: data.name || existing.name,
            order: start + idx,
            isMain: !hasImages && idx === 0,
          })),
        })
      }
    }, PRODUCT_TX)
  } catch (err) {
    await destroyImages([...uploaded.map((u) => u.publicId), ...imported.uploadedIds])
    throw err
  }

  return getProductById(id)
}

/**
 * Sincroniza variantes con la matriz enviada: actualiza las existentes por
 * (talla, color), crea las nuevas y borra las que ya no vienen — excepto las
 * que tienen pedidos vinculados (en ese caso sólo se deja su stock en 0 para
 * no romper el historial).
 */
const syncVariants = async (tx, productId, variants) => {
  const existing = await tx.productVariant.findMany({
    where: { productId },
    include: { _count: { select: { orderItems: true } } },
  })
  const key = (v) => `${v.size ?? ''}::${v.color ?? ''}`
  const incoming = new Map(variants.map((v) => [key(v), v]))

  for (const ex of existing) {
    const next = incoming.get(key(ex))
    if (next) {
      await tx.productVariant.update({ where: { id: ex.id }, data: next })
      incoming.delete(key(ex))
    } else if (ex._count.orderItems > 0) {
      await tx.productVariant.update({ where: { id: ex.id }, data: { stock: 0 } })
    } else {
      await tx.productVariant.delete({ where: { id: ex.id } })
    }
  }
  for (const v of incoming.values()) {
    await tx.productVariant.create({ data: { ...v, productId } })
  }
}

/** Agrega imágenes (archivos y/o URLs de Cloudinary) a un producto existente. */
export const addProductImages = async (id, { imageUrls } = {}, files = []) => {
  return updateProduct(id, { imageUrls }, files)
}

/**
 * Elimina un producto.
 *  - Por defecto lo ARCHIVA (isActive=false): deja de verse en la tienda pero
 *    conserva imágenes e historial (los pedidos antiguos lo siguen mostrando).
 *  - hard=true lo borra definitivamente junto con sus imágenes de Cloudinary,
 *    sólo si nunca se ha vendido.
 */
export const deleteProduct = async (id, { hard = false } = {}) => {
  const product = await prisma.product.findUnique({
    where: { id },
    include: { images: true, _count: { select: { orderItems: true } } },
  })
  if (!product) throw httpError(404, 'Producto no encontrado')

  // El gemelo Premium sigue al Estándar: se archiva o se borra con él.
  const premium = await prisma.product.findFirst({
    where: { qualityParentId: id, quality: 'PREMIUM' },
    select: { id: true, images: { select: { publicId: true } }, _count: { select: { orderItems: true } } },
  })

  if (!hard) {
    await prisma.product.update({ where: { id }, data: { isActive: false } })
    if (premium) await prisma.product.update({ where: { id: premium.id }, data: { isActive: false } })
    log.info({ productId: id }, 'product.archived')
    return { id, archived: true }
  }

  const sold = product._count.orderItems + (premium?._count.orderItems || 0)
  if (sold > 0) {
    throw httpError(
      409,
      `No se puede eliminar definitivamente: tiene ${sold} venta(s) registradas. Archívalo en su lugar.`,
    )
  }

  const ids = [id, premium?.id].filter(Boolean)
  await prisma.$transaction([
    prisma.cartItem.deleteMany({ where: { productId: { in: ids } } }),
    ...(premium ? [prisma.product.delete({ where: { id: premium.id } })] : []),
    prisma.product.delete({ where: { id } }),
  ])
  await destroyUnreferencedImages([...product.images, ...(premium?.images || [])].map((img) => img.publicId))
  log.info({ productId: id }, 'product.deleted')
  return { id, deleted: true }
}

/** Reactiva un producto archivado. */
export const restoreProduct = async (id) => {
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true, quality: true } })
  if (!product) throw httpError(404, 'Producto no encontrado')
  await prisma.product.update({ where: { id }, data: { isActive: true } })
  if (product.quality === 'ESTANDAR') {
    await prisma.product.updateMany({ where: { qualityParentId: id, quality: 'PREMIUM' }, data: { isActive: true } })
  }
  return getProductById(id)
}

/**
 * Elimina UNA imagen del producto y la borra de Cloudinary.
 */
export const deleteProductImage = async (productId, imageId) => {
  const image = await prisma.productImage.findFirst({
    where: { id: imageId, productId },
  })
  if (!image) throw httpError(404, 'Imagen no encontrada')

  await prisma.productImage.delete({ where: { id: imageId } })
  await destroyUnreferencedImages([image.publicId])

  // Si era la imagen principal, marcar la siguiente como principal
  if (image.isMain) {
    const next = await prisma.productImage.findFirst({
      where: { productId },
      orderBy: { order: 'asc' },
    })
    if (next) {
      await prisma.productImage.update({
        where: { id: next.id },
        data: { isMain: true },
      })
    }
  }

  return { deleted: true, imageId }
}

/**
 * Marca una imagen como principal (desmarca las demás del mismo producto).
 */
export const setMainImage = async (productId, imageId) => {
  const image = await prisma.productImage.findFirst({
    where: { id: imageId, productId },
  })
  if (!image) {
    const err = new Error('Imagen no encontrada')
    err.status = 404
    throw err
  }

  await prisma.$transaction([
    prisma.productImage.updateMany({
      where: { productId },
      data: { isMain: false },
    }),
    prisma.productImage.update({
      where: { id: imageId },
      data: { isMain: true },
    }),
  ])

  return getProductById(productId)
}

/**
 * PATCH /admin/products/:id/variants — reemplaza la matriz de variantes.
 * Usa la misma sincronización que updateProduct (conserva variantes con
 * pedidos, dejando su stock en 0 si ya no vienen).
 */
export const upsertVariants = async (productId, variantsInput) => {
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true, taxRate: true } })
  if (!product) throw httpError(404, 'Producto no encontrado')

  const variants = parseJsonArray(variantsInput, 'variants').map((v) =>
    normalizeVariant(v, assertTasaGuardada(product.taxRate)),
  )
  await prisma.$transaction((tx) => syncVariants(tx, productId, variants), PRODUCT_TX)
  return getProductById(productId)
}
