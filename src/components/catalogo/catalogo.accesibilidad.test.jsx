/*
 * Revisión de accesibilidad del Catálogo (tarea 3.7). Esta suite cubre solo lo que
 * no verifican ya las pruebas de cada componente (trampa de foco, Escape, foco
 * inicial, aria-invalid y aria-describedby están en ProductoFormPanel, Historial,
 * GestorCategorias y CatalogoPage).
 *
 * SOLO SE PUEDE VERIFICAR A MANO (jsdom no calcula geometría ni lee con un lector):
 *   - Lectura real con NVDA (Windows) y VoiceOver; orden y anuncio de las regiones vivas.
 *   - Safari (macOS/iOS): foco visible, `<dialog>`-like con aria-modal y teclado.
 *   - Geometría real a 320 px y de 768 px a 1023 px: ausencia de desplazamiento
 *     horizontal de la página (las tablas desplazan dentro de su recuadro) y objetivos
 *     táctiles. Aquí solo se comprueban las clases que lo permiten.
 *   - Contraste con la pantalla real (aquí se calcula con los colores de la paleta).
 * No se declara conformidad WCAG completa.
 */
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const simulado = vi.hoisted(() => ({
  auth: { empleado: { id: 'u1' }, sesionActiva: true },
  obtenerRolPropio: vi.fn(),
  obtenerCatalogo: vi.fn(),
  cambiarEstado: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({ useAuth: () => simulado.auth }))
vi.mock('../../services/catalogoService.js', () => ({
  obtenerRolPropio: simulado.obtenerRolPropio,
  obtenerCatalogo: simulado.obtenerCatalogo,
  cambiarEstado: simulado.cambiarEstado,
}))

import CatalogoPage from './CatalogoPage.jsx'
import Navegacion from '../layout/Navegacion.jsx'

const producto = (id, nombre, extra = {}) => ({
  id,
  negocioId: 'n1',
  categoriaId: null,
  nombre,
  sku: null,
  descripcion: '',
  unidadVenta: 'kilogramo',
  precioVigente: '189.50',
  estado: 'activo',
  ...extra,
})
const LISTA = [
  producto('p1', 'Arrachera', { categoriaId: 'c1', sku: 'ARR-1' }),
  producto('p2', 'Bistec'),
  producto('p3', 'Chorizo', { estado: 'inactivo' }),
]

async function montarAdmin() {
  simulado.obtenerRolPropio.mockResolvedValue({ data: { rol: 'administrador', negocioId: 'n1' }, error: null })
  simulado.obtenerCatalogo.mockResolvedValue({
    data: { productos: LISTA, categorias: [{ id: 'c1', negocioId: 'n1', nombre: 'Res' }] },
    error: null,
  })
  const vista = render(<CatalogoPage />)
  await screen.findByRole('button', { name: 'Nuevo producto' })
  await screen.findByText('Arrachera')
  return vista
}

beforeEach(() => {
  vi.resetAllMocks()
  simulado.auth = { empleado: { id: 'u1' }, sesionActiva: true }
})

describe('Catálogo: teclado y foco', () => {
  it('el orden del DOM (orden de Tab) sigue el orden visual: acciones, filtros y filas', async () => {
    const { container } = await montarAdmin()
    const nombres = [...container.querySelectorAll('button, input, select')]
      .filter((e) => e.getAttribute('tabindex') !== '-1')
      .map((e) => e.getAttribute('aria-label') ?? e.textContent ?? e.name)
    const posicion = (texto) => nombres.findIndex((n) => n.includes(texto))

    const esperado = ['Actualizar', 'Categorías', 'Nuevo producto', 'Editar Arrachera', 'Editar Bistec', 'Editar Chorizo']
    const indices = esperado.map(posicion)
    expect(indices.every((i) => i >= 0)).toBe(true)
    expect([...indices].sort((a, b) => a - b)).toEqual(indices)
    // Los filtros quedan entre las acciones de la página y la tabla.
    expect(container.querySelector('input[type="search"], input')).not.toBeNull()
  })

  it('todo control interactivo tiene foco visible con la paleta (focus-visible:outline)', async () => {
    const { container } = await montarAdmin()
    const controles = [...container.querySelectorAll('button, input, select, textarea')]
    expect(controles.length).toBeGreaterThan(10)
    // Los radios del filtro de estado son `sr-only`: el foco se dibuja en su <label> (has-[:focus-visible]).
    const conIndicador = (c) => (c.classList.contains('sr-only') ? (c.closest('label')?.className ?? '') : c.className)
    const sinFoco = controles.filter(
      (c) => !/(?:has-\[:)?focus(?:-visible)?\]?:(?:outline|ring)/.test(conIndicador(c)),
    )
    expect(sinFoco.map((c) => c.outerHTML.slice(0, 80))).toEqual([])
  })

  it('la navegación y su botón activo conservan el foco visible y el nombre del módulo', () => {
    render(<Navegacion destino="catalogo" onCambiar={() => {}} />)
    for (const boton of screen.getAllByRole('button')) {
      expect(boton).toHaveClass('focus-visible:outline-2', 'focus-visible:outline-carni-carbon')
    }
    expect(screen.getByRole('button', { name: 'Catálogo' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('Catálogo: nombres, regiones vivas y texto', () => {
  it('los botones de fila tienen nombres accesibles únicos', async () => {
    const { container } = await montarAdmin()
    const filas = container.querySelectorAll('tbody button[data-accion]')
    expect(filas.length).toBeGreaterThanOrEqual(9)
    const nombres = [...filas].map((b) => b.getAttribute('aria-label'))
    expect(new Set(nombres).size).toBe(nombres.length)
    expect(nombres.every((n) => /Arrachera|Bistec|Chorizo/.test(n))).toBe(true)
  })

  it('en reposo no hay regiones vivas con rol; tras una acción hay un solo status', async () => {
    simulado.cambiarEstado.mockResolvedValue({ data: { ...LISTA[2], estado: 'activo' }, error: null })
    await montarAdmin()
    expect(screen.queryAllByRole('status')).toHaveLength(0)
    expect(screen.queryAllByRole('alert')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Reactivar Chorizo' }))
    await screen.findByText('«Chorizo» reactivado.')
    await waitFor(() => expect(screen.queryByText('Cargando catálogo…')).not.toBeInTheDocument())
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
  })

  it('estado y unidad se expresan con texto, no solo con color', async () => {
    await montarAdmin()
    const fila = screen.getByText('Chorizo').closest('tr')
    expect(within(fila).getByText('Inactivo')).toBeInTheDocument()
    expect(within(screen.getByText('Bistec').closest('tr')).getByText('Activo')).toBeInTheDocument()
    expect(within(screen.getByText('Bistec').closest('tr')).getByText(/\$189\.50 \/ kg/)).toBeInTheDocument()
  })
})

describe('Catálogo: desbordamiento (clases que lo evitan)', () => {
  it('barras y títulos admiten varias líneas y la tabla desplaza dentro de su recuadro', async () => {
    const { container } = await montarAdmin()
    expect(screen.getByRole('heading', { level: 1, name: 'Catálogo' })).toHaveClass('break-words')
    expect(screen.getByRole('button', { name: 'Actualizar' }).parentElement).toHaveClass('flex-wrap')
    expect(screen.getByLabelText('Buscar producto').closest('.flex-wrap')).not.toBeNull()
    expect(screen.getByRole('table').parentElement).toHaveClass('relative', 'overflow-x-auto', 'max-w-full')
    // Las celdas con texto libre rompen palabras largas.
    const celdas = container.querySelectorAll('tbody tr:first-child td')
    expect(celdas[0]).toHaveClass('break-words')
    expect(celdas[2]).toHaveClass('break-words')
  })
})

describe('Catálogo: paleta y contraste', () => {
  const fuentes = import.meta.glob(['./*.jsx', '../layout/*.jsx', '!./**/*.test.jsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  })

  it('las clases de color usan solo la paleta carni-* (más blanco y transparencia)', () => {
    const prohibidas = /\b(?:text|bg|border|outline|ring|divide|fill|stroke)-(?:gray|red|green|slate|zinc|neutral|stone|black|blue|yellow|amber|orange|indigo)-?\d*/
    const hex = /#[0-9a-fA-F]{3,8}\b/
    const infractores = Object.entries(fuentes)
      .filter(([ruta]) => !ruta.endsWith('.test.jsx'))
      .filter(([, texto]) => prohibidas.test(texto) || hex.test(texto))
      .map(([ruta]) => ruta)
    expect(infractores).toEqual([])
    expect(Object.keys(fuentes).length).toBeGreaterThan(10)
  })

  const luminancia = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  }
  const contraste = (a, b) => {
    const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m)
    return (x + 0.05) / (y + 0.05)
  }
  // Mezcla de un color con transparencia `alfa` sobre un fondo.
  const mezclar = (frente, fondo, alfa) =>
    `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(frente.slice(i, i + 2), 16) * alfa + parseInt(fondo.slice(i, i + 2), 16) * (1 - alfa)).toString(16).padStart(2, '0'))
      .join('')}`

  const ROJO = '#a82d32'
  const ROJO_OSCURO = '#8c2529'
  const CREMA = '#f7f3ed'
  const CARBON = '#242424'
  const VERDE = '#39775a'
  const BLANCO = '#ffffff'

  it.each([
    ['texto carbón sobre blanco', CARBON, BLANCO, 4.5],
    ['texto carbón sobre crema', CARBON, CREMA, 4.5],
    ['texto de ayuda (carbón al 70 %) sobre blanco', mezclar(CARBON, BLANCO, 0.7), BLANCO, 4.5],
    ['texto de ayuda (carbón al 70 %) sobre crema', mezclar(CARBON, CREMA, 0.7), CREMA, 4.5],
    ['texto rojo sobre blanco', ROJO, BLANCO, 4.5],
    ['texto rojo sobre crema', ROJO, CREMA, 4.5],
    ['blanco sobre botón rojo', BLANCO, ROJO, 4.5],
    ['blanco sobre botón rojo oscuro (hover)', BLANCO, ROJO_OSCURO, 4.5],
    ['blanco sobre insignia verde', BLANCO, VERDE, 4.5],
    ['texto verde sobre fondo verde al 10 %', VERDE, mezclar(VERDE, BLANCO, 0.1), 4.5],
    ['blanco sobre encabezado de tabla', BLANCO, CARBON, 4.5],
    ['texto sobre fila inactiva (carbón al 5 %)', CARBON, mezclar(CARBON, BLANCO, 0.05), 4.5],
    ['contorno de foco carbón sobre blanco', CARBON, BLANCO, 3],
    // El contorno usa outline-offset-2: se dibuja sobre el fondo de la página, no sobre el botón.
    ['contorno de foco carbón sobre crema', CARBON, CREMA, 3],
    // Búsqueda y filtro de categoría (1.4.11). Los campos compartidos con Pedidos usan /30 y no se tocan.
    ['borde de búsqueda y filtro (carbón al 60 %) sobre blanco', mezclar(CARBON, BLANCO, 0.6), BLANCO, 3],
  ])('contraste: %s', (_nombre, frente, fondo, minimo) => {
    expect(contraste(frente, fondo)).toBeGreaterThanOrEqual(minimo)
  })
})
