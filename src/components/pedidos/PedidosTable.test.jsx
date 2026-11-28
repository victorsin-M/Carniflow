import '@testing-library/jest-dom/vitest'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import PedidosTable from './PedidosTable.jsx'
import { MENSAJES_LISTA } from '../../utils/formatoPedido.js'

const pedido = (extra = {}) => ({
  id: 'id-interno-1',
  negocioId: 'negocio-interno-1',
  folio: 7,
  fechaHora: '2026-11-11T15:30:00Z',
  cliente: { nombre: 'Ana López', telefono: '5550001111' },
  tipoEntrega: 'domicilio',
  entrega: { direccion: 'Calle 1 #23', zona: 'Centro' },
  productos: '2 kg arrachera',
  importe: 350.5,
  formaPago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

const filasDeDatos = () => screen.getAllByRole('row').slice(1)

describe('PedidosTable (solo lectura)', () => {
  it('muestra las columnas folio, hora, cliente, zona, productos y estado', () => {
    render(<PedidosTable pedidos={[pedido()]} />)

    const encabezados = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(encabezados).toEqual(['Folio', 'Hora', 'Cliente', 'Zona', 'Productos', 'Estado'])

    const celdas = within(filasDeDatos()[0]).getAllByRole('cell')
    expect(celdas[0]).toHaveTextContent('#0007')
    expect(celdas[1].textContent).toMatch(/^\d{2}:\d{2}$/)
    expect(celdas[2]).toHaveTextContent('Ana López')
    expect(celdas[3]).toHaveTextContent('Centro')
    expect(celdas[4]).toHaveTextContent('2 kg arrachera')
    expect(celdas[5]).toHaveTextContent('Pendiente')
  })

  it('la hora conserva la fecha completa en el atributo datetime', () => {
    render(<PedidosTable pedidos={[pedido()]} />)
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-11-11T15:30:00Z')
  })

  it('para recoger en tienda la zona muestra "Tienda"', () => {
    render(
      <PedidosTable
        pedidos={[pedido({ tipoEntrega: 'tienda', entrega: { direccion: '', zona: '' } })]}
      />,
    )
    expect(within(filasDeDatos()[0]).getAllByRole('cell')[3]).toHaveTextContent('Tienda')
  })

  it('respeta el orden recibido (el servicio ya ordena por fecha descendente)', () => {
    render(
      <PedidosTable
        pedidos={[
          pedido({ id: 'a', folio: 3, cliente: { nombre: 'Tercero', telefono: '' } }),
          pedido({ id: 'b', folio: 2, cliente: { nombre: 'Segundo', telefono: '' } }),
          pedido({ id: 'c', folio: 1, cliente: { nombre: 'Primero', telefono: '' } }),
        ]}
      />,
    )
    expect(filasDeDatos().map((f) => within(f).getAllByRole('cell')[0].textContent)).toEqual([
      '#0003',
      '#0002',
      '#0001',
    ])
  })

  it('distingue visualmente pendiente y preparado, con texto y no solo color', () => {
    render(
      <PedidosTable
        pedidos={[pedido({ id: 'a' }), pedido({ id: 'b', folio: 8, estado: 'preparado' })]}
      />,
    )
    const [pendiente, preparado] = filasDeDatos()

    expect(pendiente).toHaveAttribute('data-estado', 'pendiente')
    expect(preparado).toHaveAttribute('data-estado', 'preparado')
    expect(pendiente.className).not.toBe(preparado.className)
    expect(within(preparado).getByText('Preparado')).toBeInTheDocument()
  })

  it('no incluye botones ni acciones (solo lectura)', () => {
    render(<PedidosTable pedidos={[pedido()]} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('no muestra identificadores internos ni datos fuera de las columnas', () => {
    const { container } = render(<PedidosTable pedidos={[pedido()]} />)
    expect(container).not.toHaveTextContent('id-interno-1')
    expect(container).not.toHaveTextContent('negocio-interno-1')
    expect(container).not.toHaveTextContent('5550001111')
  })

  it('sin pedidos muestra un mensaje informativo en lugar de una tabla vacía', () => {
    render(<PedidosTable pedidos={[]} />)
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinPedidos)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('con filtros activos y sin resultados muestra el mensaje de filtros', () => {
    render(<PedidosTable pedidos={[]} hayFiltrosActivos />)
    expect(screen.getByRole('status')).toHaveTextContent(MENSAJES_LISTA.sinCoincidencias)
  })
})

describe('PedidosTable (desbordamiento horizontal en móvil)', () => {
  // jsdom no mide geometría: la prueba es estructural.
  it('el contenedor con desplazamiento es posicionado (relative) y overflow-x-auto', () => {
    render(<PedidosTable pedidos={[pedido()]} />)
    const contenedor = screen.getByRole('table').parentElement
    expect(contenedor).toHaveClass('relative')
    expect(contenedor).toHaveClass('overflow-x-auto')
  })

  it('un pedido preparado con acciones activas conserva "Sin acciones disponibles" (sr-only) dentro de la tabla', () => {
    render(<PedidosTable pedidos={[pedido({ estado: 'preparado' })]} onEditar={() => {}} />)
    const texto = within(screen.getByRole('table')).getByText('Sin acciones disponibles')
    expect(texto).toHaveClass('sr-only')
  })
})