import { describe, it, expect, beforeEach } from 'vitest'
import { parseCloudinaryUrl, parseImageUrls } from '../../src/utils/cloudinary.utils.js'

const base = 'https://res.cloudinary.com/kaes/image/upload'

describe('parseCloudinaryUrl', () => {
  beforeEach(() => {
    process.env.CLOUDINARY_CLOUD_NAME = 'kaes'
  })

  it.each([
    [`${base}/v1765/ecommerce-ropa/products/IMG_1234.heic`, 'ecommerce-ropa/products/IMG_1234'],
    [`${base}/v1765/Camiseta%20negra%20(1).jfif`, 'Camiseta negra (1)'],
    [`${base}/f_auto,q_auto/v1765/chasing.your.dreams.png`, 'chasing.your.dreams'],
    [`${base}/v1765/foto.TIFF`, 'foto'],
    [`${base}/abc123`, 'abc123'],
  ])('acepta %s', (url, publicId) => {
    expect(parseCloudinaryUrl(url).publicId).toBe(publicId)
  })

  it('una imagen de otra cuenta se guarda sin publicId', () => {
    expect(parseCloudinaryUrl('https://res.cloudinary.com/otra/image/upload/v1/x.heic').publicId).toBe('')
  })

  it.each([
    ['https://res.cloudinary.com/kaes/video/upload/v1/clip.mp4', /image\/upload.*clip\.mp4/],
    ['http://res.cloudinary.com/kaes/image/upload/v1/x.png', /Solo se aceptan.*x\.png/],
    [`${base}/v1/%E0%A4%A.png`, /inválida/],
  ])('rechaza %s y dice cuál URL', (url, message) => {
    expect(() => parseCloudinaryUrl(url)).toThrow(message)
    try {
      parseCloudinaryUrl(url)
    } catch (err) {
      expect(err.status).toBe(400)
    }
  })

  it('recorta las URLs largas en el mensaje', () => {
    const long = `https://res.cloudinary.com/kaes/video/upload/${'a'.repeat(200)}.mp4`
    try {
      parseCloudinaryUrl(long)
    } catch (err) {
      expect(err.message.length).toBeLessThan(160)
      expect(err.message.endsWith('…')).toBe(true)
    }
    expect.assertions(2)
  })
})

describe('parseImageUrls', () => {
  it('mezcla URLs de Cloudinary y externas', () => {
    const out = parseImageUrls(JSON.stringify([`${base}/v1/a.heic`, 'https://ejemplo.co/foto.jpg']))
    expect(out.map((i) => Boolean(i.remote))).toEqual([false, true])
  })

  it('el error de una URL no permitida dice cuál es', () => {
    expect(() => parseImageUrls(['https://localhost/x.png'])).toThrow(/no permitida: https:\/\/localhost\/x\.png/)
  })
})
