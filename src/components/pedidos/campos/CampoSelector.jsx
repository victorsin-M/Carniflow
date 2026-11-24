import { useId } from 'react'
import { Etiqueta, MensajeError } from './partes.jsx'
import { claseControl, idsDescripcion } from './estilos.js'

/**
 * Selector con etiqueta y mensaje de error (tarea 7.2).
 * Incluye una opción vacía inicial para obligar a elegir de forma explícita.
 */
export default function CampoSelector({
  label,
  valor,
  onChange,
  opciones,
  error = '',
  obligatorio = false,
  deshabilitado = false,
  textoVacio = 'Selecciona una opción',
  name,
}) {
  const id = useId()
  const idError = `${id}-error`

  return (
    <div>
      <Etiqueta htmlFor={id} label={label} obligatorio={obligatorio} />
      <select
        id={id}
        name={name}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        disabled={deshabilitado}
        required={obligatorio}
        aria-invalid={error ? true : undefined}
        aria-describedby={idsDescripcion(null, idError, '', error)}
        className={claseControl(Boolean(error))}
      >
        <option value="">{textoVacio}</option>
        {opciones.map((opcion) => (
          <option key={opcion.valor} value={opcion.valor}>
            {opcion.etiqueta}
          </option>
        ))}
      </select>
      <MensajeError id={idError} error={error} />
    </div>
  )
}