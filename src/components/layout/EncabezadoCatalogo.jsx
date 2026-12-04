import { useState } from 'react'
import { useAuth } from '../../hooks/useAuth.js'

const CLASE_BOTON =
  'rounded-md border border-carni-carbon/40 bg-white px-4 py-2 text-sm font-semibold ' +
  'hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Encabezado equivalente al de Pedidos (marca y cierre de sesión). Solo se monta
 * dentro del contenedor del Catálogo, que está oculto cuando Pedidos está activo,
 * así que nunca hay dos botones "Cerrar sesión" accesibles a la vez.
 * Mismo comportamiento y mensajes que PedidosPage.
 */
export default function EncabezadoCatalogo() {
  const { logout } = useAuth()
  const [cerrando, setCerrando] = useState(false)
  const [error, setError] = useState(null)

  async function cerrarSesion() {
    setCerrando(true)
    setError(null)
    const resultado = await logout()
    if (!resultado.ok) {
      setError(resultado.error)
      setCerrando(false)
    }
  }

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-carni-carbon/15 bg-white px-4 py-3 sm:px-6">
      <p className="text-xl font-bold text-carni-rojo">CarniFlow</p>
      <button type="button" onClick={cerrarSesion} disabled={cerrando} className={CLASE_BOTON}>
        {cerrando ? 'Cerrando sesión…' : 'Cerrar sesión'}
      </button>
      {error && (
        <p role="alert" className="w-full break-words text-sm font-medium text-carni-rojo">
          {error}
        </p>
      )}
    </header>
  )
}
