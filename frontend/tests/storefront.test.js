import { describe, it, expect, vi, beforeEach } from 'vitest'

let store

const okJson = (data) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) })

beforeEach(async () => {
  vi.resetModules()
  globalThis.fetch = vi.fn()
  store = await import('../src/lib/storefront.js')
})

describe('withProducts', () => {
  it('deja solo las categorías con productos', () => {
    const out = store.withProducts([
      { slug: 'camisetas', name: 'Camisetas', productCount: 2 },
      { slug: 'shorts', name: 'Shorts', productCount: 0 },
      { slug: 'zapatos', name: 'Zapatos' },
    ])
    expect(out.map((c) => c.slug)).toEqual(['camisetas'])
  })

  it('sin datos devuelve []', () => {
    expect(store.withProducts(undefined)).toEqual([])
    expect(store.withProducts({ error: 'x' })).toEqual([])
  })
})

describe('activeCarriers', () => {
  it('devuelve el logo de las activas en el orden del admin e ignora las desconocidas', () => {
    const out = store.activeCarriers([{ code: 'tcc' }, { code: 'servientrega' }, { code: 'mensajero_propio' }])
    expect(out.map((c) => c.code)).toEqual(['tcc', 'servientrega'])
    expect(out[0].logo).toBe('/envios/tcc.svg')
  })
})

describe('getShopCategories / getShopCarriers', () => {
  it('consulta el API una sola vez dentro del minuto de caché', async () => {
    fetch.mockImplementation(() => okJson([{ slug: 'camisetas', name: 'Camisetas', productCount: 1 }]))
    expect((await store.getShopCategories()).map((c) => c.slug)).toEqual(['camisetas'])
    await store.getShopCategories()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('si el API falla no rompe: devuelve []', async () => {
    fetch.mockImplementation(() => Promise.reject(new TypeError('network')))
    expect(await store.getShopCarriers()).toEqual([])
  })
})
