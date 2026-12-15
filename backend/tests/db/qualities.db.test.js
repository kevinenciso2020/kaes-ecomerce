import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

// Calidades Estándar/Premium: el Premium es un producto gemelo oculto con su
// propio precio y stock, que sigue al Estándar (nombre, fotos, visibilidad).

vi.mock('../../src/services/email.service.js', () => ({
  sendOrderConfirmation: vi.fn().mockResolvedValue(true),
  sendOrderCancelled: vi.fn().mockResolvedValue(true),
}))

const { prisma } = await import('../../src/config/prisma.js')
const Admin = await import('../../src/services/admin-products.service.js')
const { getProducts, getProductBySlug } = await import('../../src/services/product.service.js')
const { createGuestOrder } = await import('../../src/services/order.service.js')
const { processPaymentUpdate, PAY } = await import('../../src/services/payment.service.js')
const Collections = await import('../../src/services/collections.service.js')

const TABLES = [
  'payment_events',
  'payments',
  'order_status_logs',
  'order_items',
  'orders',
  'cart_items',
  'product_variants',
  'product_images',
  'products',
  'collections',
  'categories',
]

let category
beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`)
  category = await prisma.category.create({ data: { name: 'Camisetas', slug: 'camisetas' } })
})

afterAll(async () => {
  await prisma.$disconnect()
})

const qualities = (over = {}) =>
  JSON.stringify({
    enabled: true,
    standardSpecs: 'Algodón 160 g',
    premium: {
      basePrice: 120000,
      specs: 'Algodón peinado 220 g\nEstampado DTF',
      stock: 0,
      variants: [
        { size: 'L', color: 'Negro', colorHex: '#000000', stock: 3, basePrice: '' },
        { size: 'XL', color: 'Negro', colorHex: '#000000', stock: 1, basePrice: '' },
      ],
      ...over,
    },
  })

const baseData = (over = {}) => ({
  name: 'Chasing your dreams',
  description: 'Línea 1\nLínea 2',
  basePrice: '80000',
  taxRate: '0',
  categoryId: category.id,
  variants: JSON.stringify([
    { size: 'L', color: 'Negro', colorHex: '#000000', stock: 10, basePrice: '' },
    { size: 'XL', color: 'Negro', colorHex: '#000000', stock: 8, basePrice: '' },
  ]),
  ...over,
})

const premiumOf = (id) => prisma.product.findFirst({ where: { qualityParentId: id }, include: { variants: true } })

describe('Calidades Estándar / Premium', () => {
  it('crear con calidades: el Premium queda oculto, con su precio y su stock', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    expect(std.quality).toBe('ESTANDAR')
    expect(std.qualitySpecs).toBe('Algodón 160 g')
    expect(std.premium).toMatchObject({ quality: 'PREMIUM', name: 'Chasing your dreams (Premium)' })

    const premium = await premiumOf(std.id)
    expect(Number(premium.price)).toBe(120000)
    expect(premium.variants.map((v) => [v.size, v.stock]).sort()).toEqual([
      ['L', 3],
      ['XL', 1],
    ])

    // La tienda lista solo el Estándar…
    const { products } = await getProducts({})
    expect(products.map((p) => p.id)).toEqual([std.id])
    // …el enlace del Premium abre la página del Estándar con Premium elegido…
    const viaPremium = await getProductBySlug(premium.slug)
    expect(viaPremium.id).toBe(std.id)
    expect(viaPremium.selectedQuality).toBe('PREMIUM')
    // …y la página del Estándar trae las dos calidades.
    const page = await getProductBySlug(std.slug)
    expect(page.qualities.map((q) => [q.quality, q.productId, Number(q.finalPrice)])).toEqual([
      ['ESTANDAR', std.id, 80000],
      ['PREMIUM', premium.id, 120000],
    ])
    expect(page.qualities[1].specs).toContain('220 g')
  })

  it('sin calidades no hay botones', async () => {
    const p = await Admin.createProduct(baseData())
    expect(p.quality).toBeNull()
    expect((await getProductBySlug(p.slug)).qualities).toEqual([])
  })

  it('el Premium usa las mismas fotos y sigue los cambios del Estándar', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    await prisma.productImage.createMany({
      data: [
        { productId: std.id, url: 'https://res.cloudinary.com/x/a.jpg', publicId: 'a', isMain: true, order: 0 },
        { productId: std.id, url: 'https://res.cloudinary.com/x/b.jpg', publicId: 'b', isMain: false, order: 1 },
      ],
    })
    await Admin.updateProduct(std.id, { name: 'Sueños', isActive: 'false' })

    const premium = await prisma.product.findFirst({
      where: { qualityParentId: std.id },
      include: { images: { orderBy: { order: 'asc' } } },
    })
    expect(premium.name).toBe('Sueños (Premium)')
    expect(premium.isActive).toBe(false)
    expect(premium.images.map((i) => [i.publicId, i.isMain])).toEqual([
      ['a', true],
      ['b', false],
    ])
  })

  it('quitar las calidades archiva el Premium y lo reactiva al volver a ponerlas', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    const premiumId = (await premiumOf(std.id)).id

    const off = await Admin.updateProduct(std.id, { qualities: JSON.stringify({ enabled: false }) })
    expect(off.quality).toBeNull()
    expect(off.premium).toBeNull()
    expect((await premiumOf(std.id)).isActive).toBe(false)
    expect((await getProductBySlug(std.slug)).qualities).toEqual([])

    await Admin.updateProduct(std.id, { qualities: qualities({ basePrice: 130000 }) })
    const again = await premiumOf(std.id)
    expect(again.id).toBe(premiumId) // el mismo gemelo, no uno nuevo
    expect(again.isActive).toBe(true)
    expect(Number(again.price)).toBe(130000)
  })

  it('archivar y restaurar el Estándar arrastra al Premium', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    await Admin.deleteProduct(std.id)
    expect((await premiumOf(std.id)).isActive).toBe(false)
    await Admin.restoreProduct(std.id)
    expect((await premiumOf(std.id)).isActive).toBe(true)
  })

  it('el borrado definitivo elimina también el Premium', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    await Admin.deleteProduct(std.id, { hard: true })
    expect(await prisma.product.count()).toBe(0)
  })

  it('comprar el Premium cobra su precio y descuenta su stock, no el del Estándar', async () => {
    const std = await Admin.createProduct(baseData({ qualities: qualities() }))
    const premium = await premiumOf(std.id)

    const { order } = await createGuestOrder({
      items: [{ productId: premium.id, quantity: 2, size: 'L', color: 'Negro' }],
      address: {
        fullName: 'Ana Pérez',
        phone: '3001234567',
        street: 'Calle 1 # 2-3',
        departamento: 'Antioquia',
        municipio: 'Medellín',
      },
      contact: { email: 'ana@test.co', name: 'Ana', phone: '3001234567' },
      acceptTerms: true,
    })
    expect(Number(order.subtotal)).toBe(240000)

    await processPaymentUpdate({
      provider: 'MERCADOPAGO',
      orderId: order.id,
      providerPaymentId: 'mp-q1',
      status: PAY.APPROVED,
      amount: Number(order.total),
    })

    const stock = async (productId) =>
      (await prisma.productVariant.findFirst({ where: { productId, size: 'L', color: 'Negro' } })).stock
    expect(await stock(premium.id)).toBe(1)
    expect(await stock(std.id)).toBe(10)
  })
})

describe('Colecciones', () => {
  it('se crean, filtran la tienda y al borrarlas los productos quedan sin colección', async () => {
    const col = await Collections.createCollection({ name: 'Navidad 2026' })
    await expect(Collections.createCollection({ name: 'navidad 2026' })).rejects.toMatchObject({ status: 409 })

    const inCol = await Admin.createProduct(baseData({ collectionId: col.id }))
    await Admin.createProduct(baseData({ name: 'Otra' }))

    const { products } = await getProducts({ collection: 'navidad-2026' })
    expect(products.map((p) => p.id)).toEqual([inCol.id])
    expect((await Collections.listPublicCollections()).map((c) => c.slug)).toEqual(['navidad-2026'])

    await expect(Admin.createProduct(baseData({ collectionId: 'no-existe' }))).rejects.toMatchObject({ status: 400 })

    await Collections.deleteCollection(col.id)
    expect((await prisma.product.findUnique({ where: { id: inCol.id } })).collectionId).toBeNull()
  })

  it('el Premium hereda la colección del Estándar', async () => {
    const col = await Collections.createCollection({ name: 'Trinity' })
    const std = await Admin.createProduct(baseData({ collectionId: col.id, qualities: qualities() }))
    expect((await premiumOf(std.id)).collectionId).toBe(col.id)
    const [listed] = await Collections.listCollections()
    expect(listed._count.products).toBe(1) // el gemelo no cuenta
  })
})
