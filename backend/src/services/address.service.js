import { prisma } from '../config/prisma.js'
import { divipolaCodes } from './einvoice/divipola.js'

/**
 * Completa los códigos DANE (DIVIPOLA) de las direcciones guardadas antes de que
 * existieran. Lo llama el mantenimiento cada 10 minutos, en tandas pequeñas.
 * Las que no se reconocen quedan con '' ("revisada, sin código") para no
 * volver a intentarlas; la factura usa entonces el nombre del lugar.
 */
export const backfillDivipolaCodes = async ({ db = prisma, batch = 200 } = {}) => {
  const pending = await db.address.findMany({
    where: { municipioCode: null },
    select: { id: true, departamento: true, municipio: true },
    orderBy: { id: 'asc' },
    take: batch,
  })

  let resolved = 0
  for (const address of pending) {
    const codes = divipolaCodes(address.departamento, address.municipio)
    const found = Boolean(codes.municipioCode)
    if (found) resolved++
    await db.address.update({
      where: { id: address.id },
      data: found ? codes : { departamentoCode: '', municipioCode: '' },
    })
  }
  return { checked: pending.length, resolved }
}
