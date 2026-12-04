import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Solo se simulan Supabase (sesión) y los servicios; páginas, hooks y navegación son reales.
const { auth, estado, servicios } = vi.hoisted(() => {
  const estado = { emitir: null }
  const auth = {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn((callback) => {
      estado.emitir = callback
      return { data: { subscription: { unsubscribe: vi.fn() } } }
    }),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
  }
  const servicios = { getPedidos: vi.fn(), obtenerRolPropio: vi.fn(), obtenerCatalogo: vi.fn() }
  return { auth, estado, servicios }
})

vi.mock('./services/supabaseClient.js', () => ({ supabase: { auth } }))
vi.mock('./services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: vi.fn(async () => ({ data: 'negocio-1', error: null })),
  getPedidos: servicios.getPedidos,
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))
vi.mock('./services/catalogoService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  obtenerRolPropio: servicios.obtenerRolPropio,
  obtenerCatalogo: servicios.obtenerCatalogo,
}))

import App from './App.jsx'

const sesionDe = (id) => ({ access_token: `t-${id}`, user: { id, email: `${id}@ejemplo.com` } })
const pedido = (id, folio, estadoPedido, cliente) => ({
  id,
  negocioId: 'negocio-1',
  folio,
  fechaHora: `2026-11-11T1${folio}:00:00Z`,
  cliente: { nombre: cliente, telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: 'Algo',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: estadoPedido,
})
const producto = (id, nombre) => ({
  id,
  negocioId: 'negocio-1',
  categoriaId: null,
  nombre,
  sku: null,
  descripcion: '',
  unidadVenta: 'kg',
  precioVigente: '189.50',
  estado: 'activo',
  creadoEn: null,
  actualizadoEn: null,
})

const rolOk = (rol = 'empleado') => ({ data: { rol, negocioId: 'negocio-1' }, error: null })
const catalogoOk = (...nombres) => ({
  data: { productos: nombres.map((n, i) => producto(`prod-${n}-${i}`, n)), categorias: [] },
  error: null,
})

function configurar({ sesion = sesionDe('u1'), rol = rolOk(), catalogo = catalogoOk('Lomo de res') } = {}) {
  auth.getSession.mockResolvedValue({ data: { session: sesion }, error: null })
  servicios.obtenerRolPropio.mockResolvedValue(rol)
  servicios.obtenerCatalogo.mockResolvedValue(catalogo)
  servicios.getPedidos.mockResolvedValue({
    data: [pedido('p2', 2, 'pendiente', 'Cliente Pendiente'), pedido('p1', 1, 'preparado', 'Cliente Listo')],
    error: null,
  })
}

const botonNav = (nombre) => within(screen.getByRole('navigation', { name: 'Módulos' })).getByRole('button', { name: nombre })
const irA = (nombre) => fireEvent.click(botonNav(nombre))

async function montar(opciones) {
  configurar(opciones)
  const vista = render(<App />)
  await screen.findByText('Cliente Pendiente')
  return vista
}

const enfocables = (raiz) =>
  [...raiz.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')].filter(
    (e) => !e.closest('[hidden]') && e.getAttribute('tabindex') !== '-1' && !e.disabled,
  )

beforeEach(() => {
  vi.clearAllMocks()
  estado.emitir = null
})

describe('Navegación entre Pedidos y Catálogo', () => {
  it('ofrece exactamente Pedidos y Catálogo, con Pedidos como destino inicial', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })

    const botones = within(screen.getByRole('navigation', { name: 'Módulos' })).getAllByRole('button')
    expect(botones.map((b) => b.textContent)).toEqual(['Pedidos', 'Catálogo'])
    expect(botonNav('Pedidos')).toHaveAttribute('aria-current', 'page')
    expect(botonNav('Catálogo')).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeVisible()
  })

  it('el destino actual se marca con negrita y subrayado, además del color', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })

    expect(botonNav('Pedidos')).toHaveClass('font-bold', 'border-b-4')
    irA('Catálogo')
    expect(botonNav('Catálogo')).toHaveAttribute('aria-current', 'page')
    expect(botonNav('Catálogo')).toHaveClass('font-bold', 'border-b-4')
    expect(botonNav('Pedidos')).not.toHaveAttribute('aria-current')
    expect(botonNav('Pedidos')).not.toHaveClass('font-bold')
  })

  it('la barra de navegación admite varias líneas (flex-wrap)', async () => {
    await montar()
    const lista = (await screen.findByRole('navigation', { name: 'Módulos' })).querySelector('ul')
    expect(lista).toHaveClass('flex-wrap')
  })

  it('cambia de módulo sin recargar y muestra el catálogo del usuario', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })

    irA('Catálogo')
    expect(await screen.findByRole('heading', { name: 'Catálogo' })).toBeVisible()
    expect(await screen.findByText('Lomo de res')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Pedidos' })).not.toBeInTheDocument()

    irA('Pedidos')
    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Catálogo' })).not.toBeInTheDocument()
  })

  it('la página oculta no expone controles ni foco ni avisos a tecnologías de apoyo', async () => {
    const { container } = await montar({ rol: rolOk('administrador') })
    await screen.findByRole('button', { name: 'Catálogo' })

    // Con Pedidos visible, el Catálogo no es alcanzable.
    expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /Buscar/i })).not.toBeInTheDocument()
    expect(screen.getByTestId('modulo-catalogo')).not.toBeVisible()
    expect(enfocables(container).every((e) => !screen.getByTestId('modulo-catalogo').contains(e))).toBe(true)
    const estadosCatalogo = within(screen.getByTestId('modulo-catalogo'))
    expect(estadosCatalogo.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('cell', { name: 'Lomo de res' })).not.toBeInTheDocument()

    // Con Catálogo visible, ningún control de Pedidos es alcanzable.
    irA('Catálogo')
    await screen.findByText('Lomo de res')
    expect(screen.queryByRole('button', { name: 'Nuevo pedido' })).not.toBeInTheDocument()
    // Un solo "Cerrar sesión" accesible: el del Catálogo (el de Pedidos está oculto).
    expect(screen.getAllByRole('button', { name: 'Cerrar sesión' })).toHaveLength(1)
    expect(screen.getByTestId('modulo-catalogo')).toContainElement(
      screen.getByRole('button', { name: 'Cerrar sesión' }),
    )
    expect(screen.queryByRole('radio', { name: 'Preparados' })).not.toBeInTheDocument()
    expect(screen.getByTestId('modulo-pedidos')).not.toBeVisible()
    expect(enfocables(container).every((e) => !screen.getByTestId('modulo-pedidos').contains(e))).toBe(true)
    expect(screen.getByRole('button', { name: 'Nuevo producto' })).toBeVisible()
  })

  it('conserva el filtro y la página de Pedidos al ir al Catálogo y volver', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })

    fireEvent.click(screen.getByRole('radio', { name: 'Preparados' }))
    expect(screen.queryByText('Cliente Pendiente')).not.toBeInTheDocument()
    const llamadas = servicios.getPedidos.mock.calls.length

    irA('Catálogo')
    await screen.findByText('Lomo de res')
    irA('Pedidos')

    expect(screen.getByRole('radio', { name: 'Preparados' })).toBeChecked()
    expect(screen.getByText('Cliente Listo')).toBeVisible()
    expect(screen.queryByText('Cliente Pendiente')).not.toBeInTheDocument()
    expect(servicios.getPedidos.mock.calls.length).toBe(llamadas)
  })

  it('sin membresía no muestra la navegación ni consulta el catálogo', async () => {
    configurar({ rol: { data: null, error: 'No perteneces a ninguna carnicería.', sinMembresia: true } })
    render(<App />)
    await screen.findByText('Cliente Pendiente')
    await act(async () => {})

    expect(servicios.obtenerRolPropio).toHaveBeenCalled()
    expect(screen.queryByRole('navigation', { name: 'Módulos' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('modulo-catalogo')).not.toBeInTheDocument()
    expect(servicios.obtenerCatalogo).not.toHaveBeenCalled()
  })
})

describe('Cierre de sesión desde el Catálogo', () => {
  async function abrirCatalogo() {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })
    irA('Catálogo')
    await screen.findByText('Lomo de res')
  }
  const cerrar = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })

  it('muestra la marca y cierra la sesión con el estado "Cerrando sesión…"', async () => {
    await abrirCatalogo()
    expect(within(screen.getByTestId('modulo-catalogo')).getByText('CarniFlow')).toBeVisible()

    let terminar
    auth.signOut.mockReturnValue(new Promise((r) => (terminar = r)))
    await cerrar()
    expect(screen.getByRole('button', { name: 'Cerrando sesión…' })).toBeDisabled()
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    await act(async () => {
      estado.emitir('SIGNED_OUT', null)
      terminar({ error: null })
    })
    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeInTheDocument()
  })

  it('si el cierre falla muestra el error en role="alert" y conserva el Catálogo', async () => {
    await abrirCatalogo()
    auth.signOut.mockResolvedValue({
      error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
    })
    await cerrar()
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cerrar la sesión')
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
    expect(screen.getByText('Lomo de res')).toBeVisible()
  })
})

describe('Fallo al leer el rol', () => {
  it('sin afectar a Pedidos, el Catálogo avisa en role="alert" y permite reintentar', async () => {
    configurar({ rol: { data: null, error: 'No se pudo cargar el catálogo.' } })
    render(<App />)
    await screen.findByText('Cliente Pendiente')
    await screen.findByRole('button', { name: 'Catálogo' })
    expect(screen.getByRole('heading', { name: 'Pedidos' })).toBeVisible()

    irA('Catálogo')
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo determinar tu rol')
    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument()

    servicios.obtenerRolPropio.mockResolvedValue(rolOk('administrador'))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: 'Nuevo producto' })).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Cierre de sesión y datos entre cuentas', () => {
  const cerrar = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })

  async function iniciar(id) {
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: `${id}@ejemplo.com` } })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'contrasena-de-prueba' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    })
  }

  it.each([
    ['otro usuario', 'u2'],
    ['el mismo usuario', 'u1'],
  ])('tras cerrar sesión e iniciar como %s no quedan datos anteriores', async (_nombre, siguiente) => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })
    irA('Catálogo')
    await screen.findByText('Lomo de res')
    irA('Pedidos')

    auth.signOut.mockImplementation(async () => {
      estado.emitir('SIGNED_OUT', null)
      return { error: null }
    })
    await cerrar()
    await screen.findByRole('heading', { name: 'Iniciar sesión' })
    expect(screen.queryByText('Cliente Pendiente')).not.toBeInTheDocument()
    expect(screen.queryByText('Lomo de res')).not.toBeInTheDocument()

    // Las nuevas respuestas quedan pendientes: hasta que lleguen no debe verse nada anterior.
    let respuestaPedidos
    let respuestaCatalogo
    servicios.getPedidos.mockReturnValue(new Promise((r) => (respuestaPedidos = r)))
    servicios.obtenerCatalogo.mockReturnValue(new Promise((r) => (respuestaCatalogo = r)))
    auth.signInWithPassword.mockResolvedValue({
      data: { session: sesionDe(siguiente), user: sesionDe(siguiente).user },
      error: null,
    })
    await iniciar(siguiente)

    expect(await screen.findByRole('heading', { name: 'Pedidos' })).toBeVisible()
    expect(screen.queryByText('Cliente Pendiente')).not.toBeInTheDocument()
    expect(screen.queryByText('Lomo de res')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Catálogo' })).toHaveTextContent('Catálogo')
    expect(botonNav('Pedidos')).toHaveAttribute('aria-current', 'page')

    irA('Catálogo')
    expect(screen.queryByText('Lomo de res')).not.toBeInTheDocument()

    await act(async () => {
      respuestaPedidos({ data: [pedido('n1', 1, 'pendiente', 'Cliente Nuevo')], error: null })
      respuestaCatalogo(catalogoOk('Costilla nueva'))
    })
    expect(await screen.findByText('Costilla nueva')).toBeVisible()
    expect(screen.queryByText('Lomo de res')).not.toBeInTheDocument()
    irA('Pedidos')
    expect(screen.getByText('Cliente Nuevo')).toBeVisible()
    expect(screen.queryByText('Cliente Pendiente')).not.toBeInTheDocument()
  })
})

describe('Recarga del Catálogo al volver a abrirlo (Decisión S10)', () => {
  it('lo consulta la primera vez que se muestra y de nuevo cada vez que se vuelve a él', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })
    // Montado pero oculto: todavía no se consulta.
    expect(servicios.obtenerCatalogo).not.toHaveBeenCalled()

    irA('Catálogo')
    await screen.findByText('Lomo de res')
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(1)

    irA('Pedidos')
    servicios.obtenerCatalogo.mockResolvedValue(catalogoOk('Lomo de res', 'Costilla fresca'))
    irA('Catálogo')
    expect(await screen.findByText('Costilla fresca')).toBeVisible()
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(2)

    irA('Pedidos')
    irA('Catálogo')
    await act(async () => {})
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(3)
  })

  it('al volver conserva la búsqueda y no vuelve a consultar Pedidos', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })
    irA('Catálogo')
    await screen.findByText('Lomo de res')
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'costilla' } })
    const consultasPedidos = servicios.getPedidos.mock.calls.length

    irA('Pedidos')
    servicios.obtenerCatalogo.mockResolvedValue(catalogoOk('Lomo de res', 'Costilla fresca'))
    irA('Catálogo')

    expect(await screen.findByText('Costilla fresca')).toBeVisible()
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('Buscar producto')).toHaveValue('costilla')
    expect(screen.queryByText('Lomo de res')).not.toBeInTheDocument()
    expect(servicios.getPedidos.mock.calls.length).toBe(consultasPedidos)
  })

  it('no lanza una segunda consulta si la anterior sigue en curso', async () => {
    await montar()
    await screen.findByRole('button', { name: 'Catálogo' })
    let responder
    servicios.obtenerCatalogo.mockReturnValue(new Promise((r) => (responder = r)))

    irA('Catálogo')
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(1)
    irA('Pedidos')
    irA('Catálogo')
    irA('Pedidos')
    irA('Catálogo')
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(1)

    await act(async () => responder(catalogoOk('Lomo de res')))
    expect(await screen.findByText('Lomo de res')).toBeVisible()
    expect(servicios.obtenerCatalogo).toHaveBeenCalledTimes(1)
  })
})
