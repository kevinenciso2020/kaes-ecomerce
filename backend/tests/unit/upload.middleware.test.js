import { describe, it, expect } from 'vitest'
import express from 'express'
import request from 'supertest'
import { proofUpload, verifyMagicNumbers, cleanupTempFiles } from '../../src/middleware/upload.middleware.js'
import { errorHandler } from '../../src/middleware/error.middleware.js'

// multer REAL (los tests de rutas lo simulan): confirma que la versión instalada
// acepta imágenes, rechaza lo demás y no tumba el proceso con cuerpos malformados.

// PNG mínimo válido de 1×1 px.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

const app = express()
app.post('/proof', proofUpload.single('proof'), async (req, res, next) => {
  try {
    await verifyMagicNumbers(req.file ? [req.file] : [])
    const size = req.file?.size ?? 0
    await cleanupTempFiles(req.file ? [req.file] : [])
    res.json({ ok: true, size })
  } catch (err) {
    next(err)
  }
})
app.use(errorHandler)

describe('proofUpload con multer real', () => {
  it('acepta un PNG válido', async () => {
    const res = await request(app).post('/proof').attach('proof', PNG, { filename: 'c.png', contentType: 'image/png' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, size: PNG.length })
  })

  it('rechaza un tipo no permitido (400)', async () => {
    const res = await request(app)
      .post('/proof')
      .attach('proof', Buffer.from('hola'), { filename: 'a.txt', contentType: 'text/plain' })
    expect(res.status).toBe(400)
  })

  it('rechaza un "PNG" cuyo contenido no es imagen (400)', async () => {
    const res = await request(app)
      .post('/proof')
      .attach('proof', Buffer.from('<script>x</script>'), { filename: 'x.png', contentType: 'image/png' })
    expect(res.status).toBe(400)
  })

  it('rechaza más de un archivo', async () => {
    const res = await request(app)
      .post('/proof')
      .attach('proof', PNG, { filename: 'a.png', contentType: 'image/png' })
      .attach('proof', PNG, { filename: 'b.png', contentType: 'image/png' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })

  it('un multipart malformado responde 4xx y el servidor sigue vivo', async () => {
    const res = await request(app)
      .post('/proof')
      .set('Content-Type', 'multipart/form-data; boundary=xyz')
      .send(
        '--xyz\r\nContent-Disposition: form-data; name="proof"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nsin-cierre',
      )
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
    const after = await request(app)
      .post('/proof')
      .attach('proof', PNG, { filename: 'c.png', contentType: 'image/png' })
    expect(after.status).toBe(200)
  })
})
