import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Panel real + hook real; solo se simulan la sesión y el servicio (sin red).
const simulado = vi.hoisted(() => ({
  obtenerNegocioDelEmpleado: vi.fn(),
  getPedidos: vi.fn(),
  createPedido: vi.fn(),
  updatePedido: vi.fn(),
  marcarPedidoPreparado: vi.fn(),
}))

vi.mock('../../hooks/useAuth.js', () => ({
  useAuth: () => ({ empleado: { id: 'usuario-1' }, sesionActiva: true }),
}))
vi.mock('../../services/pedidosService.js', () => ({
  suscribirPedidos: vi.fn(() => () => Promise.resolve()),
  obtenerNegocioDelEmpleado: simulado.obtenerNegocioDelEmpleado,
  getPedidos: simulado.getPedidos,
  createPedido: simulado.createPedido,
  updatePedido: simulado.updatePedido,
  marcarPedidoPreparado: simulado.marcarPedidoPreparado,
}))

import { usePedidos } from '../../hooks/usePedidos.js'
import PedidoFormPanel from './PedidoFormPanel.jsx'

const PEDIDO = {
  id: 'p1',
  negocioId: 'negocio-interno',
  folio: 1,
  fechaHora: '2026-11-11T16:00:00Z',
  cliente: { nombre: 'Ana López', telefono: '' },
  tipoEntrega: 'tienda',
  entrega: { direccion: '', zona: '' },
  productos: '2 kg arrachera',
  importe: null,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
}

/**
 * Banco de pruebas: conecta el panel con usePedidos().editarPedido tal como lo
 * hará la página en la Etapa 4. Conserva el pedido abierto aunque la lista se
 * recargue, para observar solo el comportamiento del panel.
 */
function Banco({ onCerrado }) {
  const { pedidos, editarPedido } = usePedidos()
  const [abierto, setAbierto] = useState(true)
  const [pedido, setPedido] = useState(null)
  const enLista = pedidos.find((p) => p.id === 'p1')
  if (!pedido && enLista) setPedido(enLista)
  if (!abierto) return <p>Panel cerrado</p>
  if (!pedido) return <p>Cargando</p>

  return (
    <PedidoFormPanel
      key={pedido.id}
      pedido={pedido}
      onGuardar={async (datos) => {
        const r = await editarPedido(pedido.id, datos)
        if (r.ok) {
          setAbierto(false)
          onCerrado(r.pedido)
        }
        return r
      }}
      onCancelar={() => setAbierto(false)}
    />
  )
}

async function montar(onCerrado = vi.fn()) {
  render(<Banco onCerrado={onCerrado} />)
  await screen.findByRole('dialog', { name: 'Editar pedido #0001' })
  return onCerrado
}

async function guardarProductos(valor) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), { target: { value: valor } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.obtenerNegocioDelEmpleado.mockResolvedValue({ data: 'negocio-interno', error: null })
  simulado.getPedidos.mockResolvedValue({ data: [PEDIDO], error: null })
})

describe('Formulario de edición → usePedidos.editarPedido → updatePedido', () => {
  it('guardar usa editarPedido(id, datos): llama a updatePedido, nunca a createPedido', async () => {
    const actualizado = { ...PEDIDO, productos: '3 kg arrachera' }
    simulado.updatePedido.mockResolvedValue({ data: actualizado, error: null, incierto: false, desactualizado: false })
    const onCerrado = await montar()

    await guardarProductos('3 kg arrachera')

    expect(simulado.updatePedido).toHaveBeenCalledTimes(1)
    expect(simulado.updatePedido).toHaveBeenCalledWith('p1', expect.objectContaining({ productos: '3 kg arrachera' }))
    expect(simulado.createPedido).not.toHaveBeenCalled()
    expect(onCerrado).toHaveBeenCalledWith(actualizado)
    expect(screen.getByText('Panel cerrado')).toBeInTheDocument()
  })

  it('si el servidor rechaza los cambios, el formulario sigue abierto con lo escrito', async () => {
    simulado.updatePedido.mockResolvedValue({
      data: null,
      error: 'Este pedido ya no está pendiente y no se puede editar.',
      incierto: false,
      desactualizado: true,
    })
    simulado.getPedidos.mockResolvedValue({ data: [{ ...PEDIDO, estado: 'preparado' }], error: null })
    await montar()

    await guardarProductos('3 kg arrachera')

    expect(screen.getByRole('alert')).toHaveTextContent('Este pedido ya no está pendiente')
    expect(screen.getByRole('textbox', { name: 'Productos y cantidades' })).toHaveValue('3 kg arrachera')
    expect(screen.queryByText('Panel cerrado')).not.toBeInTheDocument()
  })

  it('cancelar no llama al servidor', async () => {
    await montar()
    fireEvent.change(screen.getByRole('textbox', { name: 'Productos y cantidades' }), { target: { value: 'otro' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(simulado.updatePedido).not.toHaveBeenCalled()
    expect(screen.getByText('Panel cerrado')).toBeInTheDocument()
  })
})