// Mensajes de autenticación para el empleado. Nunca se muestran mensajes crudos
// del servidor ni detalles técnicos.

export const MENSAJE_SESION_EXPIRADA =
  'Tu sesión ha expirado. Por favor inicia sesión de nuevo.'

export const MENSAJE_ERROR_CIERRE =
  'No se pudo cerrar la sesión. Revisa tu conexión e inténtalo de nuevo.'

const MENSAJE_GENERICO = 'Ocurrió un error inesperado. Inténtalo de nuevo más tarde.'

/**
 * Traduce un error de Supabase Auth (o de red) a un mensaje comprensible.
 * @param {unknown} error
 * @returns {string}
 */
export function mensajeErrorAuth(error) {
  if (!error || typeof error !== 'object') return MENSAJE_GENERICO

  const { code, status, name, message = '' } = error

  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'Correo o contraseña incorrectos.'
  }
  if (code === 'email_not_confirmed') {
    return 'Tu correo aún no ha sido confirmado. Contacta al administrador.'
  }
  if (code === 'user_banned') {
    return 'Tu cuenta está deshabilitada. Contacta al administrador.'
  }
  if (code === 'over_request_rate_limit' || status === 429) {
    return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
  }
  if (name === 'AuthRetryableFetchError' || status === 0 || error instanceof TypeError) {
    return 'No se pudo conectar con el servidor. Revisa tu conexión a internet.'
  }
  return MENSAJE_GENERICO
}