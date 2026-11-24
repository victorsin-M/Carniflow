import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  throw new Error(
    'Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY. ' +
      'Copia .env.example como .env.local y completa los valores de tu proyecto.',
  )
}

// El navegador solo debe recibir la clave pública. Si por error se configura una
// clave secreta o service_role, se detiene la app antes de exponerla (requisito 9.4).
function esClaveSecreta(clave) {
  if (clave.startsWith('sb_secret_')) return true
  try {
    const payload = clave.split('.')[1]
    if (!payload) return false
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(base64)).role === 'service_role'
  } catch {
    return false
  }
}

if (esClaveSecreta(anonKey)) {
  throw new Error(
    'VITE_SUPABASE_ANON_KEY contiene una clave secreta (service_role). ' +
      'Usa únicamente la clave pública (anon / publishable).',
  )
}

// Instancia única del cliente. La usarán pedidosService y AuthContext.
export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true, // conserva la sesión entre recargas (localStorage)
    autoRefreshToken: true, // renueva el token de acceso antes de que expire
    detectSessionInUrl: false, // solo hay correo/contraseña; no se leen tokens de la URL
  },
})
