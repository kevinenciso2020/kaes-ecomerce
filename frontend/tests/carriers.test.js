import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { ENVIA_CARRIERS, carrierLogo } from '../src/lib/carriers.js'

// Vitest corre desde frontend/ (el entorno jsdom no da import.meta.url como file://).
const publicDir = resolve(process.cwd(), 'public')

describe('transportadoras de Envia', () => {
  it('tiene las 9 de Colombia con logo existente en public/', () => {
    expect(ENVIA_CARRIERS).toHaveLength(9)
    for (const c of ENVIA_CARRIERS) {
      expect(existsSync(`${publicDir}${c.logo}`), c.logo).toBe(true)
    }
  })

  it('códigos únicos en la tienda y en Envia', () => {
    expect(new Set(ENVIA_CARRIERS.map((c) => c.code)).size).toBe(ENVIA_CARRIERS.length)
    expect(new Set(ENVIA_CARRIERS.map((c) => c.enviaCode)).size).toBe(ENVIA_CARRIERS.length)
  })

  it('carrierLogo busca por código de la tienda o de Envia, sin importar mayúsculas', () => {
    expect(carrierLogo('servientrega')).toBe('/envios/servientrega.svg')
    expect(carrierLogo('serviEntrega')).toBe('/envios/servientrega.svg')
    expect(carrierLogo(' INTERRAPIDISIMO ')).toBe('/envios/interrapidisimo.svg')
    expect(carrierLogo('mensajero')).toBeNull()
    expect(carrierLogo('')).toBeNull()
    expect(carrierLogo(null)).toBeNull()
  })
})
