// Fechas de vigencia (cupones y descuentos) siempre en hora de Colombia, sin
// importar la zona horaria del navegador. El backend guarda el fin del día como
// 23:59:59 de Colombia (= 04:59:59Z del día siguiente): cortar el ISO por la «T»
// mostraría un día de más.
const TZ = 'America/Bogota'

/** «AAAA-MM-DD» en Colombia, para un <input type="date">. */
export const toColombiaDateInput = (iso) =>
  iso
    ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
        new Date(iso),
      )
    : ''

/** Fecha legible (es-CO) en Colombia. */
export const formatColombiaDate = (iso) => (iso ? new Date(iso).toLocaleDateString('es-CO', { timeZone: TZ }) : '')
