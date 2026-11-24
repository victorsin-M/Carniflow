// Reglas del formulario de pedido (Requisito 2).
// El servidor (crear_pedido) vuelve a validar todo; estas reglas dan
// retroalimentación inmediata al empleado y evitan enviar datos inválidos.

export const FORMAS_PAGO = ['Efectivo', 'Tarjeta', 'Transferencia']

export const OPCIONES_TIPO_ENTREGA = [
  { valor: 'domicilio', etiqueta: 'A domicilio' },
  { valor: 'tienda', etiqueta: 'Recoger en tienda' },
]

export const OPCIONES_FORMA_PAGO = FORMAS_PAGO.map((forma) => ({ valor: forma, etiqueta: forma }))

export const CAMPOS_INICIALES = Object.freeze({
  clienteNombre: '',
  clienteTelefono: '',
  tipoEntrega: '',
  direccion: '',
  zona: '',
  productos: '',
  importe: '',
  formaPago: '',
  observaciones: '',
})

export const MENSAJES_VALIDACION = {
  clienteNombre: 'El nombre del cliente es obligatorio.',
  tipoEntrega: 'Selecciona el tipo de entrega.',
  direccion: 'La dirección de entrega es obligatoria para pedidos a domicilio.',
  zona: 'La zona de entrega es obligatoria para pedidos a domicilio.',
  productos: 'Indica los productos y cantidades del pedido.',
  formaPago: 'La forma de pago es obligatoria.',
  importe: 'El importe debe ser un número mayor que cero, o déjalo en blanco.',
  importeFormato:
    'Escribe el importe sin separador de miles, con punto o coma solo para los decimales (máximo 2). Ejemplo: 1500,50.',
}

// Campos que se validan, en el orden en que aparecen en el formulario.
export const CAMPOS_VALIDADOS = [
  'clienteNombre',
  'tipoEntrega',
  'direccion',
  'zona',
  'productos',
  'importe',
  'formaPago',
]

// Hasta 7 dígitos enteros (máximo 9 999 999,99), sin separador de miles, y un
// separador decimal opcional (punto o coma) con 1 o 2 decimales.
const FORMATO_IMPORTE = /^\d{1,7}(?:[.,]\d{1,2})?$/

/**
 * Interpreta el importe escrito por el empleado.
 * Vacío = Importe_Pendiente (null). "1500,50" y "1500.50" → 1500.5.
 * "1,500" o "1.500,00" se rechazan: no se adivinan separadores de miles.
 *
 * @returns {{ valido: true, valor: number | null } | { valido: false, error: string }}
 */
export function interpretarImporte(texto) {
  const limpio = String(texto ?? '').trim()
  if (limpio === '') return { valido: true, valor: null }
  if (/^-/.test(limpio)) return { valido: false, error: MENSAJES_VALIDACION.importe }
  if (!FORMATO_IMPORTE.test(limpio)) {
    return { valido: false, error: MENSAJES_VALIDACION.importeFormato }
  }
  const valor = Number(limpio.replace(',', '.'))
  if (!(valor > 0)) return { valido: false, error: MENSAJES_VALIDACION.importe }
  return { valido: true, valor }
}

const vacio = (valor) => String(valor ?? '').trim() === ''

/** Devuelve el mensaje de error de un campo, o '' si es válido. */
export function validarCampo(nombre, campos) {
  const aDomicilio = campos.tipoEntrega === 'domicilio'

  switch (nombre) {
    case 'clienteNombre':
      return vacio(campos.clienteNombre) ? MENSAJES_VALIDACION.clienteNombre : ''
    case 'tipoEntrega':
      return OPCIONES_TIPO_ENTREGA.some((o) => o.valor === campos.tipoEntrega)
        ? ''
        : MENSAJES_VALIDACION.tipoEntrega
    case 'direccion':
      return aDomicilio && vacio(campos.direccion) ? MENSAJES_VALIDACION.direccion : ''
    case 'zona':
      return aDomicilio && vacio(campos.zona) ? MENSAJES_VALIDACION.zona : ''
    case 'productos':
      return vacio(campos.productos) ? MENSAJES_VALIDACION.productos : ''
    case 'formaPago':
      return FORMAS_PAGO.includes(campos.formaPago) ? '' : MENSAJES_VALIDACION.formaPago
    case 'importe': {
      const resultado = interpretarImporte(campos.importe)
      return resultado.valido ? '' : resultado.error
    }
    default:
      return ''
  }
}

/** Valida todo el formulario. Devuelve solo los campos con error. */
export function validarPedido(campos) {
  const errores = {}
  for (const nombre of CAMPOS_VALIDADOS) {
    const error = validarCampo(nombre, campos)
    if (error) errores[nombre] = error
  }
  return errores
}

/**
 * Convierte el formulario (ya validado) en los datos que recibe crearPedido.
 * Recorta espacios, convierte el importe y deja dirección y zona vacías cuando
 * el pedido es para recoger en tienda.
 */
export function prepararDatosPedido(campos) {
  if (Object.keys(validarPedido(campos)).length > 0) {
    throw new Error('prepararDatosPedido requiere un formulario válido.')
  }
  const texto = (valor) => String(valor ?? '').trim()
  const tienda = campos.tipoEntrega === 'tienda'

  return {
    clienteNombre: texto(campos.clienteNombre),
    clienteTelefono: texto(campos.clienteTelefono),
    tipoEntrega: campos.tipoEntrega,
    direccion: tienda ? '' : texto(campos.direccion),
    zona: tienda ? '' : texto(campos.zona),
    productos: texto(campos.productos),
    importe: interpretarImporte(campos.importe).valor,
    formaPago: campos.formaPago,
    observaciones: texto(campos.observaciones),
  }
}

// ---------------------------------------------------------------------------
// Edición: convertir un pedido existente en campos del formulario
// ---------------------------------------------------------------------------

/**
 * Importe guardado → texto editable. null (Importe_Pendiente) → ''.
 * Usa punto decimal y nunca notación exponencial; el empleado puede escribir
 * después con punto o coma. Un valor guardado que ya no cumpla las reglas
 * (p. ej. 3 decimales) se muestra tal cual y la validación pide corregirlo.
 */
export function importeATexto(importe) {
  if (importe === null || importe === undefined || importe === '') return ''
  const n = Number(importe)
  if (!Number.isFinite(n)) return String(importe)
  if (Number.isInteger(n)) return n.toFixed(0)
  const redondeado = Math.round(n * 100) / 100
  return redondeado === n ? n.toFixed(2).replace(/0$/, '') : String(n)
}

/** Pedido (modelo de la app) → valores iniciales del formulario. */
export function camposDesdePedido(pedido) {
  const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor))
  return {
    clienteNombre: texto(pedido?.cliente?.nombre),
    clienteTelefono: texto(pedido?.cliente?.telefono),
    tipoEntrega: texto(pedido?.tipoEntrega),
    direccion: texto(pedido?.entrega?.direccion),
    zona: texto(pedido?.entrega?.zona),
    productos: texto(pedido?.productos),
    importe: importeATexto(pedido?.importe),
    formaPago: texto(pedido?.formaPago),
    observaciones: texto(pedido?.observaciones),
  }
}

/**
 * Datos editables del pedido tal como están guardados, normalizados igual que
 * prepararDatosPedido (espacios recortados; dirección y zona vacías si es
 * para recoger en tienda). No valida: sirve solo para comparar.
 */
function datosGuardados(pedido) {
  const texto = (valor) => String(valor ?? '').trim()
  const tienda = pedido?.tipoEntrega === 'tienda'
  const importe = pedido?.importe
  return {
    clienteNombre: texto(pedido?.cliente?.nombre),
    clienteTelefono: texto(pedido?.cliente?.telefono),
    tipoEntrega: pedido?.tipoEntrega ?? '',
    direccion: tienda ? '' : texto(pedido?.entrega?.direccion),
    zona: tienda ? '' : texto(pedido?.entrega?.zona),
    productos: texto(pedido?.productos),
    importe: importe === null || importe === undefined ? null : Number(importe),
    formaPago: pedido?.formaPago ?? '',
    observaciones: texto(pedido?.observaciones),
  }
}

const CAMPOS_EDITABLES = Object.keys(CAMPOS_INICIALES)

/**
 * true si los datos preparados del formulario son idénticos a los guardados
 * (por ejemplo, el empleado solo agregó espacios o escribió "150,00" donde
 * había 150). En ese caso no hace falta llamar al servidor.
 */
export function sinCambios(datosPreparados, pedido) {
  const guardados = datosGuardados(pedido)
  return CAMPOS_EDITABLES.every((campo) => Object.is(datosPreparados[campo], guardados[campo]))
}
