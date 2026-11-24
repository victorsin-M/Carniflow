import { useId } from 'react'
import { Etiqueta, MensajeError, TextoAyuda } from './partes.jsx'
import { claseControl, idsDescripcion } from './estilos.js'

/** Área de texto con etiqueta, ayuda opcional y mensaje de error (tarea 7.3). */
export default function CampoTextarea({
  label,
  valor,
  onChange,
  error = '',
  ayuda = '',
  obligatorio = false,
  deshabilitado = false,
  filas = 3,
  name,
}) {
  const id = useId()
  const idError = `${id}-error`
  const idAyuda = `${id}-ayuda`

  return (
    <div>
      <Etiqueta htmlFor={id} label={label} obligatorio={obligatorio} />
      <textarea
        id={id}
        name={name}
        rows={filas}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        disabled={deshabilitado}
        required={obligatorio}
        aria-invalid={error ? true : undefined}
        aria-describedby={idsDescripcion(idAyuda, idError, ayuda, error)}
        className={`${claseControl(Boolean(error))} resize-y`}
      />
      <TextoAyuda id={idAyuda} ayuda={ayuda} />
      <MensajeError id={idError} error={error} />
    </div>
  )
}