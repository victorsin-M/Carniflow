const dos = (n) => String(n).padStart(2, '0')

/**
 * Formato DD/MM/AAAA HH:mm (24 h) en la zona horaria local del navegador.
 * Se arma a mano con los getters locales de Date (getDate, getHours, ...) para no
 * depender de la configuración regional de Intl, que varía entre navegadores.
 * Una fecha ausente o inválida se muestra como "—".
 */
export function formatearFechaHistorial(iso) {
  if (iso == null) return '—'
  const f = new Date(iso)
  if (Number.isNaN(f.getTime())) return '—'
  return (
    `${dos(f.getDate())}/${dos(f.getMonth() + 1)}/${f.getFullYear()} ` +
    `${dos(f.getHours())}:${dos(f.getMinutes())}`
  )
}
