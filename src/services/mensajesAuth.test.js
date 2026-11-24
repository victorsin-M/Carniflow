import { describe, expect, it } from 'vitest'
import { MENSAJE_SESION_EXPIRADA, mensajeErrorAuth } from './mensajesAuth.js'

describe('mensajeErrorAuth', () => {
  it.each([
    [{ code: 'invalid_credentials', status: 400 }, 'Correo o contraseña incorrectos.'],
    [{ status: 400, message: 'Invalid login credentials' }, 'Correo o contraseña incorrectos.'],
    [{ code: 'email_not_confirmed', status: 400 }, 'Tu correo aún no ha sido confirmado'],
    [{ code: 'user_banned', status: 400 }, 'Tu cuenta está deshabilitada'],
    [{ code: 'over_request_rate_limit', status: 429 }, 'Demasiados intentos'],
    [{ status: 429 }, 'Demasiados intentos'],
    [{ name: 'AuthRetryableFetchError', status: 0 }, 'No se pudo conectar con el servidor'],
    [new TypeError('Failed to fetch'), 'No se pudo conectar con el servidor'],
    [{ status: 500, message: 'Database error querying schema' }, 'Ocurrió un error inesperado'],
    [null, 'Ocurrió un error inesperado'],
    [undefined, 'Ocurrió un error inesperado'],
  ])('traduce %o', (error, esperado) => {
    expect(mensajeErrorAuth(error)).toContain(esperado)
  })

  it('nunca devuelve el mensaje crudo del servidor', () => {
    const crudo = 'Database error querying schema: relation auth.users ...'
    expect(mensajeErrorAuth({ status: 500, message: crudo })).not.toContain('Database error')
  })

  it('el aviso de expiración coincide con design.md', () => {
    expect(MENSAJE_SESION_EXPIRADA).toBe('Tu sesión ha expirado. Por favor inicia sesión de nuevo.')
  })
})