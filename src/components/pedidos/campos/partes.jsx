/** Etiqueta con indicador visual de campo obligatorio. */
export function Etiqueta({ htmlFor, label, obligatorio }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
      {label}
      {obligatorio && (
        <span aria-hidden="true" className="ml-0.5 text-carni-rojo">
          *
        </span>
      )}
    </label>
  )
}

/** Texto de ayuda bajo el control. */
export function TextoAyuda({ id, ayuda }) {
  if (!ayuda) return null
  return (
    <p id={id} className="mt-1 text-xs text-carni-carbon/70">
      {ayuda}
    </p>
  )
}

/** Mensaje de error asociado al control mediante aria-describedby. */
export function MensajeError({ id, error }) {
  if (!error) return null
  return (
    <p id={id} className="mt-1 text-sm font-medium text-carni-rojo">
      {error}
    </p>
  )
}