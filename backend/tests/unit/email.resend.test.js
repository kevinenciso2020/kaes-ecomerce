import { describe, it, expect, vi } from 'vitest'
import { createResendTransport } from '../../src/config/email.js'

const okFetch = () => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'em_1' }) })

describe('transporte de correo Resend', () => {
  it('envía con la API de Resend y devuelve messageId', async () => {
    const fetchFn = okFetch()
    const t = createResendTransport({ apiKey: 're_test', fetchFn })
    const r = await t.sendMail({
      from: '"KAES" <pedidos@kaes.co>',
      to: 'ana@kaes.co',
      subject: 'Hola',
      html: '<p>x</p>',
    })

    expect(r).toEqual({ messageId: 'em_1' })
    const [url, opts] = fetchFn.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    expect(opts.headers.Authorization).toBe('Bearer re_test')
    expect(JSON.parse(opts.body)).toEqual({
      from: '"KAES" <pedidos@kaes.co>',
      to: ['ana@kaes.co'],
      subject: 'Hola',
      html: '<p>x</p>',
    })
  })

  it('convierte los adjuntos de nodemailer a base64', async () => {
    const fetchFn = okFetch()
    const t = createResendTransport({ apiKey: 're_test', fetchFn })
    await t.sendMail({
      from: 'a@kaes.co',
      to: 'b@kaes.co',
      subject: 's',
      html: 'h',
      attachments: [{ filename: 'f.pdf', content: Buffer.from('PDF'), contentType: 'application/pdf' }],
    })
    const body = JSON.parse(fetchFn.mock.calls[0][1].body)
    expect(body.attachments).toEqual([{ filename: 'f.pdf', content: Buffer.from('PDF').toString('base64') }])
  })

  it('lanza error con el mensaje de Resend si la API falla', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 403, json: async () => ({ message: 'The domain is not verified' }) })
    const t = createResendTransport({ apiKey: 're_test', fetchFn })
    await expect(t.sendMail({ from: 'a@x.co', to: 'b@x.co', subject: 's', html: 'h' })).rejects.toThrow(
      'Resend 403: The domain is not verified',
    )
  })
})
