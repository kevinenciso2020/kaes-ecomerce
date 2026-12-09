import { describe, it, expect, vi, beforeEach } from 'vitest'

let social

const okJson = (data) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) })

beforeEach(async () => {
  vi.resetModules()
  globalThis.fetch = vi.fn()
  social = await import('../src/lib/social.js')
})

describe('visibleSocials', () => {
  it('muestra sólo las redes con enlace, en orden', () => {
    const out = social.visibleSocials({ x: 'https://x.com/kaes', instagram: 'https://www.instagram.com/kaes', facebook: null, tiktok: '' })
    expect(out).toEqual([
      { key: 'instagram', label: 'Instagram', href: 'https://www.instagram.com/kaes' },
      { key: 'x', label: 'X (Twitter)', href: 'https://x.com/kaes' },
    ])
  })

  it('descarta enlaces que no son https o no son del dominio de la red', () => {
    const out = social.visibleSocials({
      instagram: 'javascript:alert(1)',
      facebook: 'https://phishing.com/facebook.com',
      tiktok: 'http://www.tiktok.com/@kaes',
      x: 'https://x.com.evil.com/kaes',
    })
    expect(out).toEqual([])
  })

  it('sin datos no muestra nada', () => {
    expect(social.visibleSocials(undefined)).toEqual([])
    expect(social.visibleSocials({})).toEqual([])
  })
})

describe('getSocialLinks', () => {
  it('consulta el API una vez y luego usa la caché', async () => {
    fetch.mockReturnValue(okJson({ instagram: 'https://instagram.com/kaes' }))
    expect(await social.getSocialLinks()).toEqual({ instagram: 'https://instagram.com/kaes' })
    await social.getSocialLinks()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toContain('/settings/social')
  })

  it('si el API falla devuelve {} sin lanzar', async () => {
    fetch.mockRejectedValue(new Error('boom'))
    await expect(social.getSocialLinks()).resolves.toEqual({})
  })

  it('si el API falla después, conserva lo último conocido', async () => {
    fetch.mockReturnValueOnce(okJson({ x: 'https://x.com/kaes' }))
    await social.getSocialLinks()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.now() + 120_000)
      fetch.mockRejectedValueOnce(new Error('boom'))
      expect(await social.getSocialLinks()).toEqual({ x: 'https://x.com/kaes' })
    } finally { vi.useRealTimers() }
  })
})
