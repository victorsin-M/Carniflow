import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import HistorialPanel from './HistorialPanel.jsx'
import { formatearFechaHistorial } from '../../utils/fechaHistorial.js'

const PRODUCTO = { id: 'p1', nombre: 'Arrachera' }

// Fechas locales construidas con componentes, para no depender de la zona del equipo.
const iso = (a, m, d, h, min) => new Date(a, m - 1, d, h, min).toISOString()

const REGISTROS = [
  {
    id: 'r2',
    precioAnterior: '100.00',
    precioNuevo: '1250.5',
    motivo: 'Ajuste',
    cambiadoPor: 'ana@x.com',
    cambiadoEn: iso(2025, 3, 7, 14, 5),
  },
  {
    id: 'r1',
    precioAnterior: null,
    precioNuevo: '100.00',
    motivo: '',
    cambiadoPor: null,
    cambiadoEn: iso(2025, 1, 2, 0, 9),
  },
]

function montar(obtenerHistorial, onCerrar = vi.fn(), producto = PRODUCTO) {
  const vista = render(
    <HistorialPanel producto={producto} obtenerHistorial={obtenerHistorial} onCerrar={onCerrar} />,
  )
  return { onCerrar, ...vista }
}

describe('formatearFechaHistorial', () => {
  it('usa DD/MM/AAAA HH:mm de 24 horas con ceros a la izquierda', () => {
    expect(formatearFechaHistorial(iso(2025, 1, 2, 0, 9))).toBe('02/01/2025 00:09')
    expect(formatearFechaHistorial(iso(2025, 12, 31, 23, 59))).toBe('31/12/2025 23:59')
  })

  it('devuelve "—" para fechas ausentes o inválidas', () => {
    expect(formatearFechaHistorial(null)).toBe('—')
    expect(formatearFechaHistorial('no es fecha')).toBe('—')
  })
})

describe('HistorialPanel', () => {
  it('muestra carga, luego la tabla en el orden recibido con los valores de reemplazo', async () => {
    let resolver
    const obtener = vi.fn(() => new Promise((r) => (resolver = r)))
    montar(obtener)
    expect(screen.getByRole('dialog', { name: 'Historial de precios' })).toHaveAttribute(
      'aria-modal',
      'true',
    )
    expect(screen.getByText('Cargando historial…')).toBeInTheDocument()
    expect(obtener).toHaveBeenCalledWith('p1')

    await act(async () => resolver({ ok: true, historial: REGISTROS }))
    expect(screen.queryByText('Cargando historial…')).not.toBeInTheDocument()

    const filas = screen.getAllByRole('row').slice(1)
    expect(filas).toHaveLength(2)
    const c1 = within(filas[0]).getAllByRole('cell').map((c) => c.textContent)
    expect(c1).toEqual(['07/03/2025 14:05', 'ana@x.com', '$100.00', '$1,250.50', 'Ajuste'])
    const c2 = within(filas[1]).getAllByRole('cell').map((c) => c.textContent)
    expect(c2).toEqual(['02/01/2025 00:09', 'Usuario no disponible', 'Precio inicial', '$100.00', '—'])
  })

  it('la tabla está en un contenedor relative con desplazamiento horizontal', async () => {
    montar(vi.fn().mockResolvedValue({ ok: true, historial: REGISTROS }))
    const tabla = await screen.findByRole('table')
    expect(tabla.parentElement).toHaveClass('relative', 'overflow-x-auto')
  })

  it('con error muestra alerta y "Reintentar" sin registros; reintentar carga', async () => {
    const obtener = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'Falló la consulta.' })
      .mockResolvedValueOnce({ ok: true, historial: REGISTROS })
    montar(obtener)
    expect(await screen.findByRole('alert')).toHaveTextContent('Falló la consulta.')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(obtener).toHaveBeenCalledTimes(2)
  })

  it('enfoca el primer control y Escape cierra; Tab queda dentro', async () => {
    const { onCerrar } = montar(vi.fn().mockResolvedValue({ ok: true, historial: [] }))
    const cerrar = screen.getByRole('button', { name: 'Cerrar' })
    expect(cerrar).toHaveFocus()
    fireEvent.keyDown(cerrar, { key: 'Tab' })
    expect(cerrar).toHaveFocus()
    fireEvent.keyDown(cerrar, { key: 'Escape' })
    expect(onCerrar).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('Cargando historial…')).not.toBeInTheDocument())
  })

  it('descarta la respuesta de un producto anterior al cambiar de producto', async () => {
    const pendientes = {}
    const obtener = vi.fn((id) => new Promise((r) => (pendientes[id] = r)))
    const { rerender, onCerrar } = montar(obtener)
    rerender(
      <HistorialPanel producto={{ id: 'p2', nombre: 'Costilla' }} obtenerHistorial={obtener} onCerrar={onCerrar} />,
    )
    await act(async () => pendientes.p1({ ok: true, historial: REGISTROS }))
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('Cargando historial…')).toBeInTheDocument()

    await act(async () => pendientes.p2({ ok: true, historial: [REGISTROS[1]] }))
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  it('no actualiza el estado si se desmonta antes de recibir la respuesta', async () => {
    let resolver
    const errores = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = montar(vi.fn(() => new Promise((r) => (resolver = r))))
    unmount()
    await act(async () => resolver({ ok: true, historial: REGISTROS }))
    expect(errores).not.toHaveBeenCalled()
    errores.mockRestore()
  })
})
