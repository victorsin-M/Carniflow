import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GestorCategorias, {
  MENSAJE_DUPLICADA,
  MENSAJE_INCIERTO_CATEGORIA,
  MENSAJE_NOMBRE_LARGO,
  MENSAJE_NOMBRE_VACIO,
} from './GestorCategorias.jsx'

afterEach(cleanup)

const CATEGORIAS = [
  { id: 'c3', nombre: 'Res' },
  { id: 'c1', nombre: 'Árbol' },
  { id: 'c2', nombre: 'Cerdo' },
]

function montar(props = {}) {
  const onCrear = props.onCrear ?? vi.fn().mockResolvedValue({ ok: true })
  const onRenombrar = props.onRenombrar ?? vi.fn().mockResolvedValue({ ok: true })
  const onCerrar = props.onCerrar ?? vi.fn()
  render(
    <GestorCategorias
      categorias={props.categorias ?? CATEGORIAS}
      onCrear={onCrear}
      onRenombrar={onRenombrar}
      onCerrar={onCerrar}
    />,
  )
  return { onCrear, onRenombrar, onCerrar }
}

const campoNuevo = () => screen.getByLabelText('Nueva categoría')
const escribirNuevo = (v) => fireEvent.change(campoNuevo(), { target: { value: v } })
const crear = () => fireEvent.click(screen.getByRole('button', { name: 'Crear categoría' }))
const renombrar = (nombre) => fireEvent.click(screen.getByRole('button', { name: `Renombrar ${nombre}` }))
const campoEdicion = () => screen.getByLabelText(/^Nuevo nombre de/)
const alerta = () => screen.getByRole('alert')

describe('GestorCategorias', () => {
  it('es un diálogo modal con foco inicial y lista en orden alfabético español, sin borrado', () => {
    montar()
    expect(screen.getByRole('dialog', { name: 'Gestionar categorías' })).toHaveAttribute('aria-modal', 'true')
    expect(campoNuevo()).toHaveFocus()
    const items = within(screen.getByRole('list', { name: 'Categorías' })).getAllByRole('listitem')
    expect(items.map((li) => li.textContent.replace('Renombrar', ''))).toEqual(['Árbol', 'Cerdo', 'Res'])
    expect(screen.queryByRole('button', { name: /eliminar|borrar/i })).toBeNull()
  })

  it('crea una categoría con el nombre recortado y confirma en role=status', async () => {
    const { onCrear } = montar()
    escribirNuevo('  Pollo  ')
    crear()
    await waitFor(() => expect(onCrear).toHaveBeenCalledWith('Pollo'))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Categoría «Pollo» creada.'))
    expect(campoNuevo()).toHaveValue('')
    await waitFor(() => expect(campoNuevo()).toHaveFocus())
  })

  it('rechaza nombre vacío o de más de 50 caracteres sin llamar al servicio', () => {
    const { onCrear } = montar()
    escribirNuevo('   ')
    crear()
    expect(screen.getByText(MENSAJE_NOMBRE_VACIO)).toBeInTheDocument()
    expect(campoNuevo()).toHaveAttribute('aria-invalid', 'true')
    escribirNuevo('x'.repeat(51))
    crear()
    expect(screen.getByText(MENSAJE_NOMBRE_LARGO)).toBeInTheDocument()
    escribirNuevo('x'.repeat(50))
    expect(campoNuevo()).not.toHaveAttribute('aria-invalid')
    expect(onCrear).not.toHaveBeenCalled()
  })

  it('detecta localmente un duplicado equivalente (mayúsculas y tildes)', () => {
    const { onCrear } = montar()
    escribirNuevo(' ARBOL ')
    crear()
    expect(screen.getByText(MENSAJE_DUPLICADA)).toBeInTheDocument()
    expect(campoNuevo()).toHaveAttribute('aria-invalid', 'true')
    expect(onCrear).not.toHaveBeenCalled()
  })

  it('muestra junto al campo el error del servidor (CF106) y conserva el texto', async () => {
    const onCrear = vi.fn().mockResolvedValue({ ok: false, error: 'Esa categoría ya existe.' })
    montar({ onCrear })
    escribirNuevo('Pollo')
    crear()
    expect(await screen.findByText('Esa categoría ya existe.')).toBeInTheDocument()
    expect(campoNuevo()).toHaveValue('Pollo')
    expect(campoNuevo()).toHaveAttribute('aria-invalid', 'true')
  })

  it('resultado incierto: avisa sin afirmar éxito', async () => {
    const onCrear = vi.fn().mockResolvedValue({ ok: false, incierto: true })
    montar({ onCrear })
    escribirNuevo('Pollo')
    crear()
    await waitFor(() => expect(alerta()).toHaveTextContent(MENSAJE_INCIERTO_CATEGORIA))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('bloquea el doble envío', async () => {
    let resolver
    const onCrear = vi.fn(() => new Promise((r) => (resolver = r)))
    montar({ onCrear })
    escribirNuevo('Pollo')
    const form = campoNuevo().closest('form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(onCrear).toHaveBeenCalledTimes(1)
    resolver({ ok: true })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('creada'))
  })

  it('renombra en línea, confirma y devuelve el foco al botón Renombrar', async () => {
    const { onRenombrar } = montar()
    renombrar('Cerdo')
    expect(campoEdicion()).toHaveValue('Cerdo')
    expect(campoEdicion()).toHaveFocus()
    fireEvent.change(campoEdicion(), { target: { value: ' Puerco ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onRenombrar).toHaveBeenCalledWith('c2', 'Puerco'))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Categoría renombrada a «Puerco».'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renombrar Cerdo' })).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull()
  })

  it('permite renombrar solo con cambio de mayúsculas (no cuenta como duplicado propio)', async () => {
    const { onRenombrar } = montar()
    renombrar('Cerdo')
    fireEvent.change(campoEdicion(), { target: { value: 'CERDO' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onRenombrar).toHaveBeenCalledWith('c2', 'CERDO'))
  })

  it('rechaza renombrar a otra categoría existente o a nombre inválido', () => {
    const { onRenombrar } = montar()
    renombrar('Cerdo')
    fireEvent.change(campoEdicion(), { target: { value: 'res' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(screen.getByText(MENSAJE_DUPLICADA)).toBeInTheDocument()
    fireEvent.change(campoEdicion(), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(screen.getByText(MENSAJE_NOMBRE_VACIO)).toBeInTheDocument()
    expect(onRenombrar).not.toHaveBeenCalled()
  })

  it('error del servidor al renombrar queda junto al campo y la edición sigue abierta', async () => {
    const onRenombrar = vi.fn().mockResolvedValue({ ok: false, error: 'Esa categoría ya existe.' })
    montar({ onRenombrar })
    renombrar('Cerdo')
    fireEvent.change(campoEdicion(), { target: { value: 'Puerco' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Esa categoría ya existe.')).toBeInTheDocument()
    expect(campoEdicion()).toHaveValue('Puerco')
    await waitFor(() => expect(campoEdicion()).toHaveFocus())
  })

  it('Cancelar descarta la edición y devuelve el foco; Escape solo cancela la edición abierta', async () => {
    const { onRenombrar, onCerrar } = montar()
    renombrar('Res')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renombrar Res' })).toHaveFocus())

    renombrar('Res')
    fireEvent.keyDown(campoEdicion(), { key: 'Escape' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renombrar Res' })).toHaveFocus())
    expect(onCerrar).not.toHaveBeenCalled()

    fireEvent.keyDown(campoNuevo(), { key: 'Escape' })
    expect(onCerrar).toHaveBeenCalledTimes(1)
    expect(onRenombrar).not.toHaveBeenCalled()
  })

  it('atrapa el foco con Tab y Mayús+Tab', () => {
    montar()
    const cerrar = screen.getByRole('button', { name: 'Cerrar' })
    cerrar.focus()
    fireEvent.keyDown(cerrar, { key: 'Tab' })
    expect(campoNuevo()).toHaveFocus()
    fireEvent.keyDown(campoNuevo(), { key: 'Tab', shiftKey: true })
    expect(cerrar).toHaveFocus()
  })
})
