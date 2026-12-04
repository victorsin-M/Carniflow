import { useState } from 'react'
import { useRol } from '../../hooks/useRol.js'
import CatalogoPage from '../catalogo/CatalogoPage.jsx'
import PedidosPage from '../pedidos/PedidosPage.jsx'
import EncabezadoCatalogo from './EncabezadoCatalogo.jsx'
import Navegacion from './Navegacion.jsx'

/**
 * Contenido con sesión activa. Ambas páginas permanecen montadas y solo se alterna
 * `hidden` (display:none): la página oculta no recibe foco ni se expone a
 * tecnologías de apoyo, y Pedidos conserva sus filtros y su estado.
 *
 * El rol solo decide si se ofrece el Catálogo (requiere Membresía); no autoriza nada.
 * Sin Membresía, o mientras se comprueba, solo se monta Pedidos: ni se muestra la
 * navegación ni se consulta el catálogo.
 */
export default function ContenidoAutenticado() {
  const { rol, error, sinMembresia } = useRol()
  const [destino, setDestino] = useState('pedidos')
  // Si la lectura del rol falla (no por falta de membresía) se mantiene el acceso de
  // solo consulta: el Catálogo muestra su aviso con "Reintentar" y sin controles de
  // gestión. La seguridad real la imponen RLS y las funciones SQL.
  const conMembresia = rol === 'administrador' || rol === 'empleado' || (Boolean(error) && !sinMembresia)
  const verCatalogo = conMembresia && destino === 'catalogo'

  return (
    <>
      {conMembresia && <Navegacion destino={verCatalogo ? 'catalogo' : 'pedidos'} onCambiar={setDestino} />}
      <div hidden={verCatalogo} data-testid="modulo-pedidos">
        <PedidosPage />
      </div>
      {conMembresia && (
        <div
          hidden={!verCatalogo}
          data-testid="modulo-catalogo"
          className="min-h-screen bg-carni-crema text-carni-carbon"
        >
          <EncabezadoCatalogo />
          <main>
            <CatalogoPage activo={verCatalogo} />
          </main>
        </div>
      )}
    </>
  )
}
