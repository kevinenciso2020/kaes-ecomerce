import { describe, it, expect } from 'vitest'
import { normalizeSocialUrl } from '../../src/services/social-settings.service.js'

describe('normalizeSocialUrl', () => {
  it('vacío o null quita la red', () => {
    expect(normalizeSocialUrl('instagram', '')).toBeNull()
    expect(normalizeSocialUrl('instagram', '   ')).toBeNull()
    expect(normalizeSocialUrl('instagram', null)).toBeNull()
  })

  it('agrega https:// si falta y pasa http a https', () => {
    expect(normalizeSocialUrl('instagram', 'instagram.com/kaes')).toBe('https://instagram.com/kaes')
    expect(normalizeSocialUrl('facebook', 'http://www.facebook.com/kaes')).toBe('https://www.facebook.com/kaes')
  })

  it('acepta subdominios y dominios alternos de la red', () => {
    expect(normalizeSocialUrl('tiktok', 'https://www.tiktok.com/@kaes')).toBe('https://www.tiktok.com/@kaes')
    expect(normalizeSocialUrl('x', 'twitter.com/kaes')).toBe('https://twitter.com/kaes')
    expect(normalizeSocialUrl('facebook', 'https://m.facebook.com/kaes')).toBe('https://m.facebook.com/kaes')
  })

  it.each([
    ['instagram', 'https://evil.com/instagram.com'],
    ['instagram', 'https://instagram.com.evil.com/kaes'],
    ['instagram', 'https://notinstagram.com/kaes'],
    ['facebook', 'javascript:alert(1)'],
    ['tiktok', 'ftp://tiktok.com/x'],
    ['x', 'https://user:pass@x.com/kaes'],
    ['x', 'https://x.com:8443/kaes'],
    ['instagram', 'https://www.facebook.com/kaes'],
  ])('rechaza %s → %s', (network, url) => {
    expect(() => normalizeSocialUrl(network, url)).toThrow(expect.objectContaining({ status: 400 }))
  })

  it('WhatsApp: acepta el número y lo convierte en enlace wa.me', () => {
    expect(normalizeSocialUrl('whatsapp', '317 777 5704')).toBe('https://wa.me/573177775704')
    expect(normalizeSocialUrl('whatsapp', '+57 317-777-5704')).toBe('https://wa.me/573177775704')
    expect(normalizeSocialUrl('whatsapp', '(57) 3177775704')).toBe('https://wa.me/573177775704')
  })

  it('WhatsApp: acepta enlaces de wa.me y whatsapp.com', () => {
    expect(normalizeSocialUrl('whatsapp', 'wa.me/573177775704')).toBe('https://wa.me/573177775704')
    expect(normalizeSocialUrl('whatsapp', 'https://api.whatsapp.com/send?phone=573177775704')).toBe(
      'https://api.whatsapp.com/send?phone=573177775704',
    )
  })

  it.each(['12345', '3177775', '1234567890123456', 'https://wa.me.evil.com/573177775704', 'https://evil.com/wa.me'])(
    'WhatsApp: rechaza %s',
    (value) => {
      expect(() => normalizeSocialUrl('whatsapp', value)).toThrow(expect.objectContaining({ status: 400 }))
    },
  )

  it('rechaza una red desconocida', () => {
    expect(() => normalizeSocialUrl('youtube', 'https://youtube.com/kaes')).toThrow(
      expect.objectContaining({ status: 400 }),
    )
  })
})
