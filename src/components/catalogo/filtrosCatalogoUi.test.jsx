import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BusquedaCatalogo from './BusquedaCatalogo.jsx'
import FiltroCategoria from './FiltroCategoria.jsx'
import FiltroEstadoProducto from './FiltroEstadoProducto.jsx'
import AnuncioResultadosCatalogo from './AnuncioResultadosCatalogo.jsx'
import MensajeCatalogoVacio from './MensajeCatalogoVacio.jsx'

describe('BusquedaCatalogo', () => {
  function Contenedor({ inicial = '' }) {
    const [valor, setValor] = useState(inicial)
    return <BusquedaCatalogo valor={valor} onCambiar={setValor} />
  }

  it('expone el campo con nombre accesible, placeholder y maxLength 50', () => {
    render(<Contenedor />)
    const campo = screen.getByRole('searchbox', { name: 'Buscar producto' })
    expect(campo).toHaveAttribute('placeholder', 'Nombre o SKU')
    expect(campo).toHaveAttribute('maxlength', '50')
    expect(screen.queryByRole('button', { name: 'Limpiar búsqueda' })).not.toBeInTheDocument()
  })

  it('"Limpiar búsqueda" vacía el texto y deja el foco en el campo', () => {
    render(<Contenedor inicial="res" />)
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }))
    const campo = screen.getByRole('searchbox', { name: 'Buscar producto' })
    expect(campo).toHaveValue('')
    expect(campo).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Limpiar búsqueda' })).not.toBeInTheDocument()
  })

  it('Escape vacía el texto y conserva el foco en el campo', () => {
    render(<Contenedor inicial="res" />)
    const campo = screen.getByRole('searchbox', { name: 'Buscar producto' })
    campo.focus()
    fireEvent.keyDown(campo, { key: 'Escape' })
    expect(campo).toHaveValue('')
    expect(campo).toHaveFocus()
  })

  it('Escape sin texto no llama a onCambiar', () => {
    const onCambiar = vi.fn()
    render(<BusquedaCatalogo valor="" onCambiar={onCambiar} />)
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect(onCambiar).not.toHaveBeenCalled()
  })
})

describe('FiltroCategoria', () => {
  const categorias = [
    { id: 'c2', nombre: 'Res' },
    { id: 'c1', nombre: 'Aves' },
  ]

  it('es un select nativo con todas, categorías ordenadas y "Sin categoría"', () => {
    render(<FiltroCategoria categorias={categorias} valor="" onCambiar={() => {}} />)
    const select = screen.getByRole('combobox', { name: 'Categoría' })
    const textos = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(textos).toEqual(['Todas las categorías', 'Aves', 'Res', 'Sin categoría'])
    expect(select).toHaveValue('')
  })

  it('notifica el valor elegido', () => {
    const onCambiar = vi.fn()
    render(<FiltroCategoria categorias={categorias} valor="" onCambiar={onCambiar} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Categoría' }), { target: { value: 'c2' } })
    expect(onCambiar).toHaveBeenCalledWith('c2')
    fireEvent.change(screen.getByRole('combobox', { name: 'Categoría' }), { target: { value: 'sin-categoria' } })
    expect(onCambiar).toHaveBeenCalledWith('sin-categoria')
  })
})

describe('FiltroEstadoProducto', () => {
  function Contenedor() {
    const [valor, setValor] = useState('')
    return <FiltroEstadoProducto valor={valor} onCambiar={setValor} esAdministrador />
  }

  it('no se renderiza para el Empleado', () => {
    const { container } = render(<FiltroEstadoProducto valor="" onCambiar={() => {}} esAdministrador={false} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('para el Administrador es un radiogroup con Todos, Activos e Inactivos', () => {
    render(<Contenedor />)
    const grupo = screen.getByRole('radiogroup', { name: 'Filtrar por estado' })
    const radios = within(grupo).getAllByRole('radio')
    expect(radios.map((r) => r.parentElement.textContent)).toEqual(['✓Todos', 'Activos', 'Inactivos'])
    expect(screen.getByRole('radio', { name: 'Todos' })).toBeChecked()
  })

  it('al elegir una opción la marca con ✓ y mantiene la etiqueta en un <span>', () => {
    render(<Contenedor />)
    fireEvent.click(screen.getByRole('radio', { name: 'Inactivos' }))
    const radio = screen.getByRole('radio', { name: 'Inactivos' })
    expect(radio).toBeChecked()
    expect(radio.parentElement).toHaveTextContent('✓Inactivos')
    expect(radio.parentElement.querySelector('span:not([aria-hidden])')).toHaveTextContent('Inactivos')
    expect(screen.getByRole('radio', { name: 'Todos' })).not.toBeChecked()
  })

  it('se opera con teclado: todos los radios comparten grupo nativo', () => {
    render(<Contenedor />)
    const nombres = new Set(screen.getAllByRole('radio').map((r) => r.getAttribute('name')))
    expect(nombres.size).toBe(1)
  })
})

describe('AnuncioResultadosCatalogo', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function Vista({ cantidad, texto = '', categoria = '', estado = '', cargando = false }) {
    return (
      <AnuncioResultadosCatalogo
        cantidad={cantidad}
        cargando={cargando}
        textoBusqueda={texto}
        filtroCategoria={categoria}
        filtroEstado={estado}
      />
    )
  }
  const region = () => document.querySelector('[data-anuncio-resultados]')

  it('no anuncia al montar y la región está montada con aria-live', () => {
    render(<Vista cantidad={4} />)
    act(() => vi.advanceTimersByTime(1000))
    expect(region()).toHaveAttribute('aria-live', 'polite')
    expect(region()).toHaveTextContent('')
  })

  it('anuncia 500 ms después del último cambio, no antes', () => {
    const { rerender } = render(<Vista cantidad={4} />)
    rerender(<Vista cantidad={2} texto="r" />)
    act(() => vi.advanceTimersByTime(499))
    expect(region()).toHaveTextContent('')
    rerender(<Vista cantidad={1} texto="re" />)
    act(() => vi.advanceTimersByTime(499))
    expect(region()).toHaveTextContent('')
    act(() => vi.advanceTimersByTime(1))
    expect(region()).toHaveTextContent('1 producto encontrado.')
  })

  it('usa plural, cero y omite el anuncio si el número no cambió', () => {
    const { rerender } = render(<Vista cantidad={4} />)
    rerender(<Vista cantidad={3} texto="r" />)
    act(() => vi.advanceTimersByTime(500))
    expect(region()).toHaveTextContent('3 productos encontrados.')

    // Mismo número tras otro cambio: no se vuelve a anunciar (la región no se toca).
    const nodo = region().firstChild
    rerender(<Vista cantidad={3} texto="re" />)
    act(() => vi.advanceTimersByTime(500))
    expect(region().firstChild).toBe(nodo)
    expect(region()).toHaveTextContent('3 productos encontrados.')

    rerender(<Vista cantidad={0} texto="xyz" />)
    act(() => vi.advanceTimersByTime(500))
    expect(region()).toHaveTextContent('Ningún producto encontrado.')
  })

  it('no anuncia mientras carga', () => {
    const { rerender } = render(<Vista cantidad={4} />)
    rerender(<Vista cantidad={0} texto="r" cargando />)
    act(() => vi.advanceTimersByTime(500))
    expect(region()).toHaveTextContent('')
  })
})

describe('MensajeCatalogoVacio', () => {
  it('muestra "No hay productos registrados." sin productos visibles', () => {
    render(<MensajeCatalogoVacio totalVisibles={0} cantidad={0} />)
    expect(screen.getByRole('status')).toHaveTextContent('No hay productos registrados.')
  })

  it('muestra el mensaje informativo (no alert) si nada coincide', () => {
    render(<MensajeCatalogoVacio totalVisibles={5} cantidad={0} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Ningún producto coincide con la búsqueda o los filtros aplicados.',
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('no muestra nada con resultados o cargando', () => {
    const { container, rerender } = render(<MensajeCatalogoVacio totalVisibles={5} cantidad={2} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<MensajeCatalogoVacio totalVisibles={0} cantidad={0} cargando />)
    expect(container).toBeEmptyDOMElement()
  })
})
