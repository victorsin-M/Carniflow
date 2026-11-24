import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import CampoTexto from './CampoTexto.jsx'
import CampoSelector from './CampoSelector.jsx'
import CampoTextarea from './CampoTextarea.jsx'

describe('CampoTexto', () => {
  it('asocia la etiqueta, marca obligatorio y notifica el valor', () => {
    const onChange = vi.fn()
    render(<CampoTexto label="Nombre del cliente" valor="" onChange={onChange} obligatorio />)

    const campo = screen.getByRole('textbox', { name: 'Nombre del cliente' })
    expect(campo).toBeRequired()
    expect(campo).not.toHaveAttribute('aria-invalid')

    fireEvent.change(campo, { target: { value: 'Ana' } })
    expect(onChange).toHaveBeenCalledWith('Ana')
  })

  it('con error, marca el control como inválido y lo describe con el mensaje', () => {
    render(<CampoTexto label="Zona" valor="" onChange={() => {}} error="La zona es obligatoria." />)

    const campo = screen.getByRole('textbox', { name: 'Zona' })
    expect(campo).toHaveAttribute('aria-invalid', 'true')
    expect(campo).toHaveAccessibleDescription('La zona es obligatoria.')
  })

  it('el texto de ayuda también describe al control', () => {
    render(<CampoTexto label="Importe" valor="" onChange={() => {}} ayuda="Opcional." />)
    expect(screen.getByRole('textbox', { name: 'Importe' })).toHaveAccessibleDescription('Opcional.')
  })

  it('se puede deshabilitar', () => {
    render(<CampoTexto label="Teléfono" valor="" onChange={() => {}} deshabilitado />)
    expect(screen.getByRole('textbox', { name: 'Teléfono' })).toBeDisabled()
  })
})

describe('CampoSelector', () => {
  const opciones = [
    { valor: 'domicilio', etiqueta: 'A domicilio' },
    { valor: 'tienda', etiqueta: 'Recoger en tienda' },
  ]

  it('empieza sin selección y notifica el valor elegido', () => {
    const onChange = vi.fn()
    render(<CampoSelector label="Tipo de entrega" valor="" onChange={onChange} opciones={opciones} />)

    const selector = screen.getByRole('combobox', { name: 'Tipo de entrega' })
    expect(selector).toHaveValue('')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Selecciona una opción',
      'A domicilio',
      'Recoger en tienda',
    ])

    fireEvent.change(selector, { target: { value: 'tienda' } })
    expect(onChange).toHaveBeenCalledWith('tienda')
  })

  it('muestra el error asociado', () => {
    render(
      <CampoSelector label="Forma" valor="" onChange={() => {}} opciones={opciones} error="Elige una." />,
    )
    expect(screen.getByRole('combobox', { name: 'Forma' })).toHaveAccessibleDescription('Elige una.')
  })
})

describe('CampoTextarea', () => {
  it('asocia la etiqueta y notifica el valor', () => {
    const onChange = vi.fn()
    render(<CampoTextarea label="Productos" valor="" onChange={onChange} obligatorio />)

    const area = screen.getByRole('textbox', { name: 'Productos' })
    expect(area.tagName).toBe('TEXTAREA')
    fireEvent.change(area, { target: { value: '2 kg' } })
    expect(onChange).toHaveBeenCalledWith('2 kg')
  })
})