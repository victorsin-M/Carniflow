import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const simulado = vi.hoisted(() => ({
  auth: { empleado: null, sesionActiva: false },
  obtenerRolPropio: vi.fn(),
}))

vi.mock('./useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../services/catalogoService.js', () => ({ obtenerRolPropio: simulado.obtenerRolPropio }))

import { useRol } from './useRol.js'

const iniciarSesion = (id) => {
  simulado.auth = { empleado: { id }, sesionActiva: true }
}
const cerrarSesion = () => {
  simulado.auth = { empleado: null, sesionActiva: false }
}
const membresia = (rol) => ({ data: { rol, negocioId: 'n1' }, error: null })

function diferido() {
  let resolver
  const promesa = new Promise((resolve) => {
    resolver = resolve
  })
  return { promesa, resolver }
}

beforeEach(() => {
  vi.clearAllMocks()
  cerrarSesion()
})

describe('useRol', () => {
  it('sin sesión no consulta y no es administrador', () => {
    const { result } = renderHook(() => useRol())
    expect(simulado.obtenerRolPropio).not.toHaveBeenCalled()
    expect(result.current).toEqual({
      rol: null,
      esAdministrador: false,
      cargando: false,
      error: null,
      sinMembresia: false,
      reintentar: expect.any(Function),
    })
  })

  it('distingue la falta de membresía de un fallo de lectura', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValueOnce({ data: null, error: 'Sin carnicería.', sinMembresia: true })
    const { result } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.sinMembresia).toBe(true)
  })

  it('reintentar vuelve a consultar y recupera el rol tras un fallo', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValueOnce({ data: null, error: 'Fallo de red.' })
    const { result } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.error).toBe('Fallo de red.'))
    expect(result.current.sinMembresia).toBe(false)

    simulado.obtenerRolPropio.mockResolvedValueOnce(membresia('administrador'))
    act(() => result.current.reintentar())
    expect(result.current.cargando).toBe(true)
    expect(result.current.error).toBeNull()
    await waitFor(() => expect(result.current.esAdministrador).toBe(true))
    expect(result.current.error).toBeNull()
    expect(simulado.obtenerRolPropio).toHaveBeenCalledTimes(2)
  })

  it('carga el rol de administrador con una sola consulta', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValue(membresia('administrador'))
    const { result, rerender } = renderHook(() => useRol())
    expect(result.current.cargando).toBe(true)
    expect(result.current.esAdministrador).toBe(false)
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.rol).toBe('administrador')
    expect(result.current.esAdministrador).toBe(true)
    rerender()
    expect(simulado.obtenerRolPropio).toHaveBeenCalledTimes(1)
  })

  it('el empleado no es administrador', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValue(membresia('empleado'))
    const { result } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.rol).toBe('empleado')
    expect(result.current.esAdministrador).toBe(false)
  })

  it('si falla o no hay membresía, rol null, sin administrador y con error', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValue({ data: null, error: 'No hay una carnicería asociada a tu cuenta.' })
    const { result } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.rol).toBeNull()
    expect(result.current.esAdministrador).toBe(false)
    expect(result.current.error).toBe('No hay una carnicería asociada a tu cuenta.')
  })

  it('un rol no reconocido o una excepción no dan permisos', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockRejectedValue(new Error('x'))
    const { result } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.cargando).toBe(false))
    expect(result.current.esAdministrador).toBe(false)
    expect(result.current.error).toEqual(expect.any(String))
  })

  it('otro usuario: descarta el rol anterior en el mismo render y descarta la respuesta tardía', async () => {
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValueOnce(membresia('administrador'))
    const { result, rerender } = renderHook(() => useRol())
    await waitFor(() => expect(result.current.esAdministrador).toBe(true))

    const tardia = diferido()
    simulado.obtenerRolPropio.mockReturnValueOnce(tardia.promesa)
    iniciarSesion('u2')
    rerender()
    expect(result.current.esAdministrador).toBe(false)
    expect(result.current.rol).toBeNull()
    expect(result.current.cargando).toBe(true)

    iniciarSesion('u3')
    simulado.obtenerRolPropio.mockResolvedValueOnce(membresia('empleado'))
    rerender()
    await waitFor(() => expect(result.current.rol).toBe('empleado'))
    tardia.resolver(membresia('administrador'))
    await Promise.resolve()
    expect(result.current.rol).toBe('empleado')
  })

  it('mismo usuario que vuelve a entrar: nueva consulta y respuesta anterior ignorada', async () => {
    iniciarSesion('u1')
    const primera = diferido()
    simulado.obtenerRolPropio.mockReturnValueOnce(primera.promesa)
    const { result, rerender } = renderHook(() => useRol())

    cerrarSesion()
    rerender()
    expect(result.current.cargando).toBe(false)
    iniciarSesion('u1')
    simulado.obtenerRolPropio.mockResolvedValueOnce(membresia('empleado'))
    rerender()
    await waitFor(() => expect(result.current.rol).toBe('empleado'))
    expect(simulado.obtenerRolPropio).toHaveBeenCalledTimes(2)

    primera.resolver(membresia('administrador'))
    await Promise.resolve()
    expect(result.current.rol).toBe('empleado')
    expect(result.current.esAdministrador).toBe(false)
  })
})
