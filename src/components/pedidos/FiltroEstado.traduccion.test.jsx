import { useState } from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import FiltroEstado from './FiltroEstado.jsx'
import { FILTRO_TODOS } from '../../utils/filtrosPedido.js'

function Contenedor() {
  const [valor, setValor] = useState(FILTRO_TODOS)
  return <FiltroEstado valor={valor} onCambiar={setValor} />
}

// Simula al traductor automático de Chrome: cada nodo de texto se sustituye
// por <font><font>texto</font></font> en su padre.
function simularTraduccion(raiz) {
  const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT)
  const nodos = []
  while (recorrido.nextNode()) nodos.push(recorrido.currentNode)
  for (const nodo of nodos) {
    if (!nodo.textContent.trim()) continue
    const externo = document.createElement('font')
    const interno = document.createElement('font')
    interno.textContent = nodo.textContent
    externo.appendChild(interno)
    nodo.parentNode.replaceChild(externo, nodo)
  }
}

describe('FiltroEstado con texto sustituido por un traductor', () => {
  it('sigue cambiando de opción y mostrando un único ✓ en la opción elegida', () => {
    render(<Contenedor />)
    const grupo = screen.getByRole('radiogroup', { name: 'Filtrar por estado' })
    simularTraduccion(grupo)

    for (const nombre of ['Pendientes', 'Preparados', 'Todos', 'Preparados', 'Pendientes']) {
      fireEvent.click(screen.getByRole('radio', { name: nombre }))

      expect(screen.getByRole('radio', { name: nombre }).checked).toBe(true)
      expect(grupo.textContent.match(/✓/g)).toHaveLength(1)
      const etiqueta = screen.getByRole('radio', { name: nombre }).closest('label')
      expect(within(etiqueta).getByText('✓').getAttribute('aria-hidden')).toBe('true')
    }

    expect(screen.getByRole('radio', { name: 'Todos' }).checked).toBe(false)
    expect(screen.getByRole('radio', { name: 'Preparados' }).checked).toBe(false)
    expect(screen.getByRole('radiogroup', { name: 'Filtrar por estado' })).toBe(grupo)
  })
})
