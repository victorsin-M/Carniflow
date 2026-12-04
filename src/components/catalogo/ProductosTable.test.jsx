import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ProductosTable from './ProductosTable.jsx'

const CATEGORIAS = [{ id: 'c1', nombre: 'Res' }]

const producto = (extra = {}) => ({
  id: 'p1',
  nombre: 'Arrachera',
  sku: 'ARR-1',
  categoriaId: 'c1',
  unidadVenta: 'kilogramo',
  precioVigente: '189.5',
  estado: 'activo',
  ...extra,
})

const acciones = () => ({
  editar: vi.fn(),
  precio: vi.fn(),
  historial: vi.fn(),
  pedirDesactivar: vi.fn(),
  confirmarDesactivar: vi.fn(),
  cancelarDesactivar: vi.fn(),
  reactivar: vi.fn(),
})

const montar = (props = {}) =>
  render(<ProductosTable productos={[producto()]} categorias={CATEGORIAS} {...props} />)

describe('ProductosTable', () => {
  it('tiene el contenedor `relative` con `overflow-x-auto` (estructura que contiene los sr-only)', () => {
    montar()
    const contenedor = screen.getByRole('table').parentElement
    expect(contenedor).toHaveClass('relative')
    expect(contenedor).toHaveClass('overflow-x-auto')
  })

  it('Empleado: columnas Nombre, SKU, Categoría y Precio, sin Estado ni Acciones', () => {
    montar()
    const columnas = screen.getAllByRole('columnheader').map((c) => c.textContent)
    expect(columnas).toEqual(['Nombre', 'SKU', 'Categoría', 'Precio'])
    const fila = screen.getAllByRole('row')[1]
    expect(within(fila).getByText('Arrachera')).toBeInTheDocument()
    expect(within(fila).getByText('ARR-1')).toBeInTheDocument()
    expect(within(fila).getByText('Res')).toBeInTheDocument()
    expect(within(fila).getByText('$189.50 / kg')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('Activo')).not.toBeInTheDocument()
  })

  it('muestra "Sin SKU" y "Sin categoría" cuando faltan', () => {
    montar({ productos: [producto({ sku: null, categoriaId: null })] })
    expect(screen.getByText('Sin SKU')).toBeInTheDocument()
    expect(screen.getByText('Sin categoría')).toBeInTheDocument()
  })

  it('Administrador: Estado en texto y acciones con nombre accesible por producto', () => {
    montar({
      esAdministrador: true,
      acciones: acciones(),
      productos: [producto(), producto({ id: 'p2', nombre: 'Chorizo', estado: 'inactivo' })],
    })
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Nombre', 'SKU', 'Categoría', 'Precio', 'Estado', 'Acciones',
    ])
    expect(screen.getByText('Activo')).toBeInTheDocument()
    expect(screen.getByText('Inactivo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar Arrachera' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cambiar precio de Arrachera' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Historial de precios de Arrachera' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Desactivar Arrachera' })).toBeInTheDocument()
    // Inactivo: sin "Cambiar precio" y con "Reactivar".
    expect(screen.queryByRole('button', { name: 'Cambiar precio de Chorizo' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reactivar Chorizo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar Chorizo' })).toBeInTheDocument()
  })

  it('las acciones llaman a su manejador con el producto', () => {
    const a = acciones()
    montar({ esAdministrador: true, acciones: a })
    fireEvent.click(screen.getByRole('button', { name: 'Editar Arrachera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Arrachera' }))
    expect(a.editar).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
    expect(a.pedirDesactivar).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
  })

  it('con operación en curso las acciones del producto quedan bloqueadas', () => {
    const a = acciones()
    montar({ esAdministrador: true, acciones: a, operacionesEnCurso: new Set(['p1']) })
    const boton = screen.getByRole('button', { name: 'Editar Arrachera' })
    expect(boton).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(boton)
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar Arrachera' }))
    expect(a.editar).not.toHaveBeenCalled()
    expect(a.pedirDesactivar).not.toHaveBeenCalled()
  })

  it('confirmación en la fila: foco en Cancelar, Confirmar, Cancelar y Escape', () => {
    const a = acciones()
    montar({ esAdministrador: true, acciones: a, confirmandoId: 'p1' })
    const grupo = screen.getByRole('group', { name: '¿Desactivar Arrachera?' })
    expect(within(grupo).getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Editar Arrachera' })).not.toBeInTheDocument()

    fireEvent.click(within(grupo).getByRole('button', { name: 'Confirmar' }))
    expect(a.confirmarDesactivar).toHaveBeenCalledTimes(1)
    fireEvent.click(within(grupo).getByRole('button', { name: 'Cancelar' }))
    expect(a.cancelarDesactivar).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(grupo, { key: 'Escape' })
    expect(a.cancelarDesactivar).toHaveBeenCalledTimes(2)
  })

  it('durante la desactivación la confirmación ignora clics y Escape', () => {
    const a = acciones()
    montar({
      esAdministrador: true,
      acciones: a,
      confirmandoId: 'p1',
      operacionesEnCurso: new Set(['p1']),
    })
    const grupo = screen.getByRole('group')
    expect(grupo).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(within(grupo).getByRole('button', { name: 'Desactivando…' }))
    fireEvent.click(within(grupo).getByRole('button', { name: 'Cancelar' }))
    fireEvent.keyDown(grupo, { key: 'Escape' })
    expect(a.confirmarDesactivar).not.toHaveBeenCalled()
    expect(a.cancelarDesactivar).not.toHaveBeenCalled()
  })

  it('sin productos no renderiza la tabla', () => {
    montar({ productos: [] })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
