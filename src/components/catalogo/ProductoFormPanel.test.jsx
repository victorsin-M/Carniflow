import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ProductoFormPanel from './ProductoFormPanel.jsx'

const CATEGORIAS = [
  { id: 'c1', nombre: 'Res' },
  { id: 'c2', nombre: 'Cerdo' },
]

const PRODUCTO = {
  id: 'p1',
  nombre: 'Arrachera',
  unidadVenta: 'kilogramo',
  precioVigente: '189.50',
  categoriaId: 'c1',
  sku: 'ARR-1',
  descripcion: 'Corte fino',
  estado: 'activo',
}

function montar(props = {}) {
  const onGuardar = props.onGuardar ?? vi.fn().mockResolvedValue({ ok: true })
  const onCancelar = props.onCancelar ?? vi.fn()
  render(
    <ProductoFormPanel categorias={CATEGORIAS} {...props} onGuardar={onGuardar} onCancelar={onCancelar} />,
  )
  return { onGuardar, onCancelar }
}

const escribir = (etiqueta, valor) =>
  fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })

function llenarAltaValida() {
  escribir(/^Nombre/, '  Costilla  ')
  escribir(/^Unidad de venta/, 'pieza')
  escribir(/^Precio/, '120.5')
}

const guardar = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar producto' }))

describe('ProductoFormPanel - alta', () => {
  it('es un diálogo modal, enfoca el nombre y la unidad no tiene selección inicial', () => {
    montar()
    const dialogo = screen.getByRole('dialog', { name: 'Registrar producto' })
    expect(dialogo).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByLabelText(/^Nombre/)).toHaveFocus()
    expect(screen.getByLabelText(/^Unidad de venta/)).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Kilogramo' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Pieza' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Paquete' })).toBeInTheDocument()
  })

  it('envía una alta válida con el precio como texto', async () => {
    const { onGuardar } = montar()
    llenarAltaValida()
    escribir(/^Categoría/, 'c2')
    escribir(/^SKU/, ' cos_1 ')
    guardar()
    await waitFor(() => expect(onGuardar).toHaveBeenCalledTimes(1))
    expect(onGuardar).toHaveBeenCalledWith({
      nombre: 'Costilla',
      unidadVenta: 'pieza',
      precio: '120.5',
      categoriaId: 'c2',
      descripcion: '',
      sku: 'cos_1',
    })
  })

  it('exige unidad y nombre, muestra el error junto al campo y enfoca el primero inválido', () => {
    const { onGuardar } = montar()
    escribir(/^Precio/, '10')
    guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    const nombre = screen.getByLabelText(/^Nombre/)
    expect(nombre).toHaveAttribute('aria-invalid', 'true')
    expect(nombre).toHaveFocus()
    expect(screen.getByLabelText(/^Unidad de venta/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Selecciona una unidad de venta.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar producto' })).toBeDisabled()
  })

  it('rechaza precio con más de 2 decimales y revalida al cambiar', () => {
    const { onGuardar } = montar()
    llenarAltaValida()
    escribir(/^Precio/, '10.005')
    guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    const precio = screen.getByLabelText(/^Precio/)
    expect(precio).toHaveAttribute('aria-invalid', 'true')
    expect(precio.getAttribute('aria-describedby')).toBeTruthy()
    escribir(/^Precio/, '10.50')
    expect(screen.getByLabelText(/^Precio/)).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: 'Guardar producto' })).toBeEnabled()
  })

  it('rechaza un SKU con formato inválido', () => {
    const { onGuardar } = montar()
    llenarAltaValida()
    escribir(/^SKU/, 'ab cd')
    guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/^SKU/)).toHaveAttribute('aria-invalid', 'true')
  })

  it('en error de servidor (CF106) conserva lo escrito y muestra la alerta', async () => {
    const onGuardar = vi
      .fn()
      .mockResolvedValue({ ok: false, error: 'Ya existe un producto activo con ese nombre.' })
    montar({ onGuardar })
    llenarAltaValida()
    guardar()
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe un producto activo con ese nombre.')
    expect(screen.getByLabelText(/^Nombre/)).toHaveValue('  Costilla  ')
    expect(screen.getByLabelText(/^Precio/)).toHaveValue('120.5')
    expect(screen.getByRole('button', { name: 'Guardar producto' })).toBeEnabled()
  })

  it('bloquea el doble envío y muestra "Guardando…"', async () => {
    let resolver
    const onGuardar = vi.fn(() => new Promise((r) => (resolver = r)))
    montar({ onGuardar })
    llenarAltaValida()
    const formulario = screen.getByRole('dialog').querySelector('form')
    fireEvent.submit(formulario)
    fireEvent.submit(formulario)
    expect(onGuardar).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled()
    resolver({ ok: true })
    await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())
  })

  it('Escape y Cancelar cierran el panel', () => {
    const { onCancelar } = montar()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onCancelar).toHaveBeenCalledTimes(2)
  })

  it('la trampa de foco lleva del último botón al primer campo', () => {
    montar()
    screen.getByRole('button', { name: 'Guardar producto' }).focus()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' })
    expect(screen.getByLabelText(/^Nombre/)).toHaveFocus()
  })
})

describe('ProductoFormPanel - edición', () => {
  it('muestra unidad y precio en solo lectura y no los envía', async () => {
    const { onGuardar } = montar({ producto: PRODUCTO })
    expect(screen.getByRole('dialog', { name: 'Editar producto' })).toBeInTheDocument()
    expect(screen.getByText('Kilogramo')).toBeInTheDocument()
    expect(screen.getByText('$189.50 / kg')).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Precio/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^Unidad de venta/)).not.toBeInTheDocument()

    escribir(/^Descripción/, 'Nueva')
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onGuardar).toHaveBeenCalledTimes(1))
    const datos = onGuardar.mock.calls[0][0]
    expect(datos).toEqual({
      nombre: 'Arrachera',
      categoriaId: 'c1',
      descripcion: 'Nueva',
      sku: 'ARR-1',
    })
    expect(datos).not.toHaveProperty('precio')
    expect(datos).not.toHaveProperty('unidadVenta')
  })

  it('permite guardar conservando el propio nombre y vaciar el SKU', async () => {
    const { onGuardar } = montar({ producto: PRODUCTO })
    escribir(/^SKU/, '')
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onGuardar).toHaveBeenCalled())
    expect(onGuardar.mock.calls[0][0]).toMatchObject({ nombre: 'Arrachera', sku: null })
  })
})
