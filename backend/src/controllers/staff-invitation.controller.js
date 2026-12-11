import { acceptInvitation as accept } from '../services/staff.service.js'

export const acceptInvitation = async (req, res, next) => {
  try {
    await accept(req.body)
    res.json({ message: 'Tu contraseña quedó creada. Ya puedes iniciar sesión con tu correo.' })
  } catch (err) {
    next(err)
  }
}
