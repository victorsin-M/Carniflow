import { useId, useState } from 'react'
import { useAuth } from '../../hooks/useAuth.js'

const FORMATO_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const CLASE_CAMPO =
  'w-full rounded-md border border-carni-carbon/30 bg-white px-3 py-2 text-carni-carbon ' +
  'focus:border-carni-rojo focus:outline-none focus:ring-2 focus:ring-carni-rojo/30 ' +
  'disabled:cursor-not-allowed disabled:bg-carni-crema'

/**
 * Pantalla de inicio de sesión con correo y contraseña.
 * La contraseña solo vive en el estado de este formulario y se envía a
 * Supabase Auth; nunca se guarda en localStorage ni en ningún otro lugar.
 */
export default function LoginPage() {
  const { login, avisoSesion } = useAuth()
  const [correo, setCorreo] = useState('')
  const [contrasena, setContrasena] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)

  const idCorreo = useId()
  const idContrasena = useId()
  const idError = useId()

  async function manejarEnvio(evento) {
    evento.preventDefault()
    if (cargando) return

    const correoLimpio = correo.trim()
    if (!correoLimpio || !contrasena) {
      setError('Ingresa tu correo y tu contraseña.')
      return
    }
    if (!FORMATO_CORREO.test(correoLimpio)) {
      setError('Ingresa un correo electrónico válido.')
      return
    }

    setError(null)
    setCargando(true)
    const resultado = await login(correoLimpio, contrasena)
    if (!resultado.ok) {
      setError(resultado.error)
      setContrasena('')
    }
    setCargando(false)
  }

  const descripcionError = error ? idError : undefined

  return (
    <main className="flex min-h-screen items-center justify-center bg-carni-crema px-4 py-12 text-carni-carbon">
      <div className="w-full max-w-sm">
        <p className="mb-1 text-center text-3xl font-bold text-carni-rojo">CarniFlow</p>
        <p className="mb-8 text-center text-sm">Gestión de pedidos para tu carnicería</p>

        <form
          onSubmit={manejarEnvio}
          noValidate
          aria-labelledby="titulo-login"
          className="space-y-5 rounded-lg border border-carni-carbon/15 bg-white p-6 shadow-sm"
        >
          <h1 id="titulo-login" className="text-lg font-semibold">
            Iniciar sesión
          </h1>

          {avisoSesion && (
            <p
              role="status"
              className="rounded-md border border-carni-carbon/20 bg-carni-crema px-3 py-2 text-sm"
            >
              {avisoSesion}
            </p>
          )}

          <div>
            <label htmlFor={idCorreo} className="mb-1 block text-sm font-medium">
              Correo electrónico
            </label>
            <input
              id={idCorreo}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
              disabled={cargando}
              aria-invalid={Boolean(error)}
              aria-describedby={descripcionError}
              className={CLASE_CAMPO}
            />
          </div>

          <div>
            <label htmlFor={idContrasena} className="mb-1 block text-sm font-medium">
              Contraseña
            </label>
            <input
              id={idContrasena}
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={contrasena}
              onChange={(e) => setContrasena(e.target.value)}
              disabled={cargando}
              aria-invalid={Boolean(error)}
              aria-describedby={descripcionError}
              className={CLASE_CAMPO}
            />
          </div>

          {error && (
            <p id={idError} role="alert" className="text-sm font-medium text-carni-rojo">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={cargando}
            className="w-full rounded-md bg-carni-rojo px-4 py-2 font-semibold text-white hover:bg-carni-rojo-oscuro focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-carni-carbon disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cargando ? 'Iniciando sesión…' : 'Iniciar sesión'}
          </button>
        </form>
      </div>
    </main>
  )
}