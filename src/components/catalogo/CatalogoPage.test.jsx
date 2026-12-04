import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const simulado = vi.hoisted(() => ({
  auth: { empleado: { id: 'u1' }, sesionActiva: true },
  obtenerRolPropio: vi.fn(),
  obtenerCatalogo: vi.fn(),
  obtenerHistorial: vi.fn(),
  crearProducto: vi.fn(),
  editarProducto: vi.fn(),
  cambiarPrecio: vi.fn(),
  cambiarEstado: vi.fn(),
  crearCategoria: vi.fn(),
  renombrarCategoria: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../../services/catalogoService.js', () => ({
  obtenerRolPropio: simulado.obtenerRolPropio,
  obtenerCatalogo: simulado.obtenerCatalogo,
  obtenerHistorial: simulado.obtenerHistorial,
  crearProducto: simulado.crearProducto,
  editarProducto: simulado.editarProducto,
  cambiarPrecio: simulado.cambiarPrecio,
  cambiarEstado: simulado.cambiarEstado,
  crearCategoria: simulado.crearCategoria,
  renombrarCategoria: simulado.renombrarCategoria,
}))

import CatalogoPage from './CatalogoPage.jsx'
import { MENSAJE_RESULTADO_INCIERTO } from './PrecioFormPanel.jsx'

const producto = (id, nombre, extra = {}) => ({
  id,
  negocioId: 'n1',
  categoriaId: null,
  nombre,
  sku: null,
  descripcion: '',
  unidadVenta: 'kilogramo',
  precioVigente: '100.00',
  estado: 'activo',
  ...extra,
})

const LISTA = [
  producto('p1', 'Arrachera', { categoriaId: 'c1', sku: 'ARR-1', precioVigente: '189.50' }),
  producto('p2', 'Bistec'),
  producto('p3', 'Chorizo', { estado: 'inactivo' }),
]
const CATEGORIAS = [{ id: 'c1', negocioId: 'n1', nombre: 'Res' }]
const catalogo = (productos = LISTA, categorias = CATEGORIAS) => ({
  data: { productos, categorias },
  error: null,
})
const rolDe = (rol) => ({ data: { rol, negocioId: 'n1' }, error: null })

function diferido() {
  let resolver
  const promesa = new Promise((resolve) => {
    resolver = resolve
  })
  return { promesa, resolver }
}

// Monta la página y espera a que la lista y el rol estén cargados.
async function montar(rol = 'administrador') {
  simulado.obtenerRolPropio.mockResolvedValue(rolDe(rol))
  const vista = render(<CatalogoPage />)
  await screen.findByText('Arrachera')
  if (rol === 'administrador') await screen.findByRole('button', { name: 'Nuevo producto' })
  else await waitFor(() => expect(simulado.obtenerRolPropio).toHaveBeenCalled())
  return vista
}

beforeEach(() => {
  vi.resetAllMocks()
  simulado.auth = { empleado: { id: 'u1' }, sesionActiva: true }
  simulado.obtenerRolPropio.mockResolvedValue(rolDe('administrador'))
  simulado.obtenerCatalogo.mockResolvedValue(catalogo())
})

describe('CatalogoPage: vistas por rol', () => {
  it('Empleado: solo consulta, búsqueda y filtros; sin controles de gestión ni inactivos', async () => {
    // El servidor (RLS) solo entrega productos activos al Empleado.
    simulado.obtenerCatalogo.mockResolvedValue(catalogo(LISTA.slice(0, 2)))
    await montar('empleado')
    expect(screen.getByRole('heading', { level: 1, name: 'Catálogo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument()
    expect(screen.getByLabelText('Buscar producto')).toBeInTheDocument()
    expect(screen.getByLabelText('Categoría')).toBeInTheDocument()
    expect(screen.getByText('Bistec')).toBeInTheDocument()
    expect(screen.queryByText('Chorizo')).not.toBeInTheDocument()
    for (const nombre of ['Nuevo producto', 'Categorías']) {
      expect(screen.queryByRole('button', { name: nombre })).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Estado' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^(Editar|Desactivar|Historial)/ })).not.toBeInTheDocument()
  })

  it('Administrador: controles, Estado en texto y acciones por fila', async () => {
    await montar()
    expect(screen.getByRole('button', { name: 'Categorías' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup')).toBeInTheDocument()
    expect(screen.getAllByText('Activo')).toHaveLength(2)
    expect(screen.getByText('Inactivo')).toBeInTheDocument()
    expect(screen.getAllByText('Sin SKU')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Cambiar precio de Arrachera' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cambiar precio de Chorizo' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reactivar Chorizo' })).toBeInTheDocument()
  })

  it('con el rol indeterminado se ocultan los controles y se muestra el aviso', async () => {
    simulado.obtenerRolPropio.mockResolvedValue({ data: null, error: 'No se pudo comprobar tu rol.' })
    render(<CatalogoPage />)
    await screen.findByText('Arrachera')
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo determinar tu rol.')
    expect(screen.queryByRole('button', { name: 'Nuevo producto' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Editar/ })).not.toBeInTheDocument()
  })

  it('el aviso de rol ofrece Reintentar y, si responde, aparecen los controles del rol', async () => {
    simulado.obtenerRolPropio.mockResolvedValueOnce({ data: null, error: 'No se pudo comprobar tu rol.' })
    render(<CatalogoPage />)
    await screen.findByRole('alert')
    simulado.obtenerRolPropio.mockResolvedValueOnce(rolDe('administrador'))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: 'Nuevo producto' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('CatalogoPage: carga, error y vacío', () => {
  it('muestra el indicador de carga y deshabilita Actualizar durante la consulta', async () => {
    const d = diferido()
    simulado.obtenerCatalogo.mockReturnValueOnce(d.promesa)
    render(<CatalogoPage />)
    expect(screen.getByText('Cargando catálogo…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeDisabled()
    d.resolver(catalogo())
    await screen.findByText('Arrachera')
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled()
  })

  it('error de carga: alerta con Reintentar que vuelve a consultar', async () => {
    simulado.obtenerCatalogo.mockResolvedValueOnce({ data: null, error: 'No se pudo cargar el catálogo.' })
    render(<CatalogoPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el catálogo.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('Arrachera')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2)
  })

  it('error al actualizar conserva la lista previa y la búsqueda', async () => {
    await montar()
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'arra' } })
    simulado.obtenerCatalogo.mockResolvedValueOnce({ data: null, error: 'Falla de red.' })
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Falla de red.')
    expect(screen.getByText('Arrachera')).toBeInTheDocument()
    expect(screen.getByLabelText('Buscar producto')).toHaveValue('arra')
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
  })

  it('catálogo vacío: mensaje informativo sin alerta', async () => {
    simulado.obtenerCatalogo.mockResolvedValue(catalogo([], []))
    render(<CatalogoPage />)
    expect(await screen.findByText('No hay productos registrados.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('sin coincidencias de búsqueda: mensaje de filtros', async () => {
    await montar()
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'zzz' } })
    expect(await screen.findByText(/Ningún producto coincide/)).toBeInTheDocument()
  })
})

describe('CatalogoPage: desactivar y reactivar', () => {
  it('Desactivar pide confirmación en la fila sin llamar al servicio; Cancelar devuelve el foco', async () => {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Bistec' }))
    const grupo = screen.getByRole('group', { name: '¿Desactivar Bistec?' })
    expect(within(grupo).getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    expect(simulado.cambiarEstado).not.toHaveBeenCalled()

    fireEvent.click(within(grupo).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Desactivar Bistec' })).toHaveFocus())
    expect(simulado.cambiarEstado).not.toHaveBeenCalled()
  })

  it('Escape cancela la confirmación', async () => {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Bistec' }))
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' })
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(simulado.cambiarEstado).not.toHaveBeenCalled()
  })

  it('Confirmar desactiva, anuncia el resultado y recarga', async () => {
    simulado.cambiarEstado.mockResolvedValue({
      data: { ...producto('p2', 'Bistec'), estado: 'inactivo' },
      error: null,
    })
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Bistec' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    const mensaje = await screen.findByText('«Bistec» desactivado.')
    expect(mensaje).toHaveAttribute('role', 'status')
    expect(simulado.cambiarEstado).toHaveBeenCalledWith('p2', 'inactivo')
    await waitFor(() => expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(mensaje).toHaveFocus())
  })

  it('durante la operación los botones del producto quedan bloqueados', async () => {
    const d = diferido()
    simulado.cambiarEstado.mockReturnValueOnce(d.promesa)
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Bistec' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    const ocupado = await screen.findByRole('button', { name: 'Desactivando…' })
    expect(ocupado).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(ocupado)
    expect(simulado.cambiarEstado).toHaveBeenCalledTimes(1)
    d.resolver({ data: { ...producto('p2', 'Bistec'), estado: 'inactivo' }, error: null })
    await screen.findByText('«Bistec» desactivado.')
  })

  it('Reactivar no pide confirmación', async () => {
    simulado.cambiarEstado.mockResolvedValue({ data: producto('p3', 'Chorizo'), error: null })
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Reactivar Chorizo' }))
    expect(await screen.findByText('«Chorizo» reactivado.')).toBeInTheDocument()
    expect(simulado.cambiarEstado).toHaveBeenCalledWith('p3', 'activo')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })

  it('error al reactivar (CF107) se muestra como alerta y devuelve el foco al botón', async () => {
    const texto = 'No se puede reactivar: ya hay un producto activo con ese nombre.'
    simulado.cambiarEstado.mockResolvedValue({ data: null, error: texto, incierto: false })
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Reactivar Chorizo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(texto)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reactivar Chorizo' })).toHaveFocus())
    expect(screen.queryByText('«Chorizo» reactivado.')).not.toBeInTheDocument()
  })
})

describe('CatalogoPage: cambio de precio', () => {
  async function abrirPrecio() {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar precio de Arrachera' }))
    fireEvent.change(screen.getByLabelText(/^Precio nuevo/), { target: { value: '200' } })
    fireEvent.click(screen.getByRole('button', { name: 'Revisar cambio' }))
  }

  it('confirma el cambio, cierra el panel y enfoca el mensaje de confirmación', async () => {
    simulado.cambiarPrecio.mockResolvedValue({
      data: { ...LISTA[0], precioVigente: '200.00' },
      error: null,
    })
    await abrirPrecio()
    fireEvent.click(screen.getByRole('button', { name: /^Confirmar cambio de/ }))
    const mensaje = await screen.findByText(/Precio de «Arrachera» actualizado a \$200\.00/)
    expect(mensaje).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(simulado.cambiarPrecio).toHaveBeenCalledWith('p1', '200', '')
    await waitFor(() => expect(mensaje).toHaveFocus())
  })

  it('cancelar el panel devuelve el foco a la acción de origen', async () => {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar precio de Arrachera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cambiar precio de Arrachera' })).toHaveFocus(),
    )
  })

  it('resultado incierto: no afirma éxito, avisa y recarga el catálogo', async () => {
    simulado.cambiarPrecio.mockResolvedValue({
      data: null,
      error: 'No se pudo confirmar.',
      incierto: true,
    })
    await abrirPrecio()
    fireEvent.click(screen.getByRole('button', { name: /^Confirmar cambio de/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent(MENSAJE_RESULTADO_INCIERTO)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText(/actualizado a/)).not.toBeInTheDocument()
    await waitFor(() => expect(simulado.obtenerCatalogo).toHaveBeenCalledTimes(2))
  })
})

describe('CatalogoPage: alta, edición, historial y categorías', () => {
  it('Nuevo producto registra y anuncia; el foco vuelve al botón', async () => {
    simulado.crearProducto.mockResolvedValue({ data: producto('p9', 'Costilla'), error: null })
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/^Nombre/), { target: { value: 'Costilla' } })
    fireEvent.change(screen.getByLabelText(/^Unidad de venta/), { target: { value: 'kilogramo' } })
    fireEvent.change(screen.getByLabelText(/^Precio/), { target: { value: '120' } })
    fireEvent.click(screen.getByRole('button', { name: /^Guardar|^Registrar/ }))
    expect(await screen.findByText('Producto «Costilla» registrado.')).toBeInTheDocument()
    expect(simulado.crearProducto).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Editar abre el panel del producto y Cancelar devuelve el foco a Editar', async () => {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Editar Arrachera' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Nombre/)).toHaveValue('Arrachera')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar Arrachera' })).toHaveFocus())
  })

  it('Historial carga los registros del producto', async () => {
    simulado.obtenerHistorial.mockResolvedValue({ data: [], error: null })
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Historial de precios de Arrachera' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await waitFor(() => expect(simulado.obtenerHistorial).toHaveBeenCalledWith('p1'))
  })

  it('Categorías abre el gestor', async () => {
    await montar()
    fireEvent.click(screen.getByRole('button', { name: 'Categorías' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
