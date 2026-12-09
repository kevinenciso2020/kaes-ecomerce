import { describe, it, expect } from 'vitest'
import { toColombiaDateInput, formatColombiaDate } from '../src/lib/dates.js'

describe('fechas de vigencia en hora de Colombia', () => {
  it('el fin del día en Colombia se muestra como ese día, no el siguiente', () => {
    expect(toColombiaDateInput('2028-01-01T04:59:59.999Z')).toBe('2027-12-31')
    expect(toColombiaDateInput('2026-12-09T05:00:00.000Z')).toBe('2026-12-09')
    expect(formatColombiaDate('2028-01-01T04:59:59.999Z')).toBe('31/12/2027')
  })
  it('vacío → cadena vacía', () => {
    expect(toColombiaDateInput(null)).toBe('')
    expect(formatColombiaDate(undefined)).toBe('')
  })
})
