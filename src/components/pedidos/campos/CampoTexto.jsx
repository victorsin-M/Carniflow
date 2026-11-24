import { useId } from 'react'
import { Etiqueta, MensajeError, TextoAyuda } from './partes.jsx'
import { claseControl, idsDescripcion } from './estilos.js'

/** Campo de texto con etiqueta, ayuda opcional y mensaje de error (tarea 7.1). */
export default function CampoTexto({
  ref,
  label,
  valor,
  onChange,
  error = '',
  ayuda = '',
  obligatorio = false,
  deshabilitado = false,
  type = 'text',
  inputMode,
  autoComplete = 'off',
  name,
}) {
  const id = useId()
  const idError = `${id}-error`
  const idAyuda = `${id}-ayuda`

  return (
    <div>
      <Etiqueta htmlFor={id} label={label} obligatorio={obligatorio} />
      <input
        ref={ref}
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        disabled={deshabilitado}
        required={obligatorio}
        aria-invalid={error ? true : undefined}
        aria-describedby={idsDescripcion(idAyuda, idError, ayuda, error)}
        className={claseControl(Boolean(error))}
      />
      <TextoAyuda id={idAyuda} ayuda={ayuda} />
      <MensajeError id={idError} error={error} />
    </div>
  )
}