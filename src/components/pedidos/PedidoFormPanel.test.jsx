import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import PedidoFormPanel from './PedidoFormPanel.jsx'
import { MENSAJES_VALIDACION } from '../../utils/validacionPedido.js'

const texto = (nombre) => screen.getByRole('textbox', { name: nombre })
const selector = (nombre) => screen.getByRole('combobox', { name: nombre })
const botonGuardar = () => screen.getByRole('button', { name: /Guardar pedido|Guardando…/ })

const ETIQUETAS = {
  clienteNombre: ['textbox', 'Nombre del cliente'],
  clienteTelefono: ['textbox', 'Teléfono'],
  tipoEntrega: ['combobox', 'Tipo de entrega'],
  direccion: ['textbox', 'Dirección de entrega'],
  zona: ['textbox', 'Zona de entrega'],
  productos: ['textbox', 'Productos y cantidades'],
  importe: ['textbox', 'Importe total'],
  formaPago: ['combobox', 'Forma de pago'],
  observaciones: ['textbox', 'Observaciones'],
}

/** Llena el formulario en orden; tipoEntrega primero para que aparezcan dirección y zona. */
function llenar(valores) {
  const orden = ['tipoEntrega', ...Object.keys(valores).filter((k) => k !== 'tipoEntrega')]
  for (const campo of orden) {
    if (!(campo in valores)) continue
    const [rol, nombre] = ETIQUETAS[campo]
    const control = screen.queryByRole(rol, { name: nombre })
    if (control) fireEvent.change(control, { target: { value: valores[campo] } })
  }
}

async function guardar() {
  await act(async () => {
    fireEvent.click(botonGuardar())
  })
}

const VALIDO_TIENDA = {
  clienteNombre: '  Ana López ',
  tipoEntrega: 'tienda',
  productos: '2 kg arrachera',
  importe: '1500,5',
  formaPago: 'Efectivo',
}

function renderizar(onGuardar = vi.fn(async () => ({ ok: true })), onCancelar = vi.fn()) {
  render(<PedidoFormPanel onGuardar={onGuardar} onCancelar={onCancelar} />)
  return { onGuardar, onCancelar }
}

describe('PedidoFormPanel — estructura', () => {
  it('es un diálogo modal titulado "Nuevo pedido" con el foco en el nombre', () => {
    renderizar()
    const dialogo = screen.getByRole('dialog', { name: 'Nuevo pedido' })
    expect(dialogo).toHaveAttribute('aria-modal', 'true')
    expect(texto('Nombre del cliente')).toHaveFocus()
  })

  it('ofrece las formas de pago acordadas y los dos tipos de entrega', () => {
    renderizar()
    const opciones = (control) => [...control.options].map((o) => o.textContent)
    expect(opciones(selector('Forma de pago'))).toEqual([
      'Selecciona una opción',
      'Efectivo',
      'Tarjeta',
      'Transferencia',
    ])
    expect(opciones(selector('Tipo de entrega'))).toEqual([
      'Selecciona una opción',
      'A domicilio',
      'Recoger en tienda',
    ])
  })

  it('muestra dirección y zona solo para entregas a domicilio', () => {
    renderizar()
    expect(screen.queryByRole('textbox', { name: 'Dirección de entrega' })).not.toBeInTheDocument()

    llenar({ tipoEntrega: 'domicilio' })
    expect(texto('Dirección de entrega')).toBeRequired()
    expect(texto('Zona de entrega')).toBeRequired()

    llenar({ tipoEntrega: 'tienda' })
    expect(screen.queryByRole('textbox', { name: 'Dirección de entrega' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Zona de entrega' })).not.toBeInTheDocument()
  })

  it('el importe es opcional y explica cómo escribirlo', () => {
    renderizar()
    expect(texto('Importe total')).not.toBeRequired()
    expect(texto('Importe total')).toHaveAccessibleDescription(/Opcional/)
  })
})

describe('PedidoFormPanel — validación', () => {
  it('no muestra errores antes del primer intento de guardar', () => {
    renderizar()
    llenar({ clienteNombre: '' })
    expect(screen.queryByText(MENSAJES_VALIDACION.clienteNombre)).not.toBeInTheDocument()
    expect(botonGuardar()).toBeEnabled()
  })

  it('al guardar vacío muestra los errores, no envía y enfoca el primer campo inválido', async () => {
    const { onGuardar } = renderizar()
    texto('Productos y cantidades').focus()
    await guardar()

    expect(onGuardar).not.toHaveBeenCalled()
    for (const mensaje of [
      MENSAJES_VALIDACION.clienteNombre,
      MENSAJES_VALIDACION.tipoEntrega,
      MENSAJES_VALIDACION.productos,
      MENSAJES_VALIDACION.formaPago,
    ]) {
      expect(screen.getByText(mensaje)).toBeInTheDocument()
    }
    expect(texto('Nombre del cliente')).toHaveAttribute('aria-invalid', 'true')
    expect(texto('Nombre del cliente')).toHaveFocus()
    expect(botonGuardar()).toBeDisabled()
  })

  it('al corregir un campo solo desaparece su error', async () => {
    renderizar()
    await guardar()

    llenar({ clienteNombre: 'Ana' })
    expect(screen.queryByText(MENSAJES_VALIDACION.clienteNombre)).not.toBeInTheDocument()
    expect(screen.getByText(MENSAJES_VALIDACION.productos)).toBeInTheDocument()
    expect(screen.getByText(MENSAJES_VALIDACION.formaPago)).toBeInTheDocument()
  })

  it('el botón se reactiva cuando ya no quedan errores', async () => {
    renderizar()
    await guardar()
    expect(botonGuardar()).toBeDisabled()

    llenar(VALIDO_TIENDA)
    expect(botonGuardar()).toBeEnabled()
  })

  it('a domicilio sin dirección ni zona marca ambos; al cambiar a tienda desaparecen', async () => {
    const { onGuardar } = renderizar()
    llenar({ ...VALIDO_TIENDA, tipoEntrega: 'domicilio' })
    await guardar()

    expect(onGuardar).not.toHaveBeenCalled()
    expect(screen.getByText(MENSAJES_VALIDACION.direccion)).toBeInTheDocument()
    expect(screen.getByText(MENSAJES_VALIDACION.zona)).toBeInTheDocument()

    llenar({ tipoEntrega: 'tienda' })
    expect(screen.queryByText(MENSAJES_VALIDACION.direccion)).not.toBeInTheDocument()
    expect(screen.queryByText(MENSAJES_VALIDACION.zona)).not.toBeInTheDocument()
    expect(botonGuardar()).toBeEnabled()
  })

  it.each(['1,500', '0', '-20', '12.345', 'abc'])('importe "%s" bloquea el guardado', async (importe) => {
    const { onGuardar } = renderizar()
    llenar({ ...VALIDO_TIENDA, importe })
    await guardar()

    expect(onGuardar).not.toHaveBeenCalled()
    expect(texto('Importe total')).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('PedidoFormPanel — guardado', () => {
  it('envía los datos preparados: espacios recortados e importe con coma convertido', async () => {
    const { onGuardar } = renderizar()
    llenar(VALIDO_TIENDA)
    await guardar()

    expect(onGuardar).toHaveBeenCalledTimes(1)
    expect(onGuardar).toHaveBeenCalledWith({
      clienteNombre: 'Ana López',
      clienteTelefono: '',
      tipoEntrega: 'tienda',
      direccion: '',
      zona: '',
      productos: '2 kg arrachera',
      importe: 1500.5,
      formaPago: 'Efectivo',
      observaciones: '',
    })
  })

  it('importe vacío se envía como null (importe pendiente)', async () => {
    const { onGuardar } = renderizar()
    llenar({ ...VALIDO_TIENDA, importe: '' })
    await guardar()

    expect(onGuardar.mock.calls[0][0].importe).toBeNull()
  })

  it('a domicilio envía dirección y zona', async () => {
    const { onGuardar } = renderizar()
    llenar({ ...VALIDO_TIENDA, tipoEntrega: 'domicilio', direccion: 'Calle 1', zona: 'Centro' })
    await guardar()

    expect(onGuardar.mock.calls[0][0]).toMatchObject({
      tipoEntrega: 'domicilio',
      direccion: 'Calle 1',
      zona: 'Centro',
    })
  })

  it('mientras guarda deshabilita el formulario y evita un segundo envío', async () => {
    let responder
    const onGuardar = vi.fn(() => new Promise((r) => (responder = r)))
    renderizar(onGuardar)
    llenar(VALIDO_TIENDA)
    await guardar()

    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    expect(texto('Nombre del cliente')).toBeDisabled()

    await guardar()
    expect(onGuardar).toHaveBeenCalledTimes(1)

    await act(async () => responder({ ok: true }))
  })

  it('si falla, conserva los datos y muestra el error', async () => {
    const onGuardar = vi.fn(async () => ({ ok: false, error: 'No se pudo guardar el pedido.' }))
    renderizar(onGuardar)
    llenar(VALIDO_TIENDA)
    await guardar()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo guardar el pedido.')
    expect(texto('Nombre del cliente')).toHaveValue('  Ana López ')
    expect(texto('Importe total')).toHaveValue('1500,5')
    expect(botonGuardar()).toBeEnabled()
  })

  it('si onGuardar lanza una excepción, muestra un mensaje genérico', async () => {
    renderizar(vi.fn(async () => Promise.reject(new Error('detalle técnico'))))
    llenar(VALIDO_TIENDA)
    await guardar()

    expect(screen.getByRole('alert')).toHaveTextContent('Ocurrió un error inesperado al guardar el pedido.')
    expect(screen.queryByText(/detalle técnico/)).not.toBeInTheDocument()
  })
})

describe('PedidoFormPanel — cancelar', () => {
  it('el botón Cancelar y la tecla Escape cierran sin guardar', () => {
    const { onGuardar, onCancelar } = renderizar()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.keyDown(texto('Nombre del cliente'), { key: 'Escape' })

    expect(onCancelar).toHaveBeenCalledTimes(2)
    expect(onGuardar).not.toHaveBeenCalled()
  })

  it('Escape no cancela mientras se está guardando', async () => {
    const onCancelar = vi.fn()
    renderizar(vi.fn(() => new Promise(() => {})), onCancelar)
    llenar(VALIDO_TIENDA)
    await guardar()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onCancelar).not.toHaveBeenCalled()
  })
})

describe('Propiedad 4: datos inválidos nunca se envían (Requisitos 2.1, 2.2, 2.4)', () => {
  const BASE = {
    clienteNombre: 'Ana',
    tipoEntrega: 'domicilio',
    direccion: 'Calle 1',
    zona: 'Centro',
    productos: '1 kg',
    importe: '',
    formaPago: 'Efectivo',
  }
  const corrupciones = fc.oneof(
    fc.constantFrom('', '   ').map((v) => ({ clienteNombre: v })),
    fc.constant({ tipoEntrega: '' }),
    fc.constantFrom('', ' ').map((v) => ({ direccion: v })),
    fc.constantFrom('', ' ').map((v) => ({ zona: v })),
    fc.constantFrom('', '\n').map((v) => ({ productos: v })),
    fc.constant({ formaPago: '' }),
    fc.constantFrom('0', '-1', '1,500', '1.500,00', '10.123', 'x').map((v) => ({ importe: v })),
  )

  it('para cualquier formulario con al menos un error, onGuardar no se llama', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(corrupciones, { minLength: 1, maxLength: 3 }), async (cambios) => {
        const onGuardar = vi.fn(async () => ({ ok: true }))
        const { unmount } = render(<PedidoFormPanel onGuardar={onGuardar} onCancelar={() => {}} />)
        llenar(Object.assign({}, BASE, ...cambios))
        await guardar()
        expect(onGuardar).not.toHaveBeenCalled()
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})