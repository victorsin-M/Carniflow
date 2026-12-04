import { useEffect, useRef, useState } from 'react'

/** Pausa tras el último cambio de búsqueda o filtro antes de anunciar (Requisito 5.11). */
export const PAUSA_ANUNCIO_CATALOGO_MS = 500

function textoAnuncioCatalogo(cantidad) {
  if (cantidad === 0) return 'Ningún producto encontrado.'
  return cantidad === 1 ? '1 producto encontrado.' : `${cantidad} productos encontrados.`
}

/**
 * Región aria-live (siempre montada, sin role) que anuncia el número de resultados
 * 500 ms después del último cambio de búsqueda o filtros. No anuncia al montar ni
 * mientras carga, y omite el anuncio si el número es igual al último anunciado.
 *
 * @param {{
 *   cantidad: number,
 *   cargando?: boolean,
 *   textoBusqueda: string,
 *   filtroCategoria: string,
 *   filtroEstado: string,
 * }} props
 */
export default function AnuncioResultadosCatalogo({
  cantidad,
  cargando = false,
  textoBusqueda,
  filtroCategoria,
  filtroEstado,
}) {
  const [anuncio, setAnuncio] = useState('')
  const actual = useRef({ cantidad, cargando })
  const ultimoAnunciado = useRef(null)
  const primeraVez = useRef(true)

  useEffect(() => {
    actual.current = { cantidad, cargando }
  })

  useEffect(() => {
    if (primeraVez.current) {
      primeraVez.current = false
      return undefined
    }
    const temporizador = setTimeout(() => {
      const { cantidad: n, cargando: cargandoAhora } = actual.current
      if (cargandoAhora || !Number.isInteger(n) || n < 0) return
      if (ultimoAnunciado.current === n) return
      ultimoAnunciado.current = n
      setAnuncio(textoAnuncioCatalogo(n))
    }, PAUSA_ANUNCIO_CATALOGO_MS)
    return () => clearTimeout(temporizador)
  }, [textoBusqueda, filtroCategoria, filtroEstado])

  return (
    <p aria-live="polite" aria-atomic="true" data-anuncio-resultados className="sr-only">
      {anuncio}
    </p>
  )
}
