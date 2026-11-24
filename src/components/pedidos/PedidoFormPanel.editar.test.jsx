import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import PedidoFormPanel from './PedidoFormPanel.jsx'
import { FORMAS_PAGO, MENSAJES_VALIDACION } from '../../utils/validacionPedido.js'

const PEDIDO = {
  id: 'p1',
  negocioId: 'negocio-interno',
  folio: 7,
  fechaHora: '2026-11-11T16:00:00Z',
  cliente: { nombre: 'Ana López', telefono: '5550001111' },
  tipoEntrega: 'domicilio',
  entrega: { direccion: 'Calle 1 #23', zona: 'Centro' },
  productos: '2 kg arrachera',
  importe: 1500.5,
  formaPago: 'Efectivo',
  observaciones: 'Sin grasa',
  estado: 'pendiente',
}

const texto = (nombre) => screen.getByRole('textbox', { name: nombre })
const selector = (nombre) => screen.getByRole('combobox', { name: nombre })
const cambiar = (control, valor) => fireEvent.change(control, { target: { value: valor } })
const formulario = () => screen.getByRole('dialog').querySelector('form')

function renderizar(pedido = PEDIDO, onGuardar = vi.fn(async () => ({ ok: true })), onCancelar = vi.fn()) {
  const vista = render(<PedidoFormPanel pedido={pedido} onGuardar={onGuardar} onCancelar={onCancelar} />)
  return { ...vista, onGuardar, onCancelar }
}

async function guardar() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Guardar cambios|Guardando…/ }))
  })
}

describe('PedidoFormPanel — modo edición: estructura', () => {
  it('título con el folio, botón "Guardar cambios" y foco en el nombre', () => {
    renderizar()
    expect(screen.getByRole('dialog', { name: 'Editar pedido #0007' })).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled()
    expect(texto('Nombre del cliente')).toHaveFocus()
  })

  it('precarga todos los datos originales del pedido', () => {
    renderizar()
    expect(texto('Nombre del cliente')).toHaveValue('Ana López')
    expect(texto('Teléfono')).toHaveValue('5550001111')
    expect(selector('Tipo de entrega')).toHaveValue('domicilio')
    expect(texto('Dirección de entrega')).toHaveValue('Calle 1 #23')
    expect(texto('Zona de entrega')).toHaveValue('Centro')
    expect(texto('Productos y cantidades')).toHaveValue('2 kg arrachera')
    expect(texto('Importe total')).toHaveValue('1500.5')
    expect(selector('Forma de pago')).toHaveValue('Efectivo')
    expect(texto('Observaciones')).toHaveValue('Sin grasa')
  })

  it('pedido para recoger en tienda: sin dirección ni zona; importe pendiente vacío', () => {
    renderizar({ ...PEDIDO, tipoEntrega: 'tienda', entrega: { direccion: '', zona: '' }, importe: null })
    expect(selector('Tipo de entrega')).toHaveValue('tienda')
    expect(screen.queryByRole('textbox', { name: 'Dirección de entrega' })).not.toBeInTheDocument()
    expect(texto('Importe total')).toHaveValue('')
  })

  it('no ofrece campos para folio, fecha, estado ni carnicería', () => {
    renderizar()
    const nombres = [...screen.getByRole('dialog').querySelectorAll('input, select, textarea')].map((c) => c.name)
    expect(nombres.sort()).toEqual(
      ['clienteNombre', 'clienteTelefono', 'direccion', 'formaPago', 'importe', 'observaciones', 'productos', 'tipoEntrega', 'zona'],
    )
  })

  it('sin pedido sigue siendo "Nuevo pedido" con campos vacíos', () => {
    render(<PedidoFormPanel onGuardar={vi.fn()} onCancelar={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: 'Nuevo pedido' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar pedido' })).toBeInTheDocument()
    expect(texto('Nombre del cliente')).toHaveValue('')
  })
})

describe('PedidoFormPanel — modo edición: guardar', () => {
  it('envía los 9 campos editables con los valores modificados', async () => {
    const { onGuardar } = renderizar()
    cambiar(texto('Nombre del cliente'), ' Ana María López ')
    cambiar(texto('Teléfono'), '5559998888')
    cambiar(texto('Dirección de entrega'), 'Calle 2 #45')
    cambiar(texto('Zona de entrega'), 'Norte')
    cambiar(texto('Productos y cantidades'), '3 kg arrachera')
    cambiar(texto('Importe total'), '1800,75')
    cambiar(selector('Forma de pago'), 'Transferencia')
    cambiar(texto('Observaciones'), '')
    await guardar()

    expect(onGuardar).toHaveBeenCalledTimes(1)
    expect(onGuardar).toHaveBeenCalledWith({
      clienteNombre: 'Ana María López',
      clienteTelefono: '5559998888',
      tipoEntrega: 'domicilio',
      direccion: 'Calle 2 #45',
      zona: 'Norte',
      productos: '3 kg arrachera',
      importe: 1800.75,
      formaPago: 'Transferencia',
      observaciones: '',
    })
  })

  it('cambiar a recoger en tienda envía dirección y zona vacías', async () => {
    const { onGuardar } = renderizar()
    cambiar(selector('Tipo de entrega'), 'tienda')
    await guardar()
    expect(onGuardar.mock.calls[0][0]).toMatchObject({ tipoEntrega: 'tienda', direccion: '', zona: '' })
  })

  it('dejar el importe vacío lo envía como pendiente (null)', async () => {
    const { onGuardar } = renderizar()
    cambiar(texto('Importe total'), '')
    await guardar()
    expect(onGuardar.mock.calls[0][0].importe).toBeNull()
  })

  it('sin cambios reales: cierra sin llamar al servidor', async () => {
    const { onGuardar, onCancelar } = renderizar()
    cambiar(texto('Nombre del cliente'), '  Ana López  ')
    cambiar(texto('Importe total'), '1500,50')
    await guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(onCancelar).toHaveBeenCalledTimes(1)
  })
})

describe('PedidoFormPanel — modo edición: validaciones de creación reutilizadas', () => {
  it('vaciar el nombre muestra el error y no envía', async () => {
    const { onGuardar } = renderizar()
    cambiar(texto('Nombre del cliente'), '   ')
    await guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(screen.getByText(MENSAJES_VALIDACION.clienteNombre)).toBeInTheDocument()
    expect(texto('Nombre del cliente')).toHaveFocus()
  })

  it('a domicilio sin zona muestra el error y no envía', async () => {
    const { onGuardar } = renderizar()
    cambiar(texto('Zona de entrega'), '')
    await guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(screen.getByText(MENSAJES_VALIDACION.zona)).toBeInTheDocument()
  })

  it.each(['1,500', '0', '12.345'])('importe "%s" bloquea el guardado', async (importe) => {
    const { onGuardar } = renderizar()
    cambiar(texto('Importe total'), importe)
    await guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(texto('Importe total')).toHaveAttribute('aria-invalid', 'true')
  })

  it('una forma de pago guardada fuera de las opciones obliga a elegir una válida', async () => {
    const { onGuardar } = renderizar({ ...PEDIDO, formaPago: 'Vales' })
    await guardar()
    expect(onGuardar).not.toHaveBeenCalled()
    expect(screen.getByText(MENSAJES_VALIDACION.formaPago)).toBeInTheDocument()
  })
})

describe('PedidoFormPanel — modo edición: errores, duplicados y cancelar', () => {
  it('si falla, no se cierra, muestra el error y conserva lo escrito', async () => {
    const onGuardar = vi.fn(async () => ({ ok: false, error: 'Este pedido ya no está pendiente y no se puede editar.' }))
    const { onCancelar } = renderizar(PEDIDO, onGuardar)
    cambiar(texto('Productos y cantidades'), '5 kg arrachera')
    await guardar()

    expect(screen.getByRole('alert')).toHaveTextContent('Este pedido ya no está pendiente')
    expect(texto('Productos y cantidades')).toHaveValue('5 kg arrachera')
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled()
    expect(onCancelar).not.toHaveBeenCalled()
  })

  it('dos envíos seguidos solo llaman una vez a onGuardar', async () => {
    let responder
    const onGuardar = vi.fn(() => new Promise((r) => (responder = r)))
    renderizar(PEDIDO, onGuardar)
    cambiar(texto('Productos y cantidades'), '5 kg arrachera')

    await act(async () => {
      fireEvent.submit(formulario())
      fireEvent.submit(formulario())
    })
    expect(onGuardar).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled()

    await act(async () => responder({ ok: false, error: 'Error' }))
    await act(async () => {
      fireEvent.submit(formulario())
    })
    expect(onGuardar).toHaveBeenCalledTimes(2)
  })

  it('Cancelar y Escape cierran sin guardar', () => {
    const { onGuardar, onCancelar } = renderizar()
    cambiar(texto('Productos y cantidades'), 'otro')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.keyDown(texto('Nombre del cliente'), { key: 'Escape' })
    expect(onCancelar).toHaveBeenCalledTimes(2)
    expect(onGuardar).not.toHaveBeenCalled()
  })

  it('Escape no cancela mientras se guardan los cambios', async () => {
    const onCancelar = vi.fn()
    renderizar(PEDIDO, vi.fn(() => new Promise(() => {})), onCancelar)
    cambiar(texto('Productos y cantidades'), 'otro')
    await guardar()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onCancelar).not.toHaveBeenCalled()
  })

  it('si el pedido de la lista se actualiza mientras se edita, no se pierde lo escrito', () => {
    const props = { onGuardar: vi.fn(), onCancelar: vi.fn() }
    const { rerender } = render(<PedidoFormPanel key="p1" pedido={PEDIDO} {...props} />)
    cambiar(texto('Productos y cantidades'), 'escrito por el empleado')
    rerender(<PedidoFormPanel key="p1" pedido={{ ...PEDIDO, productos: 'cambio externo' }} {...props} />)
    expect(texto('Productos y cantidades')).toHaveValue('escrito por el empleado')
  })
})

describe('Propiedad 12: el formulario de edición carga exactamente los datos del pedido (Requisito 7.2)', () => {
  const textoLimpio = (min) =>
    fc
      .stringMatching(/^[A-Za-zÁÉÍÓÚáéíóúÑñ0-9 .,#-]{0,30}$/)
      .map((s) => s.trim())
      .filter((s) => s.length >= min)

  const pedido = fc
    .record({
      tipoEntrega: fc.constantFrom('domicilio', 'tienda'),
      nombre: textoLimpio(1),
      telefono: textoLimpio(0),
      direccion: textoLimpio(1),
      zona: textoLimpio(1),
      productos: textoLimpio(1),
      centavos: fc.option(fc.integer({ min: 1, max: 999_999_999 }), { nil: null }),
      formaPago: fc.constantFrom(...FORMAS_PAGO),
      observaciones: textoLimpio(0),
      folio: fc.integer({ min: 1, max: 9999 }),
    })
    .map((r) => ({
      ...PEDIDO,
      id: `id-${r.folio}`,
      folio: r.folio,
      cliente: { nombre: r.nombre, telefono: r.telefono },
      tipoEntrega: r.tipoEntrega,
      entrega: r.tipoEntrega === 'tienda' ? { direccion: '', zona: '' } : { direccion: r.direccion, zona: r.zona },
      productos: r.productos,
      importe: r.centavos === null ? null : r.centavos / 100,
      formaPago: r.formaPago,
      observaciones: r.observaciones,
    }))

  it('para cualquier pedido pendiente, cada campo contiene su valor original', () => {
    fc.assert(
      fc.property(pedido, (p) => {
        const { unmount } = render(<PedidoFormPanel pedido={p} onGuardar={vi.fn()} onCancelar={vi.fn()} />)
        expect(screen.getByRole('dialog', { name: `Editar pedido #${String(p.folio).padStart(4, '0')}` })).toBeInTheDocument()
        expect(texto('Nombre del cliente')).toHaveValue(p.cliente.nombre)
        expect(texto('Teléfono')).toHaveValue(p.cliente.telefono)
        expect(selector('Tipo de entrega')).toHaveValue(p.tipoEntrega)
        expect(texto('Productos y cantidades')).toHaveValue(p.productos)
        expect(selector('Forma de pago')).toHaveValue(p.formaPago)
        expect(texto('Observaciones')).toHaveValue(p.observaciones)
        const importe = texto('Importe total').value
        expect(p.importe === null ? importe === '' : Number(importe) === p.importe).toBe(true)
        if (p.tipoEntrega === 'domicilio') {
          expect(texto('Dirección de entrega')).toHaveValue(p.entrega.direccion)
          expect(texto('Zona de entrega')).toHaveValue(p.entrega.zona)
        } else {
          expect(screen.queryByRole('textbox', { name: 'Dirección de entrega' })).not.toBeInTheDocument()
        }
        unmount()
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})