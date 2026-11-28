import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Supabase simulado: ninguna prueba hace llamadas de red ni toca la base de datos.
const { auth, estado } = vi.hoisted(() => {
  const estado = { emitir: null, unsubscribe: vi.fn() }
  const auth = {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn((callback) => {
      estado.emitir = callback
      return { data: { subscription: { unsubscribe: estado.unsubscribe } } }
    }),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
  }
  return { auth, estado }
})

vi.mock('./services/supabaseClient.js', () => ({ supabase: { auth } }))

// Con sesión, PedidosPage consulta la carnicería y sus pedidos: también se simula.
vi.mock('./services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: vi.fn(async () => ({ data: 'negocio-falso-1', error: null })),
  getPedidos: vi.fn(async () => ({ data: [], error: null })),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

import App from './App.jsx'
import { suscribirPedidos } from './services/pedidosService.js'
import { useAuth } from './hooks/useAuth.js'

const SESION = {
  access_token: 'token-falso',
  user: { id: 'usuario-falso-1', email: 'empleado@ejemplo.com' },
}

const sinSesion = () =>
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
const conSesion = () =>
  auth.getSession.mockResolvedValue({ data: { session: SESION }, error: null })

const errorAuth = (props) => ({ name: 'AuthApiError', status: 400, message: '', ...props })

function llenarFormulario(correo, contrasena) {
  fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: correo } })
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: contrasena } })
}

async function enviar() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
  })
}

const tituloLogin = () => screen.findByRole('heading', { name: 'Iniciar sesión' })
// Espera también a que termine la carga de pedidos para no dejar actualizaciones pendientes.
const tituloSesion = async () => {
  const titulo = await screen.findByRole('heading', { name: 'Pedidos' })
  await screen.findByText('No hay pedidos registrados.')
  return titulo
}

beforeEach(() => {
  vi.clearAllMocks()
  estado.emitir = null
})

describe('Protección de la interfaz y recuperación de sesión', () => {
  it('muestra la pantalla de carga mientras recupera la sesión, sin mostrar el login', () => {
    auth.getSession.mockReturnValue(new Promise(() => {}))
    render(<App />)

    expect(screen.getByRole('status')).toHaveTextContent('Cargando')
    expect(screen.queryByLabelText('Contraseña')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Pedidos' })).not.toBeInTheDocument()
  })

  it('sin sesión solo muestra el inicio de sesión', async () => {
    sinSesion()
    render(<App />)

    expect(await tituloLogin()).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Pedidos' })).not.toBeInTheDocument()
  })

  it('si getSession falla, trata al usuario como no autenticado', async () => {
    auth.getSession.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<App />)

    expect(await tituloLogin()).toBeInTheDocument()
  })

  it('recupera la sesión persistida al recargar la página', async () => {
    conSesion()
    render(<App />)

    expect(await tituloSesion()).toBeInTheDocument()
    expect(screen.queryByLabelText('Contraseña')).not.toBeInTheDocument()
  })

  it('la página de pedidos no muestra datos sensibles de la sesión ni del negocio', async () => {
    conSesion()
    const { container } = render(<App />)
    await tituloSesion()

    expect(container).not.toHaveTextContent('empleado@ejemplo.com')
    expect(container).not.toHaveTextContent('usuario-falso-1')
    expect(container).not.toHaveTextContent('token-falso')
    expect(container).not.toHaveTextContent('negocio-falso-1')
  })

  it('cancela la suscripción a cambios de sesión al desmontar', async () => {
    sinSesion()
    const { unmount } = render(<App />)
    await tituloLogin()

    unmount()
    expect(estado.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('useAuth fuera de AuthProvider lanza un error claro', () => {
    const consola = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useAuth())).toThrow(/AuthProvider/)
    consola.mockRestore()
  })
})

describe('Inicio de sesión', () => {
  beforeEach(sinSesion)

  it('con credenciales válidas llama a signInWithPassword y muestra la sesión iniciada', async () => {
    auth.signInWithPassword.mockResolvedValue({
      data: { session: SESION, user: SESION.user },
      error: null,
    })
    render(<App />)
    await tituloLogin()

    llenarFormulario('  empleado@ejemplo.com  ', 'contrasena-de-prueba')
    await enviar()

    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'empleado@ejemplo.com',
      password: 'contrasena-de-prueba',
    })
    expect(await tituloSesion()).toBeInTheDocument()
  })

  it('con credenciales incorrectas muestra un mensaje claro y limpia la contraseña', async () => {
    auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: errorAuth({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
    })
    render(<App />)
    await tituloLogin()

    llenarFormulario('empleado@ejemplo.com', 'incorrecta')
    await enviar()

    expect(screen.getByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.')
    expect(screen.getByLabelText('Contraseña')).toHaveValue('')
    expect(screen.getByLabelText('Correo electrónico')).toHaveValue('empleado@ejemplo.com')
    expect(screen.queryByRole('heading', { name: 'Pedidos' })).not.toBeInTheDocument()
  })

  it('ante un error de red muestra un mensaje de conexión', async () => {
    auth.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
    })
    render(<App />)
    await tituloLogin()

    llenarFormulario('empleado@ejemplo.com', 'contrasena-de-prueba')
    await enviar()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo conectar con el servidor')
  })

  it('si signInWithPassword lanza una excepción, no rompe la pantalla', async () => {
    auth.signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<App />)
    await tituloLogin()

    llenarFormulario('empleado@ejemplo.com', 'contrasena-de-prueba')
    await enviar()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo conectar con el servidor')
    expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeEnabled()
  })

  it('deshabilita el botón y los campos mientras procesa el inicio de sesión', async () => {
    let responder
    auth.signInWithPassword.mockReturnValue(new Promise((r) => (responder = r)))
    render(<App />)
    await tituloLogin()

    llenarFormulario('empleado@ejemplo.com', 'contrasena-de-prueba')
    await enviar()

    expect(screen.getByRole('button', { name: 'Iniciando sesión…' })).toBeDisabled()
    expect(screen.getByLabelText('Correo electrónico')).toBeDisabled()
    expect(screen.getByLabelText('Contraseña')).toBeDisabled()

    await act(async () => {
      responder({
        data: { session: null, user: null },
        error: errorAuth({ code: 'invalid_credentials' }),
      })
    })
    expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeEnabled()
  })

  it('valida campos vacíos sin llamar a Supabase', async () => {
    render(<App />)
    await tituloLogin()

    await enviar()

    expect(screen.getByRole('alert')).toHaveTextContent('Ingresa tu correo y tu contraseña.')
    expect(auth.signInWithPassword).not.toHaveBeenCalled()
  })

  it('valida el formato del correo sin llamar a Supabase', async () => {
    render(<App />)
    await tituloLogin()

    llenarFormulario('no-es-un-correo', 'contrasena-de-prueba')
    await enviar()

    expect(screen.getByRole('alert')).toHaveTextContent('Ingresa un correo electrónico válido.')
    expect(auth.signInWithPassword).not.toHaveBeenCalled()
  })
})

describe('Cierre de sesión y expiración', () => {
  beforeEach(conSesion)

  const clicCerrar = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })

  it('cerrar sesión llama a signOut con alcance local y vuelve al login sin aviso de expiración', async () => {
    auth.signOut.mockImplementation(async () => {
      estado.emitir('SIGNED_OUT', null)
      return { error: null }
    })
    render(<App />)
    await tituloSesion()

    await clicCerrar()

    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(await tituloLogin()).toBeInTheDocument()
    expect(screen.queryByText(/ha expirado/)).not.toBeInTheDocument()
  })

  it('cerrar sesión cancela la suscripción en tiempo real al desmontar la página', async () => {
    const cancelar = vi.fn(() => Promise.resolve())
    suscribirPedidos.mockReturnValueOnce(cancelar)
    auth.signOut.mockImplementation(async () => {
      estado.emitir('SIGNED_OUT', null)
      return { error: null }
    })
    render(<App />)
    await tituloSesion()

    await clicCerrar()

    expect(await tituloLogin()).toBeInTheDocument()
    expect(cancelar).toHaveBeenCalled()
  })

  it('si falla la revocación en el servidor pero la sesión local ya se eliminó, cierra sin error ni aviso', async () => {
    auth.signOut.mockImplementation(async () => {
      estado.emitir('SIGNED_OUT', null)
      return {
        error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
      }
    })
    render(<App />)
    await tituloSesion()
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null })

    await clicCerrar()

    expect(await tituloLogin()).toBeInTheDocument()
    expect(screen.queryByText(/No se pudo cerrar la sesión/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ha expirado/)).not.toBeInTheDocument()
  })

  it('si signOut falla sin emitir evento pero getSession ya no devuelve sesión, cierra como correcto', async () => {
    auth.signOut.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<App />)
    await tituloSesion()
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null })

    await clicCerrar()

    expect(await tituloLogin()).toBeInTheDocument()
    expect(screen.queryByText(/No se pudo cerrar la sesión/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ha expirado/)).not.toBeInTheDocument()
  })

  it('si falla el cierre y la sesión local sigue presente, informa el error y conserva la pantalla', async () => {
    auth.signOut.mockResolvedValue({
      error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
    })
    render(<App />)
    await tituloSesion()

    await clicCerrar()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cerrar la sesión')
    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
  })
  it('si la sesión expira, vuelve al login con un aviso', async () => {
    render(<App />)
    await tituloSesion()

    act(() => estado.emitir('SIGNED_OUT', null))

    expect(await tituloLogin()).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tu sesión ha expirado. Por favor inicia sesión de nuevo.',
    )
  })

  it('una renovación de token mantiene la sesión activa', async () => {
    render(<App />)
    await tituloSesion()

    act(() => estado.emitir('TOKEN_REFRESHED', { ...SESION, access_token: 'token-renovado' }))

    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeInTheDocument()
  })
})