import { Router } from 'express'
import {
  register,
  login,
  refresh,
  logout,
  me,
  verifyEmail,
  resendVerification,
  checkVerification,
  forgotPassword,
  resetPassword,
  changeEmail,
  confirmEmailChange,
  changePassword,
} from '../controllers/auth.controller.js'
import { isAuth } from '../middleware/auth.middleware.js'
import { acceptInvitation } from '../controllers/staff-invitation.controller.js'
import { acceptInvitation as acceptInvitationValidator } from '../validators/staff.validator.js'
import { validate } from '../middleware/validate.js'
import {
  authLoginLimiter,
  authRegisterLimiter,
  authRefreshLimiter,
  emailVerifyLimiter,
  passwordResetRequestLimiter,
  passwordResetConfirmLimiter,
  authIpLimiter,
  loginIpLimiter,
  accountChangeLimiter,
} from '../middleware/rateLimit.middleware.js'
import {
  register as registerValidator,
  login as loginValidator,
  resendVerification as resendVerificationValidator,
  forgotPassword as forgotPasswordValidator,
  resetPassword as resetPasswordValidator,
  changeEmail as changeEmailValidator,
  changePassword as changePasswordValidator,
} from '../validators/auth.validator.js'

const router = Router()

router.post('/register',            authIpLimiter, authRegisterLimiter, validate(registerValidator), register)
router.post('/login',               loginIpLimiter, authLoginLimiter,    validate(loginValidator),    login)
router.post('/refresh',             authRefreshLimiter,  refresh)
router.post('/logout',              logout)
router.get('/me',                   isAuth,              me)

// Verificación de email — pública (el link del correo no requiere login)
router.get('/verify-email',         verifyEmail)
router.post('/resend-verification', authIpLimiter, emailVerifyLimiter, validate(resendVerificationValidator), resendVerification)
router.get('/verification-status',  isAuth,              checkVerification)

// Recuperación de contraseña por OTP — público, rate-limited
router.post('/forgot-password',     authIpLimiter, passwordResetRequestLimiter, validate(forgotPasswordValidator), forgotPassword)
// Invitación al equipo (supervisores/colaboradores): crear la contraseña.
router.post('/accept-invitation',   passwordResetConfirmLimiter, validate(acceptInvitationValidator), acceptInvitation)
router.post('/reset-password',      passwordResetConfirmLimiter, validate(resetPasswordValidator),  resetPassword)

// Cambios de la propia cuenta
router.post('/change-email',          isAuth, accountChangeLimiter, validate(changeEmailValidator), changeEmail)
// Público: el enlace llega al correo nuevo y puede abrirse sin sesión.
router.post('/confirm-email-change',  authIpLimiter, confirmEmailChange)
router.post('/change-password',       isAuth, accountChangeLimiter, validate(changePasswordValidator), changePassword)

// La gestión de roles vive en /api/v1/admin/users/:id/role (sólo SUPER_ADMIN).

export default router
