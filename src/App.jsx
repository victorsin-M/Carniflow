import { AuthProvider } from './contexts/AuthContext.jsx'
import { useAuth } from './hooks/useAuth.js'
import LoginPage from './components/auth/LoginPage.jsx'
import ContenidoAutenticado from './components/layout/ContenidoAutenticado.jsx'

function PantallaCarga() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-carni-crema text-carni-carbon">
      <p role="status" aria-live="polite">
        Cargando…
      </p>
    </main>
  )
}

/**
 * Protege la interfaz: sin sesión activa solo se muestra el inicio de sesión.
 * Mientras se recupera la sesión se muestra una pantalla de carga para no
 * parpadear entre el login y el contenido protegido.
 */
function ContenidoProtegido() {
  const { sesionActiva, cargandoSesion } = useAuth()

  if (cargandoSesion) return <PantallaCarga />
  if (!sesionActiva) return <LoginPage />
  // PedidosPage obtiene la carnicería vía RLS antes de mostrar cualquier dato.
  return <ContenidoAutenticado />
}

export default function App() {
  return (
    <AuthProvider>
      <ContenidoProtegido />
    </AuthProvider>
  )
}