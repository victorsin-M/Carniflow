import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth.js'
import { obtenerRolPropio } from '../services/catalogoService.js'

const MENSAJE_ROL = 'No se pudo comprobar tu rol. Se ocultan los controles de gestión.'

/**
 * Rol del usuario autenticado, solo para MOSTRAR u OCULTAR controles.
 *
 * Seguridad: este valor nunca autoriza nada. La autorización real está en el
 * backend (RLS y funciones SQL de la migración 006), que vuelve a comprobar el rol
 * en cada escritura. Si la lectura falla o no hay membresía, `esAdministrador` es
 * false y la interfaz no debe mostrar controles de gestión.
 *
 * Una sola consulta por sesión. La sesión se identifica con una generación que
 * cambia en cada cierre e inicio de sesión (también con el mismo usuario): el rol
 * de una sesión anterior no se ve ni un render y su respuesta tardía se descarta.
 * Sin sesión no se llama al servicio.
 *
 * @returns {{ rol: 'administrador' | 'empleado' | null, esAdministrador: boolean,
 *             cargando: boolean, error: string | null, sinMembresia: boolean,
 *             reintentar: () => void }}
 */
export function useRol() {
  const { empleado, sesionActiva } = useAuth()
  const idUsuario = sesionActiva ? (empleado?.id ?? null) : null

  const [identidad, setIdentidad] = useState({ usuario: idUsuario, generacion: 0 })
  let generacion = identidad.generacion
  if (identidad.usuario !== idUsuario) {
    generacion += 1
    setIdentidad({ usuario: idUsuario, generacion })
  }

  // { generacion, rol, error }
  const [resultado, setResultado] = useState(null)
  // Cada reintento manual vuelve a lanzar la consulta de la misma sesión.
  const [intento, setIntento] = useState(0)

  const reintentar = useCallback(() => {
    setResultado(null)
    setIntento((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!idUsuario) return undefined
    let vigente = true
    async function cargar() {
      let respuesta
      try {
        respuesta = await obtenerRolPropio()
      } catch {
        respuesta = { data: null, error: MENSAJE_ROL }
      }
      if (!vigente) return
      const rol = respuesta?.data?.rol
      const valido = !respuesta?.error && (rol === 'administrador' || rol === 'empleado')
      setResultado({
        generacion,
        rol: valido ? rol : null,
        error: valido ? null : (respuesta?.error ?? MENSAJE_ROL),
        sinMembresia: !valido && respuesta?.sinMembresia === true,
      })
    }
    cargar()
    return () => {
      vigente = false
    }
  }, [idUsuario, generacion, intento])

  const actual = idUsuario && resultado?.generacion === generacion ? resultado : null
  const rol = actual?.rol ?? null
  return {
    rol,
    esAdministrador: rol === 'administrador',
    cargando: Boolean(idUsuario) && !actual,
    error: actual?.error ?? null,
    // true solo si la consulta respondió que no hay membresía (no es un fallo de lectura).
    sinMembresia: actual?.sinMembresia ?? false,
    reintentar,
  }
}
