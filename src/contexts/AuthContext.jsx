import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../services/supabaseClient.js'
import {
  MENSAJE_ERROR_CIERRE,
  MENSAJE_SESION_EXPIRADA,
  mensajeErrorAuth,
} from '../services/mensajesAuth.js'

/**
 * Contexto global de autenticación.
 *
 * Solo refleja la sesión de Supabase Auth. No guarda contraseñas ni tokens por
 * su cuenta: el SDK persiste la sesión y renueva el token (ver supabaseClient.js).
 *
 * Importante: una sesión activa solo prueba la identidad del empleado. La
 * pertenencia a una carnicería se verifica aparte (empleados_negocios + RLS).
 */
// eslint-disable-next-line react-refresh/only-export-components -- lo consume useAuth
export const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [sesion, setSesion] = useState(null)
  const [cargandoSesion, setCargandoSesion] = useState(true)
  const [avisoSesion, setAvisoSesion] = useState(null)

  // Permiten distinguir un cierre pedido por el empleado de una sesión expirada.
  const cierreSolicitado = useRef(false)
  const habiaSesion = useRef(false)

  const aplicarSesion = useCallback((nueva) => {
    habiaSesion.current = Boolean(nueva)
    setSesion(nueva ?? null)
  }, [])

  useEffect(() => {
    let activo = true

    // Recupera la sesión persistida al recargar la página.
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (activo) aplicarSesion(error ? null : data?.session)
      })
      .catch(() => {
        if (activo) aplicarSesion(null)
      })
      .finally(() => {
        if (activo) setCargandoSesion(false)
      })

    // Reacciona a inicios de sesión, renovaciones, cierres y expiraciones.
    // No se llaman otros métodos de Supabase dentro de este callback.
    const { data } = supabase.auth.onAuthStateChange((evento, nueva) => {
      if (!activo) return
      if (evento === 'SIGNED_OUT') {
        if (habiaSesion.current && !cierreSolicitado.current) {
          setAvisoSesion(MENSAJE_SESION_EXPIRADA)
        }
        cierreSolicitado.current = false
      }
      if (evento === 'SIGNED_IN') setAvisoSesion(null)
      aplicarSesion(nueva)
    })

    return () => {
      activo = false
      data?.subscription?.unsubscribe()
    }
  }, [aplicarSesion])

  const login = useCallback(
    async (correo, contrasena) => {
      setAvisoSesion(null)
      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: correo,
          password: contrasena,
        })
        if (error || !data?.session) {
          return { ok: false, error: mensajeErrorAuth(error) }
        }
        aplicarSesion(data.session)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: mensajeErrorAuth(error) }
      }
    },
    [aplicarSesion],
  )

  const logout = useCallback(async () => {
    cierreSolicitado.current = true
    setAvisoSesion(null)
    // Alcance local: solo cierra la sesión de este navegador, no las del mismo
    // empleado en otros dispositivos. El SDK elimina primero la sesión local y
    // después intenta revocar el token en el servidor (best-effort).
    let fallo
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      fallo = Boolean(error)
    } catch {
      fallo = true
    }
    if (!fallo) {
      aplicarSesion(null)
      return { ok: true }
    }
    // Si falló la revocación pero la sesión local ya no existe, el cierre sí
    // ocurrió: se trata como correcto. Solo es fallo si la sesión sigue
    // presente o no se puede confirmar.
    try {
      const { data, error } = await supabase.auth.getSession()
      if (!error && !data?.session) {
        aplicarSesion(null)
        return { ok: true }
      }
    } catch {
      // No se pudo confirmar: se informa el fallo.
    }
    cierreSolicitado.current = false
    return { ok: false, error: MENSAJE_ERROR_CIERRE }
  }, [aplicarSesion])

  const valor = useMemo(
    () => ({
      empleado: sesion?.user ?? null,
      sesionActiva: Boolean(sesion),
      cargandoSesion,
      avisoSesion,
      login,
      logout,
    }),
    [sesion, cargandoSesion, avisoSesion, login, logout],
  )

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}