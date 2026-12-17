import { prisma } from '../config/prisma.js'
import { applyProductDiscounts } from './pricing.service.js'

// Precio final con el mejor descuento de producto vigente (el mismo cálculo
// que se usa al crear la orden).
const withFinalPrice = (product) => ({
  ...product,
  finalPrice: applyProductDiscounts(parseFloat(product.price), product.discounts || []),
})

export const getProducts = async ({
  page = 1,
  limit = 12,
  category,
  collection,
  gender,
  minPrice,
  maxPrice,
  size,
  color,
  search,
  featured,
}) => {
  page = Math.max(1, Number.parseInt(page, 10) || 1)
  limit = Math.min(48, Math.max(1, Number.parseInt(limit, 10) || 12))
  const skip = (page - 1) * limit

  // Construimos el filtro dinámicamente según los parámetros recibidos.
  // qualityParentId: null → los gemelos Premium no salen como productos aparte.
  const where = { isActive: true, qualityParentId: null }

  if (category) where.category = { slug: category }
  if (collection) where.collection = { slug: String(collection) }
  if (gender === 'HOMBRE' || gender === 'MUJER') where.gender = gender
  if (featured === 'true') where.isFeatured = true
  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
    ]
  }
  if (minPrice || maxPrice) {
    where.price = {}
    if (minPrice) where.price.gte = parseFloat(minPrice)
    if (maxPrice) where.price.lte = parseFloat(maxPrice)
  }
  if (size || color) {
    where.variants = { some: {} }
    if (size) where.variants.some.size = size
    if (color) where.variants.some.color = color
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: Number(limit),
      orderBy: { createdAt: 'desc' },
      include: {
        category: { select: { name: true, slug: true } },
        collection: { select: { name: true, slug: true } },
        images: { where: { isMain: true }, take: 1 },
        variants: { select: { size: true, color: true, stock: true } },
        discounts: {
          where: { discount: { isActive: true } },
          include: { discount: true },
        },
      },
    }),
    prisma.product.count({ where }),
  ])

  return {
    products: products.map(withFinalPrice),
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / limit),
    },
  }
}

const activeDiscounts = { where: { discount: { isActive: true } }, include: { discount: true } }

// Datos de una calidad para la página del producto: descripción, fotos, precio, stock y variantes
// propios. Un Premium sin fotos usa las del Estándar (`fallbackImages`).
const qualityOption = (p, quality, fallbackImages = []) => {
  const withPrice = withFinalPrice(p)
  return {
    quality,
    label: quality === 'PREMIUM' ? 'Premium' : 'Estándar',
    productId: p.id,
    name: p.name,
    specs: p.qualitySpecs || '',
    description: p.description || '',
    images: p.images?.length ? p.images : fallbackImages,
    price: p.price,
    finalPrice: withPrice.finalPrice,
    stock: p.stock,
    variants: p.variants,
  }
}

const detailInclude = {
  category: true,
  collection: { select: { name: true, slug: true } },
  images: { orderBy: { order: 'asc' } },
  variants: true,
  discounts: activeDiscounts,
  qualityOptions: {
    where: { isActive: true, quality: 'PREMIUM' },
    take: 1,
    include: { images: { orderBy: { order: 'asc' } }, variants: true, discounts: activeDiscounts },
  },
}

export const getProductBySlug = async (slug) => {
  let product = await prisma.product.findFirst({ where: { slug, isActive: true }, include: detailInclude })
  let selectedQuality = null
  // El gemelo Premium no tiene página propia: su enlace (p. ej. desde el carrito) abre la del
  // Estándar con Premium ya elegido.
  if (product?.qualityParentId) {
    product = await prisma.product.findFirst({
      where: { id: product.qualityParentId, isActive: true, quality: 'ESTANDAR' },
      include: detailInclude,
    })
    selectedQuality = 'PREMIUM'
  }

  if (!product) {
    const err = new Error('Producto no encontrado')
    err.status = 404
    throw err
  }

  const { qualityOptions = [], ...rest } = product
  const premium = product.quality === 'ESTANDAR' ? qualityOptions[0] : null
  // Sin Premium activo no hay botones de calidad.
  const qualities = premium ? [qualityOption(rest, 'ESTANDAR'), qualityOption(premium, 'PREMIUM', rest.images)] : []

  return { ...withFinalPrice(rest), qualities, selectedQuality: qualities.length ? selectedQuality : null }
}

/**
 * Categorías con `productCount`: productos activos que se ven en la tienda (sin
 * contar los gemelos Premium ocultos). La tienda oculta las que tienen 0.
 */
export const getCategories = async () => {
  const categories = await prisma.category.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { products: { where: { isActive: true, qualityParentId: null } } } } },
  })
  return categories.map(({ _count, ...category }) => ({ ...category, productCount: _count?.products ?? 0 }))
}
