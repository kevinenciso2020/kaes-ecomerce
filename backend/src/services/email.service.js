import { withGuestCustomer, guestOrderLink } from './guest.service.js'
import { emailTransporter } from '../config/email.js'
import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'

const log = logger.child({ component: 'email' })

const FROM_NAME = 'KAES STORE'
// Debe ser una dirección del dominio propio con SPF/DKIM configurados; si
// falta se usa la cuenta SMTP (nunca un dominio ajeno, que falla DMARC).
const FROM_EMAIL = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER

const formatPrice = (price) => {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
  }).format(price)
}

export const sendOrderConfirmation = async (orderId) => {
  try {
    const order = withGuestCustomer(
      await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          user: { select: { name: true, email: true } },
          items: { include: { product: true } },
          payment: true,
        },
      }),
    )

    if (!order) {
      log.error({ orderId }, 'email.order_not_found')
      return false
    }

    const orderNumber = order.id.slice(-8).toUpperCase()
    const itemsHtml = order.items
      .map(
        (item) => `
        <tr>
          <td style="padding: 12px; border-bottom: 1px solid #eee;">
            <strong>${escapeHtml(item.product.name)}</strong>
            ${item.size || item.color ? `<br><small style="color: #666;">${[item.size && `Talla: ${escapeHtml(item.size)}`, item.color && `Color: ${escapeHtml(item.color)}`].filter(Boolean).join(' / ')}</small>` : ''}
          </td>
          <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${item.quantity}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">${formatPrice(item.price)}</td>
          <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">${formatPrice(item.price * item.quantity)}</td>
        </tr>
      `,
      )
      .join('')

    const statusText =
      {
        PENDING: 'Pendiente',
        CONFIRMED: 'Confirmado',
        PROCESSING: 'Procesando',
        SHIPPED: 'Enviado',
        DELIVERED: 'Entregado',
        CANCELLED: 'Cancelado',
      }[order.status] || order.status

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a1a1a; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
    </div>
    
    <div style="padding: 24px;">
      <h2 style="color: #333; margin-top: 0;">¡Tu pedido está confirmado! 🎉</h2>
      <p style="color: #666;">Hola <strong>${escapeHtml(order.user.name)}</strong>,</p>
      <p style="color: #666;">Gracias por tu compra. Tu pedido ha sido confirmado y está siendo procesado.</p>
      ${order.userId ? '' : `<p style="color: #666;">Compraste como invitado. Sigue tu pedido (estado, comprobante y factura) aquí: <a href="${escapeHtml(guestOrderLink(order.id))}">ver mi pedido</a>.</p>`}
      
      <div style="background: #f9f9f9; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <p style="margin: 0;"><strong>Número de pedido:</strong> #${orderNumber}</p>
        <p style="margin: 8px 0 0 0;"><strong>Estado:</strong> <span style="color: #22c55e; font-weight: bold;">${statusText}</span></p>
      </div>
      
      <h3 style="color: #333; margin-bottom: 12px;">Detalles del pedido</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
        <thead>
          <tr style="background: #f5f5f5;">
            <th style="padding: 12px; text-align: left; border-bottom: 2px solid #ddd;">Producto</th>
            <th style="padding: 12px; text-align: center; border-bottom: 2px solid #ddd;">Cant.</th>
            <th style="padding: 12px; text-align: right; border-bottom: 2px solid #ddd;">Precio</th>
            <th style="padding: 12px; text-align: right; border-bottom: 2px solid #ddd;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${itemsHtml}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3" style="padding: 8px 12px; text-align: right; color: #666; border-top: 2px solid #ddd;">Subtotal:</td>
            <td style="padding: 8px 12px; text-align: right; color: #666; border-top: 2px solid #ddd;">${formatPrice(order.subtotal)}</td>
          </tr>
          ${
            Number(order.discount) > 0
              ? `<tr>
            <td colspan="3" style="padding: 8px 12px; text-align: right; color: #16a34a;">Descuento${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''}:</td>
            <td style="padding: 8px 12px; text-align: right; color: #16a34a;">-${formatPrice(order.discount)}</td>
          </tr>`
              : ''
          }
          <tr>
            <td colspan="3" style="padding: 8px 12px; text-align: right; color: #666;">Envío:</td>
            <td style="padding: 8px 12px; text-align: right; color: #666;">${Number(order.shipping) > 0 ? formatPrice(order.shipping) : 'Gratis'}</td>
          </tr>
          <tr>
            <td colspan="3" style="padding: 12px; text-align: right; font-weight: bold;">Total (IVA incluido):</td>
            <td style="padding: 12px; text-align: right; font-weight: bold; font-size: 18px; color: #1a1a1a; border-top: 2px solid #ddd;">${formatPrice(order.total)}</td>
          </tr>
        </tfoot>
      </table>
      
      <div style="margin-top: 24px; padding: 16px; background: #f0f9ff; border-radius: 8px; border-left: 4px solid #0ea5e9;">
        <p style="margin: 0; color: #333;">
          <strong>💡 ¿Tienes preguntas?</strong><br>
          Contáctanos respondiendo este email o visitando nuestra tienda.
        </p>
      </div>
    </div>
    
    <div style="background: #f5f5f5; padding: 16px; text-align: center; font-size: 12px; color: #999;">
      <p style="margin: 0;">© ${new Date().getFullYear()} ${FROM_NAME}. Todos los derechos reservados.</p>
    </div>
  </div>
</body>
</html>
    `.trim()

    const result = await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: order.user.email,
      subject: `Tu pedido #${orderNumber} ha sido confirmado - ${FROM_NAME}`,
      html: htmlContent,
    })

    log.info({ orderId, to: order.user.email, messageId: result.messageId }, 'email.order_confirmation_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.order_confirmation_failed')
    return false
  }
}

export const sendOrderCancelled = async (orderId) => {
  try {
    const order = withGuestCustomer(
      await prisma.order.findUnique({
        where: { id: orderId },
        include: { user: { select: { name: true, email: true } } },
      }),
    )

    if (!order) {
      return false
    }

    const orderNumber = order.id.slice(-8).toUpperCase()

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #dc2626; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
    </div>
    
    <div style="padding: 24px;">
      <h2 style="color: #333;">Tu pedido ha sido cancelado</h2>
      <p style="color: #666;">Hola <strong>${escapeHtml(order.user.name)}</strong>,</p>
      <p style="color: #666;">Tu pedido #${orderNumber} ha sido cancelado. Si realizaste el pago, el reembolso será procesado según las políticas de tu método de pago.</p>
      <p style="color: #666;">Si tienes alguna pregunta, contáctanos respondiendo este email.</p>
    </div>
    
    <div style="background: #f5f5f5; padding: 16px; text-align: center; font-size: 12px; color: #999;">
      <p style="margin: 0;">© ${new Date().getFullYear()} ${FROM_NAME}. Todos los derechos reservados.</p>
    </div>
  </div>
</body>
</html>
    `.trim()

    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: order.user.email,
      subject: `Tu pedido #${orderNumber} ha sido cancelado - ${FROM_NAME}`,
      html: htmlContent,
    })

    log.info({ orderId, to: order.user.email }, 'email.order_cancellation_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.order_cancellation_failed')
    return false
  }
}

export const sendVerificationEmail = async (user, verificationToken) => {
  try {
    const verificationUrl = `${process.env.FRONTEND_URL}/auth/verify-email?token=${verificationToken}`
    const expiresInHours = 24

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a1a1a; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
    </div>
    
    <div style="padding: 24px;">
      <h2 style="color: #333; margin-top: 0;">¡Bienvenido a ${FROM_NAME}! 👋</h2>
      <p style="color: #666;">Hola <strong>${user.name}</strong>,</p>
      <p style="color: #666;">Gracias por crear tu cuenta. Para empezar a comprar y acceder a todas las funciones, necesitamos confirmar tu correo electrónico.</p>
      
      <div style="text-align: center; margin: 32px 0;">
        <a href="${verificationUrl}" style="display: inline-block; background: #1a1a1a; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 16px;">
          Verificar mi correo
        </a>
      </div>
      
      <div style="background: #f9f9f9; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <p style="margin: 0; color: #666; font-size: 14px;">
          Este enlace expira en <strong>${expiresInHours} horas</strong>. Si no solicitaste esta cuenta, puedes ignorar este mensaje.
        </p>
      </div>
      
      <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #eee;">
        <p style="color: #999; font-size: 12px; margin: 0;">
          Si el botón no funciona, copia y pega este enlace en tu navegador:
        </p>
        <p style="color: #666; font-size: 12px; word-break: break-all; margin: 8px 0 0 0;">
          ${verificationUrl}
        </p>
      </div>
    </div>
    
    <div style="background: #f5f5f5; padding: 16px; text-align: center; font-size: 12px; color: #999;">
      <p style="margin: 0;">© ${new Date().getFullYear()} ${FROM_NAME}. Todos los derechos reservados.</p>
    </div>
  </div>
</body>
</html>
    `.trim()

    const result = await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: user.email,
      subject: `Verifica tu correo - ${FROM_NAME}`,
      html: htmlContent,
    })

    log.info({ to: user.email, messageId: result.messageId }, 'email.verification_sent')
    return true
  } catch (error) {
    log.error({ err: error, to: user.email }, 'email.verification_failed')
    return false
  }
}

export const sendPasswordResetEmail = async (user, code) => {
  try {
    const expiresInMinutes = 10

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a1a1a; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
    </div>

    <div style="padding: 24px;">
      <h2 style="color: #333; margin-top: 0;">Restablece tu contraseña 🔒</h2>
      <p style="color: #666;">Hola <strong>${user.name}</strong>,</p>
      <p style="color: #666;">Recibimos una solicitud para restablecer la contraseña de tu cuenta. Usa el siguiente código de 6 dígitos para continuar:</p>

      <div style="text-align: center; margin: 32px 0;">
        <div style="display: inline-block; background: #f9f9f9; border: 2px dashed #1a1a1a; border-radius: 12px; padding: 20px 32px; letter-spacing: 12px; font-family: 'Courier New', monospace; font-size: 36px; font-weight: bold; color: #1a1a1a;">
          ${code}
        </div>
      </div>

      <p style="color: #666; text-align: center; margin: 0 0 16px;">
        Ingresa este código en la página de recuperación para crear una nueva contraseña.
      </p>

      <div style="background: #fef3c7; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 12px 16px; margin: 20px 0;">
        <p style="margin: 0; color: #92400e; font-size: 14px;">
          ⏱️ Este código expira en <strong>${expiresInMinutes} minutos</strong>. Si no solicitaste este cambio, puedes ignorar este mensaje — tu contraseña seguirá siendo la misma.
        </p>
      </div>

      <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #eee;">
        <p style="color: #999; font-size: 12px; margin: 0;">
          Por seguridad, nunca pedimos tu contraseña por correo, teléfono o redes sociales.
        </p>
      </div>
    </div>

    <div style="background: #f5f5f5; padding: 16px; text-align: center; font-size: 12px; color: #999;">
      <p style="margin: 0;">© ${new Date().getFullYear()} ${FROM_NAME}. Todos los derechos reservados.</p>
    </div>
  </div>
</body>
</html>
    `.trim()

    const result = await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: user.email,
      subject: `Código para restablecer tu contraseña - ${FROM_NAME}`,
      html: htmlContent,
    })

    log.info({ to: user.email, messageId: result.messageId }, 'email.password_reset_sent')
    return true
  } catch (error) {
    log.error({ err: error, to: user.email }, 'email.password_reset_failed')
    return false
  }
}

export const sendContactNotification = async ({ name, email, subject, message }) => {
  const adminEmail = process.env.SMTP_FROM_EMAIL || FROM_EMAIL

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a1a1a; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
      <p style="margin: 4px 0 0; font-size: 14px; opacity: 0.8;">Nuevo mensaje de contacto</p>
    </div>

    <div style="padding: 24px;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="padding: 8px 0; color: #999; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; width: 90px;">Nombre</td>
          <td style="padding: 8px 0; color: #333; font-weight: 500;">${escapeHtml(name)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #999; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em;">Email</td>
          <td style="padding: 8px 0; color: #333;"><a href="mailto:${escapeHtml(email)}" style="color: #1a1a1a;">${escapeHtml(email)}</a></td>
        </tr>
        ${
          subject
            ? `
        <tr>
          <td style="padding: 8px 0; color: #999; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em;">Asunto</td>
          <td style="padding: 8px 0; color: #333;">${escapeHtml(subject)}</td>
        </tr>
        `
            : ''
        }
      </table>

      <div style="margin-top: 20px; padding: 16px; background: #f9f9f9; border-radius: 8px; border-left: 3px solid #1a1a1a;">
        <p style="margin: 0; color: #333; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(message)}</p>
      </div>

      <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #eee;">
        <p style="color: #999; font-size: 12px; margin: 0;">
          Para responder, simplemente contesta este correo. El mensaje fue enviado desde el formulario de contacto de la tienda.
        </p>
      </div>
    </div>
  </div>
</body>
</html>
  `.trim()

  try {
    const result = await emailTransporter.sendMail({
      from: `"${FROM_NAME} - Contacto" <${FROM_EMAIL}>`,
      to: adminEmail,
      replyTo: `"${name}" <${email}>`,
      subject: `[Contacto] ${subject || 'Nuevo mensaje'} — de ${name}`,
      html: htmlContent,
    })

    log.info({ from: email, to: adminEmail, messageId: result.messageId }, 'email.contact_notification_sent')
    return true
  } catch (error) {
    log.error({ err: error, from: email }, 'email.contact_notification_failed')
    return false
  }
}

function escapeHtml(str) {
  if (typeof str !== 'string') return String(str ?? '')
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/**
 * Envía al adquiriente la factura / nota crédito electrónica: el ZIP con el
 * AttachedDocument (XML validado por la DIAN) y la representación gráfica en PDF.
 */
export const sendElectronicInvoice = async ({
  to,
  name,
  fullNumber,
  isCreditNote,
  orderId,
  zipFileName,
  zipBuffer,
  pdfBuffer,
}) => {
  if (!to) return false
  const label = isCreditNote ? 'Nota crédito electrónica' : 'Factura electrónica de venta'
  const orderNumber = orderId ? orderId.slice(-8).toUpperCase() : ''
  try {
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to,
      subject: `${label} ${fullNumber}${orderNumber ? ` - pedido #${orderNumber}` : ''} - ${FROM_NAME}`,
      html: `
        <p>Hola <strong>${escapeHtml(name || '')}</strong>,</p>
        <p>Adjuntamos la <strong>${label.toLowerCase()} ${escapeHtml(fullNumber)}</strong>${orderNumber ? ` de tu pedido #${orderNumber}` : ''},
        validada por la DIAN.</p>
        <p>El archivo ZIP contiene el documento electrónico (XML) y el PDF es su representación gráfica.</p>
        <p style="color:#999;font-size:12px;">© ${new Date().getFullYear()} ${FROM_NAME}</p>`,
      attachments: [
        { filename: zipFileName, content: zipBuffer, contentType: 'application/zip' },
        { filename: `${fullNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' },
      ],
    })
    log.info({ to, fullNumber }, 'email.einvoice_sent')
    return true
  } catch (error) {
    log.error({ err: error, fullNumber }, 'email.einvoice_failed')
    return false
  }
}

/** Aviso al administrador cuando la DIAN rechaza un documento o se agotan los reintentos. */
export const sendEinvoiceAlert = async ({ fullNumber, orderId, type, problem, errors = [] }) => {
  const to = process.env.EINVOICE_ALERT_EMAIL || process.env.TAX_ALERT_EMAIL || FROM_EMAIL
  if (!to) return false
  try {
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to,
      subject: `Factura electrónica con problemas: ${fullNumber || orderId}`,
      html: `
        <p>El documento ${type === 'CREDIT_NOTE' ? 'nota crédito' : 'factura'} <strong>${escapeHtml(fullNumber || '(sin número)')}</strong>
        del pedido <strong>${escapeHtml(orderId)}</strong> requiere atención: ${escapeHtml(problem)}</p>
        ${
          errors.length
            ? `<ul>${errors
                .slice(0, 20)
                .map((e) => `<li>${escapeHtml(e)}</li>`)
                .join('')}</ul>`
            : ''
        }
        <p>Revísalo en <strong>Admin → Órdenes</strong>, corrige el dato y pulsa "Reintentar".</p>`,
    })
    log.info({ to, fullNumber, orderId }, 'email.einvoice_alert_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.einvoice_alert_failed')
    return false
  }
}

/** Avisa al dueño de la tienda que la fuente oficial indica otra tasa de IVA. */
export const sendTaxChangeAlert = async ({ currentRate, detectedRate, source }) => {
  const to = process.env.TAX_ALERT_EMAIL || FROM_EMAIL
  if (!to) return false
  try {
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to,
      subject: `Posible cambio del IVA: ${detectedRate} % (tu tienda usa ${currentRate} %)`,
      html: `
        <p>La fuente oficial indica una tarifa general de IVA de <strong>${detectedRate} %</strong>,
        pero tu tienda usa <strong>${currentRate} %</strong>.</p>
        <p>Fuente: ${escapeHtml(source)}</p>
        <p>No se cambió ningún precio. Si el cambio es correcto, entra a
        <strong>Admin → IVA</strong> y pulsa "Aplicar". Confírmalo antes con tu contador.</p>`,
    })
    log.info({ to, currentRate, detectedRate }, 'email.tax_alert_sent')
    return true
  } catch (error) {
    log.error({ err: error }, 'email.tax_alert_failed')
    return false
  }
}

/** Aviso al administrador: un cliente subió un comprobante de transferencia. */
export const sendTransferProofAlert = async ({ orderId, total, reference }) => {
  const to = process.env.PAYMENTS_ALERT_EMAIL || FROM_EMAIL
  if (!to) return false
  try {
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to,
      subject: `Comprobante de transferencia por revisar: ${reference}`,
      html: `
        <p>El cliente del pedido <strong>${escapeHtml(reference)}</strong> subió un comprobante de transferencia
        por <strong>${formatPrice(Number(total))}</strong>.</p>
        <p>Verifica en tu banco o Nequi que el dinero llegó completo y luego entra a
        <strong>Admin → Órdenes</strong> para aprobarlo o rechazarlo. Hasta que lo apruebes no se descuenta stock.</p>
        <p style="color:#999;font-size:12px">ID interno: ${escapeHtml(orderId)}</p>`,
    })
    log.info({ to, orderId }, 'email.transfer_proof_alert_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.transfer_proof_alert_failed')
    return false
  }
}

/** Aviso al cliente: su comprobante de transferencia fue rechazado. */
export const sendTransferRejected = async ({ orderId, note }) => {
  try {
    const order = withGuestCustomer(
      await prisma.order.findUnique({
        where: { id: orderId },
        include: { user: { select: { name: true, email: true } } },
      }),
    )
    if (!order) return false
    const orderNumber = order.id.slice(-8).toUpperCase()
    const link = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/checkout/transferencia?orderId=${encodeURIComponent(order.id)}`
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: order.user.email,
      subject: `No pudimos confirmar tu transferencia del pedido #${orderNumber} - ${FROM_NAME}`,
      html: `
        <p>Hola <strong>${escapeHtml(order.user.name)}</strong>,</p>
        <p>Revisamos el comprobante de tu pedido #${orderNumber} y no pudimos confirmar el pago.</p>
        ${note ? `<p>Motivo: ${escapeHtml(note)}</p>` : ''}
        <p>Si ya transferiste, sube de nuevo un comprobante claro aquí: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a>.
        Si tienes dudas, responde este correo.</p>`,
    })
    log.info({ orderId, to: order.user.email }, 'email.transfer_rejected_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.transfer_rejected_failed')
    return false
  }
}

const simpleLayout = (inner) =>
  `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a1a1a; color: white; padding: 24px; text-align: center;">
      <h1 style="margin: 0; font-size: 24px;">${FROM_NAME}</h1>
    </div>
    <div style="padding: 24px; color: #666;">${inner}</div>
    <div style="background: #f5f5f5; padding: 16px; text-align: center; font-size: 12px; color: #999;">
      <p style="margin: 0;">© ${new Date().getFullYear()} ${FROM_NAME}. Todos los derechos reservados.</p>
    </div>
  </div>
</body>
</html>`.trim()

/** Enlace al correo NUEVO para confirmar un cambio de correo. */
export const sendEmailChangeConfirmation = async ({ name, newEmail }, token) => {
  try {
    const url = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/auth/confirmar-correo?token=${token}`
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: newEmail,
      subject: `Confirma tu nuevo correo - ${FROM_NAME}`,
      html: simpleLayout(`
        <h2 style="color: #333; margin-top: 0;">Confirma tu nuevo correo</h2>
        <p>Hola <strong>${escapeHtml(name)}</strong>,</p>
        <p>Pediste usar esta dirección para tu cuenta. Confírmala con el botón; hasta entonces sigues entrando con tu correo anterior.</p>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${escapeHtml(url)}" style="display: inline-block; background: #1a1a1a; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600;">Confirmar correo</a>
        </div>
        <p style="font-size: 14px;">El enlace expira en <strong>24 horas</strong>. Si no fuiste tú, ignora este mensaje.</p>
        <p style="font-size: 12px; color: #999; word-break: break-all;">${escapeHtml(url)}</p>`),
    })
    log.info({ to: newEmail }, 'email.email_change_sent')
    return true
  } catch (error) {
    log.error({ err: error, to: newEmail }, 'email.email_change_failed')
    return false
  }
}

/** Aviso de seguridad al correo ANTERIOR (o actual) de un cambio en la cuenta. */
export const sendAccountSecurityNotice = async ({ name, email }, message) => {
  try {
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: email,
      subject: `Cambio en tu cuenta - ${FROM_NAME}`,
      html: simpleLayout(`
        <h2 style="color: #333; margin-top: 0;">Aviso de seguridad</h2>
        <p>Hola <strong>${escapeHtml(name)}</strong>,</p>
        <p>${escapeHtml(message)}</p>
        <p>Si no fuiste tú, restablece tu contraseña de inmediato y responde este correo.</p>`),
    })
    log.info({ to: email }, 'email.security_notice_sent')
    return true
  } catch (error) {
    log.error({ err: error, to: email }, 'email.security_notice_failed')
    return false
  }
}

/** Invitación a un supervisor o colaborador: enlace para crear su contraseña. */
export const sendStaffInvitation = async ({ name, email, roleLabel }, token) => {
  try {
    const url = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/equipo/activar?token=${token}`
    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: email,
      subject: `Te invitaron al equipo de ${FROM_NAME}`,
      html: simpleLayout(`
        <h2 style="color: #333; margin-top: 0;">Bienvenido al equipo</h2>
        <p>Hola <strong>${escapeHtml(name)}</strong>,</p>
        <p>Te crearon una cuenta de <strong>${escapeHtml(roleLabel)}</strong> en ${FROM_NAME}. Crea tu contraseña con el botón y después entra con este correo (<strong>${escapeHtml(email)}</strong>).</p>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${escapeHtml(url)}" style="display: inline-block; background: #1a1a1a; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600;">Crear mi contraseña</a>
        </div>
        <p style="font-size: 14px;">El enlace expira en <strong>48 horas</strong>. Si no esperabas este correo, ignóralo.</p>
        <p style="font-size: 12px; color: #999; word-break: break-all;">${escapeHtml(url)}</p>`),
    })
    log.info({ to: email }, 'email.staff_invitation_sent')
    return true
  } catch (error) {
    log.error({ err: error, to: email }, 'email.staff_invitation_failed')
    return false
  }
}

/**
 * "Tu pedido va en camino": transportadora, guía y enlace para seguirlo.
 * Se envía una vez, cuando la orden pasa a SHIPPED.
 */
export const sendOrderShipped = async (orderId) => {
  try {
    const order = withGuestCustomer(
      await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          user: { select: { name: true, email: true } },
          carrier: { select: { name: true, trackingUrl: true } },
        },
      }),
    )
    if (!order?.user?.email) return false

    const orderNumber = order.id.slice(-8).toUpperCase()
    const base = (process.env.FRONTEND_URL || '').replace(/\/$/, '')
    const orderLink = order.userId ? `${base}/perfil/ordenes/${encodeURIComponent(order.id)}` : guestOrderLink(order.id)
    const tpl = order.carrier?.trackingUrl
    const carrierLink =
      tpl && order.trackingNumber
        ? tpl.includes('{guia}')
          ? tpl.replaceAll('{guia}', encodeURIComponent(order.trackingNumber))
          : tpl
        : null
    const eta = order.estimatedDeliveryAt
      ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone: 'America/Bogota' }).format(
          order.estimatedDeliveryAt,
        )
      : null

    const guide = order.trackingNumber
      ? `<p style="margin: 16px 0; padding: 16px; background: #fafafa; border-left: 3px solid #e5202f;">
           Transportadora: <strong>${escapeHtml(order.carrier?.name || '—')}</strong><br>
           Número de guía: <strong style="font-size: 18px; color: #1a1a1a; letter-spacing: 1px;">${escapeHtml(order.trackingNumber)}</strong>
           ${eta ? `<br>Entrega estimada: <strong>${escapeHtml(eta)}</strong>` : ''}
         </p>`
      : order.carrier?.name
        ? `<p>Lo lleva: <strong>${escapeHtml(order.carrier.name)}</strong>.</p>`
        : ''

    await emailTransporter.sendMail({
      from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
      to: order.user.email,
      subject: `Tu pedido #${orderNumber} va en camino - ${FROM_NAME}`,
      html: simpleLayout(`
        <h2 style="color: #1a1a1a; margin-top: 0;">¡Tu pedido va en camino!</h2>
        <p>Hola <strong>${escapeHtml(order.user.name || '')}</strong>, despachamos tu pedido #${orderNumber}.</p>
        ${guide}
        <p style="margin: 24px 0;">
          <a href="${escapeHtml(orderLink)}" style="background: #1a1a1a; color: #fff; padding: 12px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Seguir mi pedido</a>
        </p>
        ${carrierLink ? `<p>También puedes rastrearlo en la página de la transportadora: <a href="${escapeHtml(carrierLink)}">${escapeHtml(carrierLink)}</a></p>` : ''}
        <p>Si tienes dudas, responde este correo.</p>`),
    })
    log.info({ orderId, to: order.user.email }, 'email.order_shipped_sent')
    return true
  } catch (error) {
    log.error({ err: error, orderId }, 'email.order_shipped_failed')
    return false
  }
}
