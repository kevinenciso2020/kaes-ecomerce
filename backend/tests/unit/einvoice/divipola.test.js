import { describe, it, expect } from 'vitest'
import { resolveLocation, locationFromCodes, divipolaCodes } from '../../../src/services/einvoice/divipola.js'

describe('divipolaCodes: códigos DANE para guardar en la dirección', () => {
  it('resuelve departamento y municipio del checkout', () => {
    expect(divipolaCodes('Antioquia', 'Medellín')).toEqual({ departamentoCode: '05', municipioCode: '05001' })
  })

  it('Bogotá D.C. aunque el municipio venga igual al departamento', () => {
    expect(divipolaCodes('Bogotá D.C.', 'Bogotá D.C.')).toEqual({ departamentoCode: '11', municipioCode: '11001' })
  })

  it('nombres desconocidos dan códigos null (no bloquean la compra)', () => {
    expect(divipolaCodes('Atlántida', 'Ciudad Perdida')).toEqual({ departamentoCode: null, municipioCode: null })
    expect(divipolaCodes('', '')).toEqual({ departamentoCode: null, municipioCode: null })
  })
})

describe('locationFromCodes: dirección guardada → ubicación oficial', () => {
  it('devuelve lo mismo que resolveLocation por nombre', () => {
    expect(locationFromCodes('05', '05001')).toEqual(resolveLocation('Antioquia', 'Medellín'))
  })

  it('null si el código no existe o no es del departamento', () => {
    expect(locationFromCodes('05', '99999')).toBeNull()
    expect(locationFromCodes('11', '05001')).toBeNull()
    expect(locationFromCodes(null, null)).toBeNull()
  })
})
