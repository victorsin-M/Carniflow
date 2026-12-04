import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PrecioFormPanel, {
  MENSAJE_PRECIO_SIN_CAMBIOS,
  MENSAJE_RESULTADO_INCIERTO,
} from './PrecioFormPanel.jsx'

const PRODUCTO = {
  id: 'p1',
  nombre: 'Arrachera',
  unidadVenta: 'kilogramo',
  precioVigente: '1234.50',
}

function montar(props = {}) {
  const onGuardar = props.onGuardar ?? vi.fn().mockResolvedValue({ ok: true })
  const onCancelar = props.onCancelar ?? vi.fn()
  const onIncierto = props.onIncierto
  render(
    <PrecioFormPanel
      producto={PRODUCTO}
      onGuardar={onGuardar}
      onCancelar={onCancelar}
      onIncierto={onIncierto}
    />,
  )
  return { onGuardar, onCancelar, onIncierto }
}

const escribir = (etiqueta, valor) =>
  fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } })
const revisar = () => fireEvent.click(screen.getByRole('button', { name: 'Revisar cambio' }))

describe('PrecioFormPanel', () => {
  it('es un diálogo modal con nombre, unidad, precio vigente y foco en el precio nuevo', () => {
    montar()
    const dialogo = screen.getByRole('dialog', { name: 'Cambiar precio' })
    expect(dialogo).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByText('Arrachera')).toBeInTheDocument()
    expect(screen.getByText('Kilogramo')).toBeInTheDocument()
    expect(screen.getByText('$1,234.50')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Precio nuevo/)).toHaveFocus()
  })

  it('muestra error de validación, no avanza y enfoca el campo', () => {
    montar()
    escribir(/^Precio nuevo/, '10.005')
    revisar()
    const campo = screen.getByLabelText(/^Precio nuevo/)
    expect(campo).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/máximo 2 decimales/)).toBeInTheDocument()
    expect(campo).toHaveFocus()
    expect(screen.queryByRole('button', { name: /^Confirmar/ })).not.toBeInTheDocument()
  })

  it('detecta localmente un precio igual al vigente (12.5 = 12.50) sin enviar', () => {
    const { onGuardar } = montar()
    escribir(/^Precio nuevo/, '1234.5')
    revisar()
    expect(screen.getByText(MENSAJE_PRECIO_SIN_CAMBIOS)).toBeInTheDocument()
    expect(onGuardar).not.toHaveBeenCalled()
  })

  it('rechaza un motivo de más de 200 caracteres tras recortar espacios y acepta 200', () => {
    montar()
    escribir(/^Precio nuevo/, '200')
    escribir(/^Motivo/, 'a'.repeat(201))
    revisar()
    expect(screen.getByLabelText(/^Motivo/)).toHaveAttribute('aria-invalid', 'true')
    escribir(/^Motivo/, `  ${'a'.repeat(200)}  `)
    expect(screen.getByLabelText(/^Motivo/)).not.toHaveAttribute('aria-invalid')
    revisar()
    expect(screen.getByRole('button', { name: /^Confirmar/ })).toBeInTheDocument()
  })

  it('confirma en dos pasos y envía precio y motivo recortados como texto', async () => {
    const { onGuardar } = montar()
    escribir(/^Precio nuevo/, ' 1500.5 ')
    escribir(/^Motivo/, '  Ajuste  ')
    revisar()
    expect(onGuardar).not.toHaveBeenCalled()
    const confirmar = screen.getByRole('button', { name: 'Confirmar cambio de $1,234.50 a $1,500.50' })
    expect(confirmar).toHaveFocus()
    fireEvent.click(confirmar)
    await waitFor(() => expect(onGuardar).toHaveBeenCalledTimes(1))
    expect(onGuardar).toHaveBeenCalledWith({ precio: '1500.5', motivo: 'Ajuste' })
  })

  it('"Volver" regresa a la edición conservando lo escrito', () => {
    montar()
    escribir(/^Precio nuevo/, '99')
    escribir(/^Motivo/, 'Oferta')
    revisar()
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    expect(screen.getByLabelText(/^Precio nuevo/)).toHaveValue('99')
    expect(screen.getByLabelText(/^Motivo/)).toHaveValue('Oferta')
  })

  it('bloquea el doble envío mostrando "Guardando…"', async () => {
    let resolver
    const onGuardar = vi.fn(() => new Promise((r) => (resolver = r)))
    montar({ onGuardar })
    escribir(/^Precio nuevo/, '99')
    revisar()
    const boton = screen.getByRole('button', { name: /^Confirmar/ })
    fireEvent.click(boton)
    fireEvent.click(boton)
    expect(onGuardar).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled()
    resolver({ ok: true })
    await waitFor(() => expect(screen.getByRole('button', { name: /^Confirmar/ })).toBeEnabled())
  })

  it('muestra el error del servidor en role="alert" y conserva lo escrito', async () => {
    montar({ onGuardar: vi.fn().mockResolvedValue({ ok: false, error: 'Producto inactivo.' }) })
    escribir(/^Precio nuevo/, '99')
    escribir(/^Motivo/, 'Oferta')
    revisar()
    fireEvent.click(screen.getByRole('button', { name: /^Confirmar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Producto inactivo.')
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    expect(screen.getByLabelText(/^Precio nuevo/)).toHaveValue('99')
    expect(screen.getByLabelText(/^Motivo/)).toHaveValue('Oferta')
  })

  it('con resultado incierto cierra sin afirmar éxito', async () => {
    const onIncierto = vi.fn()
    const { onCancelar } = montar({
      onGuardar: vi.fn().mockResolvedValue({ ok: false, incierto: true }),
      onIncierto,
    })
    escribir(/^Precio nuevo/, '99')
    revisar()
    fireEvent.click(screen.getByRole('button', { name: /^Confirmar/ }))
    await waitFor(() => expect(onIncierto).toHaveBeenCalledTimes(1))
    expect(onCancelar).not.toHaveBeenCalled()
    expect(MENSAJE_RESULTADO_INCIERTO).toMatch(/no se pudo confirmar/i)
  })

  it('Escape cancela y Tab queda atrapado dentro del panel', () => {
    const { onCancelar } = montar()
    const cancelar = screen.getByRole('button', { name: 'Cancelar' })
    const revisarBtn = screen.getByRole('button', { name: 'Revisar cambio' })
    revisarBtn.focus()
    fireEvent.keyDown(revisarBtn, { key: 'Tab' })
    expect(screen.getByLabelText(/^Precio nuevo/)).toHaveFocus()
    fireEvent.keyDown(screen.getByLabelText(/^Precio nuevo/), { key: 'Tab', shiftKey: true })
    expect(revisarBtn).toHaveFocus()
    fireEvent.keyDown(cancelar, { key: 'Escape' })
    expect(onCancelar).toHaveBeenCalledTimes(1)
  })

  it('el pie permite ajuste de línea y el cuerpo desplazamiento vertical', () => {
    montar()
    expect(screen.getByRole('button', { name: 'Cancelar' }).parentElement).toHaveClass('flex-wrap')
    expect(screen.getByLabelText(/^Precio nuevo/).closest('.overflow-y-auto')).not.toBeNull()
  })
})
