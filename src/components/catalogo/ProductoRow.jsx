import { useEffect, useId, useRef } from 'react'
import { formatearPrecio } from '../../utils/precio.js'

const CLASE_BOTON_BASE =
  'rounded-md border px-3 py-1 text-xs font-semibold focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-carni-carbon ' +
  'aria-disabled:cursor-wait aria-disabled:opacity-60'
const CLASE_BOTON = `${CLASE_BOTON_BASE} border-carni-carbon/40 bg-white hover:bg-carni-crema`
const CLASE_BOTON_PELIGRO = `${CLASE_BOTON_BASE} border-carni-rojo bg-white text-carni-rojo hover:bg-carni-rojo/10`
const CLASE_BOTON_CONFIRMAR = `${CLASE_BOTON_BASE} border-carni-rojo bg-carni-rojo text-white`

/**
 * Fila de un producto.
 * - Empleado (`esAdministrador` falso): solo nombre, SKU, categoría y precio.
 * - Administrador: además Estado (texto "Activo"/"Inactivo") y Acciones: Editar,
 *   Cambiar precio (solo si está activo), Historial y Desactivar (con confirmación
 *   en la fila) o Reactivar (directo).
 * - `ocupado`: hay una operación en curso sobre este producto; sus acciones quedan
 *   con aria-disabled (no `disabled`, para no perder el foco) y los clics se ignoran.
 * - `confirmando`: la celda muestra solo la confirmación de desactivación.
 *
 * `acciones` = { editar, precio, historial, pedirDesactivar, confirmarDesactivar,
 *   cancelarDesactivar, reactivar }, cada una recibe el producto (o su id).
 */
export default function ProductoRow({
  producto,
  nombreCategoria,
  esAdministrador = false,
  ocupado = false,
  confirmando = false,
  acciones = {},
}) {
  const activo = producto.estado === 'activo'

  // Un botón con aria-disabled ignora el clic mientras hay una operación en curso.
  const alPulsar = (accion) => () => {
    if (!ocupado) accion?.(producto)
  }
  const atributosBoton = (tipo) => ({
    type: 'button',
    'data-accion': tipo,
    'data-producto-id': producto.id,
    'aria-disabled': ocupado || undefined,
  })

  let celdaAcciones = null
  if (esAdministrador) {
    if (confirmando) {
      celdaAcciones = (
        <ConfirmacionDesactivar
          idProducto={producto.id}
          nombre={producto.nombre}
          ocupado={ocupado}
          onConfirmar={() => acciones.confirmarDesactivar?.(producto)}
          onCancelar={() => acciones.cancelarDesactivar?.(producto)}
        />
      )
    } else {
      celdaAcciones = (
        <div className="flex flex-wrap items-center gap-2">
          <button
            {...atributosBoton('editar')}
            aria-label={`Editar ${producto.nombre}`}
            onClick={alPulsar(acciones.editar)}
            className={CLASE_BOTON}
          >
            Editar
          </button>
          {activo && (
            <button
              {...atributosBoton('precio')}
              aria-label={`Cambiar precio de ${producto.nombre}`}
              onClick={alPulsar(acciones.precio)}
              className={CLASE_BOTON}
            >
              Cambiar precio
            </button>
          )}
          <button
            {...atributosBoton('historial')}
            aria-label={`Historial de precios de ${producto.nombre}`}
            onClick={alPulsar(acciones.historial)}
            className={CLASE_BOTON}
          >
            Historial
          </button>
          {activo ? (
            <button
              {...atributosBoton('estado')}
              aria-label={`Desactivar ${producto.nombre}`}
              onClick={alPulsar(acciones.pedirDesactivar)}
              className={CLASE_BOTON_PELIGRO}
            >
              Desactivar
            </button>
          ) : (
            <button
              {...atributosBoton('estado')}
              aria-label={`Reactivar ${producto.nombre}`}
              onClick={alPulsar(acciones.reactivar)}
              className={CLASE_BOTON}
            >
              {ocupado ? 'Reactivando…' : 'Reactivar'}
            </button>
          )}
        </div>
      )
    }
  }

  return (
    <tr
      data-producto-id={producto.id}
      data-estado={producto.estado}
      className={`border-b border-carni-carbon/10 last:border-b-0 ${activo ? '' : 'bg-carni-carbon/5'}`}
    >
      <td className="min-w-40 break-words px-3 py-2 font-semibold">{producto.nombre}</td>
      <td className="whitespace-nowrap px-3 py-2">{producto.sku || 'Sin SKU'}</td>
      <td className="min-w-24 break-words px-3 py-2">{nombreCategoria || 'Sin categoría'}</td>
      <td className="whitespace-nowrap px-3 py-2">
        {formatearPrecio(producto.precioVigente, producto.unidadVenta)}
      </td>
      {esAdministrador && (
        <td className="whitespace-nowrap px-3 py-2">
          <span
            className={`inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${
              activo
                ? 'border-carni-verde bg-carni-verde text-white'
                : 'border-carni-carbon/40 bg-white text-carni-carbon'
            }`}
          >
            {activo ? 'Activo' : 'Inactivo'}
          </span>
        </td>
      )}
      {esAdministrador && <td className="px-3 py-2">{celdaAcciones}</td>}
    </tr>
  )
}

/**
 * Confirmación en la misma fila. Al aparecer, el foco va a "Cancelar" (opción
 * segura). Escape cancela. Mientras se desactiva, los botones quedan con
 * aria-disabled y los clics se ignoran.
 */
function ConfirmacionDesactivar({ idProducto, nombre, ocupado, onConfirmar, onCancelar }) {
  const idTexto = useId()
  const cancelarRef = useRef(null)

  // Solo al abrir: si la fila se vuelve a montar con la operación en curso, no se roba el foco.
  const enfocarAlMontar = useRef(!ocupado)
  useEffect(() => {
    if (enfocarAlMontar.current) cancelarRef.current?.focus()
  }, [])

  function alPulsarTecla(evento) {
    if (evento.key !== 'Escape') return
    evento.stopPropagation()
    if (!ocupado) onCancelar()
  }

  return (
    <div
      role="group"
      data-confirmacion-id={idProducto}
      aria-labelledby={idTexto}
      aria-busy={ocupado || undefined}
      onKeyDown={alPulsarTecla}
      className="flex flex-wrap items-center gap-2"
    >
      <span id={idTexto} aria-live="polite" className="text-xs font-medium">
        {ocupado ? `Desactivando ${nombre}…` : `¿Desactivar ${nombre}?`}
      </span>
      <button
        type="button"
        aria-disabled={ocupado || undefined}
        onClick={() => {
          if (!ocupado) onConfirmar()
        }}
        className={CLASE_BOTON_CONFIRMAR}
      >
        {ocupado ? 'Desactivando…' : 'Confirmar'}
      </button>
      <button
        ref={cancelarRef}
        type="button"
        aria-disabled={ocupado || undefined}
        onClick={() => {
          if (!ocupado) onCancelar()
        }}
        className={CLASE_BOTON}
      >
        Cancelar
      </button>
    </div>
  )
}
