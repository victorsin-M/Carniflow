import { useState } from 'react'
import { useAuth } from '../../hooks/useAuth.js'

/**
 * Pantalla PROVISIONAL tras el inicio de sesión.
 *
 * No muestra datos personales (correo, id, tokens) ni datos del negocio, y no
 * consulta empleados_negocios: la verificación de membresía (tarea 6.1) está
 * bloqueada hasta exponer las tablas en la Data API. Se reemplazará por
 * <PedidosPage /> (tareas 12.1 y 13.1).
 */
export default function SesionIniciada() {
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
    <main className="flex min-h-screen items-center justify-center bg-carni-crema px-4 py-12 text-carni-carbon">
      <div className="w-full max-w-md rounded-lg border border-carni-carbon/15 bg-white p-6 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-wide text-carni-verde">
          Sesión iniciada
        </p>
        <h1 className="mt-1 text-2xl font-bold">Bienvenido a CarniFlow</h1>
        <p className="mt-3 text-sm">Iniciaste sesión correctamente.</p>

        <p className="mt-4 rounded-md border border-carni-carbon/20 bg-carni-crema px-3 py-2 text-sm">
          El módulo de pedidos todavía no está disponible. Antes hay que verificar la
          carnicería asociada a tu cuenta.
        </p>

        {error && (
          <p role="alert" className="mt-4 text-sm font-medium text-carni-rojo">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={cerrarSesion}
          disabled={cerrando}
          className="mt-6 rounded-md border border-carni-carbon/40 px-4 py-2 font-semibold hover:bg-carni-crema focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60"
        >
          {cerrando ? 'Cerrando sesión…' : 'Cerrar sesión'}
        </button>
      </div>
    </main>
  )
}