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
    const out = social.visibleSocials({
      x: 'https://x.com/kaes',
      instagram: 'https://www.instagram.com/kaes',
      facebook: null,
      tiktok: '',
    })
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

describe('WhatsApp', () => {
  it('se muestra con enlaces de wa.me o whatsapp.com', () => {
    expect(social.visibleSocials({ whatsapp: 'https://wa.me/573177775704' })).toEqual([
      { key: 'whatsapp', label: 'WhatsApp', href: 'https://wa.me/573177775704' },
    ])
    expect(social.isSafeSocialUrl('whatsapp', 'https://api.whatsapp.com/send?phone=573177775704')).toBe(true)
    expect(social.isSafeSocialUrl('whatsapp', 'https://wa.me.evil.com/573177775704')).toBe(false)
  })

  it('whatsappHref usa el número configurado y agrega el mensaje', () => {
    expect(social.whatsappHref({ whatsapp: 'https://wa.me/573001112233' }, 'Hola, Nequi')).toBe(
      'https://wa.me/573001112233?text=Hola%2C%20Nequi',
    )
    expect(social.whatsappHref({ whatsapp: 'https://api.whatsapp.com/send?phone=573001112233' })).toBe(
      'https://wa.me/573001112233',
    )
  })

  it('whatsappHref cae al número del sitio si no hay uno válido', () => {
    expect(social.whatsappHref({}, 'x')).toBe('https://wa.me/573177775704?text=x')
    expect(social.whatsappHref({ whatsapp: 'https://evil.com/573001112233' })).toBe('https://wa.me/573177775704')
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
    } finally {
      vi.useRealTimers()
    }
  })
})
