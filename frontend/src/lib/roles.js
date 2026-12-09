export const isAdminRole = (role) => role === 'ADMIN' || role === 'SUPER_ADMIN'

// Equipo de la tienda: entra a /equipo, no al admin.
export const isStaffRole = (role) => role === 'SUPERVISOR' || role === 'COLLABORATOR'

export const ROLE_LABELS = {
  CUSTOMER: 'Cliente',
  ADMIN: 'Administrador',
  SUPER_ADMIN: 'Super administrador',
  SUPERVISOR: 'Supervisor',
  COLLABORATOR: 'Colaborador',
}
