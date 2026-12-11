import React, { useCallback, useState } from 'react'
import { api } from '../../lib/api.js'
import { ShipmentBoard, VIEWS, SHIPPING_STYLES } from '../admin/ShippingAdmin.jsx'

/**
 * Pestaña «Envíos» del portal del equipo: el mismo tablero de despachos del admin
 * (por despachar / en camino / entregados) con las rutas /staff. Con «Preparar
 * pedidos» no aparecen los entregados ni la novedad «Entregado».
 */
export default function StaffShipping({ canManage, onPermissionLost }) {
  const [toasts, setToasts] = useState([])

  const showToast = useCallback(
    ({ type = 'info', message }) => {
      const id = Math.random().toString(36).slice(2)
      setToasts((t) => [...t, { id, type, message }])
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 3500)
      // Un 403 por permiso revocado o vencido: el portal recarga los permisos.
      if (type === 'error' && /permiso/i.test(message || '')) onPermissionLost?.()
    },
    [onPermissionLost],
  )

  return (
    <section className="team-card">
      <h2>Envíos</h2>
      <p style={{ margin: '-.25rem 0 1rem', color: '#666', fontSize: '.85rem' }}>
        Al despachar, escribe la transportadora y el número de guía: el pedido pasa a «Enviado» y el cliente recibe un
        correo para seguirlo.
        {canManage ? ' Cuando llegue, márcalo como «Entregado».' : ''}
      </p>
      <div className="shipping-admin embedded">
        <style>{SHIPPING_STYLES}</style>
        <ShipmentBoard
          client={api.staff}
          views={canManage ? VIEWS : VIEWS.filter((v) => v.key !== 'delivered')}
          canDeliver={canManage}
          canConfigure={false}
          showToast={showToast}
        />
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.type}`}>
              {t.message}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
