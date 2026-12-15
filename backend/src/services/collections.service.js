import { prisma } from '../config/prisma.js'
import { generateSlug } from '../utils/slug.utils.js'

// Colecciones: agrupador opcional de productos, aparte de la categoría (ej. «Navidad 2026»).

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** Admin/equipo: todas, con la cantidad de productos visibles (sin contar los gemelos Premium). */
export const listCollections = async () =>
  prisma.collection.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { products: { where: { qualityParentId: null } } } } },
  })

/** Tienda: solo las que tienen algún producto visible. */
export const listPublicCollections = async () =>
  prisma.collection.findMany({
    where: { products: { some: { isActive: true, qualityParentId: null } } },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, slug: true },
  })

export const createCollection = async ({ name }) => {
  const cleanName = String(name).trim()
  const slug = generateSlug(cleanName)
  if (!slug) throw httpError(400, 'El nombre de la colección no es válido')
  const exists = await prisma.collection.findFirst({
    where: { OR: [{ slug }, { name: { equals: cleanName, mode: 'insensitive' } }] },
  })
  if (exists) throw httpError(409, `Ya existe la colección "${exists.name}"`)
  return prisma.collection.create({ data: { name: cleanName, slug } })
}

/** Borra la colección; sus productos quedan sin colección (no se borran). */
export const deleteCollection = async (id) => {
  const collection = await prisma.collection.findUnique({ where: { id }, select: { id: true } })
  if (!collection) throw httpError(404, 'Colección no encontrada')
  await prisma.collection.delete({ where: { id } })
  return { id, deleted: true }
}
