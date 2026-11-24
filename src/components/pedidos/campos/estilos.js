// Clases compartidas por los campos del formulario (paleta de CarniFlow).
export function claseControl(conError) {
  return (
    'w-full rounded-md border bg-white px-3 py-2 text-carni-carbon focus:outline-none focus:ring-2 ' +
    'disabled:cursor-not-allowed disabled:bg-carni-crema ' +
    (conError
      ? 'border-carni-rojo focus:ring-carni-rojo/30'
      : 'border-carni-carbon/30 focus:border-carni-carbon focus:ring-carni-carbon/20')
  )
}

/** Ids de ayuda y error que describen al control (aria-describedby). */
export function idsDescripcion(idAyuda, idError, ayuda, error) {
  const ids = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean)
  return ids.length ? ids.join(' ') : undefined
}