import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './useAuth.js'
import { useRol } from './useRol.js'
import {
  cambiarEstado as cambiarEstadoServicio,
  cambiarPrecio as cambiarPrecioServicio,
  crearCategoria as crearCategoriaServicio,
  crearProducto as crearProductoServicio,
  editarProducto as editarProductoServicio,
  obtenerCatalogo,
  obtenerHistorial,
  renombrarCategoria as renombrarCategoriaServicio,
} from '../services/catalogoService.js'
import {
  FILTRO_CATEGORIA_TODAS,
  FILTRO_ESTADO_TODOS,
  FILTRO_SIN_CATEGORIA,
  FILTROS_ESTADO_PRODUCTO,
  filtrarCatalogo,
  ordenarProductos,
} from '../utils/filtrosCatalogo.js'
import { limitarConsulta } from '../utils/filtrosPedido.js'

/** Tiempo máximo de la carga del catálogo (Requisito 4.8). */
export const TIEMPO_CARGA_MS = 15000
/** Tiempo máximo del cambio de estado antes de tratarlo como no confirmado (Requisito 12.12). */
export const TIEMPO_CAMBIO_ESTADO_MS = 10000

// Marca interna: venció el tiempo máximo y la llamada original sigue pendiente.
const LIMITE_VENCIDO = Symbol('limite-vencido')

const SIN_ELEMENTOS = Object.freeze([])
const SIN_IDS = Object.freeze(new Set())

export const MENSAJES_CATALOGO_HOOK = Object.freeze({
  sinSesion: 'Tu sesión ha expirado. Por favor inicia sesión de nuevo.',
  enCurso: 'Ya hay una operación en curso sobre este elemento. Espera a que termine.',
  creacionEnCurso: 'Ya se está creando un elemento. Espera a que termine.',
  sesionCambiada: 'La sesión cambió mientras se completaba la operación. Actualiza el catálogo.',
  carga: 'Ocurrió un error inesperado al cargar el catálogo. Intenta de nuevo más tarde.',
  cargaLenta: 'El catálogo tardó demasiado en cargar. Intenta de nuevo.',
  estadoNoConfirmado:
    'No se pudo confirmar el cambio de estado. Actualizamos el catálogo; revisa el estado del producto antes de volver a intentarlo.',
  generico: 'La operación no se completó. Puedes intentarlo de nuevo.',
  incierto:
    'No se pudo confirmar la operación. Actualiza el catálogo antes de volver a intentarlo.',
})

// Claves de candado que no son ids de producto.
const CLAVE_CREAR_PRODUCTO = 'crear-producto'
const CLAVE_CREAR_CATEGORIA = 'crear-categoria'
const claveCategoria = (id) => `categoria:${id}`

const estadoVacio = (generacion) => ({
  generacion,
  productos: SIN_ELEMENTOS,
  categorias: SIN_ELEMENTOS,
  errorCarga: null,
  cargando: false,
  cargado: false,
})

// Estado de la sesión indicada: si el guardado es de otra sesión, parte de cero.
const base = (previo, generacion) => (previo.generacion === generacion ? previo : estadoVacio(generacion))

// Reemplaza el elemento con el mismo id en su posición o lo añade al final.
function upsert(lista, elemento) {
  const i = lista.findIndex((e) => e.id === elemento.id)
  return i >= 0 ? lista.map((e, j) => (j === i ? elemento : e)) : [...lista, elemento]
}

const conProducto = (previo, producto) => ({ ...previo, productos: upsert(previo.productos, producto) })
const conCategoria = (previo, categoria) => ({ ...previo, categorias: upsert(previo.categorias, categoria) })

// Estado interno de UNA sesión (se crea de nuevo en cada inicio o cierre de sesión,
// aunque sea el mismo usuario). Vive en un ref: no provoca renders.
//   numero:  número de la última consulta iniciada; solo la última aplica su respuesta.
//   enVuelo: hay una consulta del catálogo sin terminar.
//   locks:   candados: clave → 'editar' | 'precio' | 'estado' | 'crear' | 'categoria'.
function nuevaSesion(generacion, idUsuario) {
  return { generacion, idUsuario, numero: 0, enVuelo: false, locks: new Map() }
}

const TIPOS_PRODUCTO = new Set(['editar', 'precio', 'estado'])

/**
 * Hook central del Catálogo de productos.
 *
 * Seguridad: el rol (`useRol`) solo decide qué controles se muestran. La
 * autorización real está en el backend (RLS y funciones SQL), que rechaza toda
 * escritura de quien no sea administrador.
 *
 * Garantías:
 *   - Sin sesión no se llama al servicio y no se devuelven datos.
 *   - Generación de sesión (cambia en cada cierre e inicio, también con el mismo
 *     usuario): catálogo, filtros, rol y operaciones en curso se descartan al cambiar
 *     y las respuestas tardías de una sesión anterior no tocan el estado.
 *   - Consultas: `actualizar()` no hace nada mientras hay una en vuelo. Si una
 *     operación propia necesita recargar con otra en vuelo, la nueva la sustituye:
 *     cada consulta lleva un número y solo se aplica la respuesta de la última.
 *   - Candados: una segunda operación sobre el mismo producto (y un segundo `crear`)
 *     se rechaza mientras hay otra en curso. Si vence el tiempo máximo del cambio de
 *     estado, el resultado queda incierto pero el candado se mantiene hasta que la
 *     llamada original termine (puede seguir ejecutándose en el servidor); entonces
 *     se libera y se recarga. Al cambiar de sesión, todo se descarta.
 *   - Tras cada operación correcta se aplica el resultado localmente y se recarga
 *     (Decisión S10). Un resultado `incierto` recarga una vez y no reintenta.
 *   - Los filtros se conservan en las recargas y se reinician con la sesión.
 *
 * Acciones: devuelven `{ ok, error?, incierto?, producto? | categoria? }`;
 * `obtenerHistorial` devuelve `{ ok, historial?, error? }`. Nunca lanzan.
 */
export function useCatalogo({ activo = true } = {}) {
  const { empleado, sesionActiva } = useAuth()
  const { esAdministrador, rol, cargando: cargandoRol, error: errorRol, reintentar: reintentarRol } = useRol()
  const idUsuario = sesionActiva ? (empleado?.id ?? null) : null

  const [identidad, setIdentidad] = useState({ usuario: idUsuario, generacion: 0 })
  let generacion = identidad.generacion
  if (identidad.usuario !== idUsuario) {
    generacion += 1
    setIdentidad({ usuario: idUsuario, generacion })
  }

  const [estado, setEstado] = useState(() => estadoVacio(-1))
  const [enCurso, setEnCurso] = useState({ generacion, ids: SIN_IDS, creando: false })
  const [filtros, setFiltros] = useState({
    generacion,
    texto: '',
    categoriaId: FILTRO_CATEGORIA_TODAS,
    estado: FILTRO_ESTADO_TODOS,
  })

  // Sesión vigente y rol vigente, para las funciones asíncronas y los setters.
  const sesion = useRef(null)
  const esAdminRef = useRef(false)
  useEffect(() => {
    sesion.current = nuevaSesion(generacion, idUsuario)
  }, [generacion, idUsuario])
  useEffect(() => {
    esAdminRef.current = esAdministrador
  }, [esAdministrador])

  // Lanza una consulta del catálogo para la sesión `s`. Solo se aplica la respuesta
  // de la última consulta de la sesión vigente.
  const consultar = useCallback((s, marcarCargando) => {
    s.numero += 1
    const numero = s.numero
    s.enVuelo = true
    if (marcarCargando) {
      setEstado((previo) => ({ ...base(previo, s.generacion), cargando: true }))
    }
    const vigente = () => sesion.current === s && s.numero === numero

    // Si la consulta no responde a tiempo, se muestra el error conservando la lista
    // previa y se invalida la consulta: su respuesta tardía ya no aplica.
    const temporizador = setTimeout(() => {
      if (!vigente()) return
      s.numero += 1
      s.enVuelo = false
      setEstado((previo) => ({
        ...base(previo, s.generacion),
        cargando: false,
        errorCarga: MENSAJES_CATALOGO_HOOK.cargaLenta,
      }))
    }, TIEMPO_CARGA_MS)

    async function cargar() {
      let respuesta
      try {
        respuesta = await obtenerCatalogo()
      } catch {
        respuesta = { data: null, error: MENSAJES_CATALOGO_HOOK.carga }
      }
      clearTimeout(temporizador)
      if (!vigente()) return
      s.enVuelo = false
      const datos = respuesta?.data
      const correcta = !respuesta?.error && datos && Array.isArray(datos.productos)
      setEstado((previo) => {
        const actual = base(previo, s.generacion)
        // Con error se conserva la lista previa.
        if (!correcta) {
          return { ...actual, cargando: false, errorCarga: respuesta?.error || MENSAJES_CATALOGO_HOOK.carga }
        }
        return {
          generacion: s.generacion,
          productos: datos.productos,
          categorias: Array.isArray(datos.categorias) ? datos.categorias : SIN_ELEMENTOS,
          errorCarga: null,
          cargando: false,
          cargado: true,
        }
      })
    }
    cargar()
  }, [])

  // Carga al mostrarse el catálogo con sesión (el efecto de arriba ya creó su estado
  // interno) y recarga cada vez que `activo` vuelve a ser verdadero (Decisión S10: la
  // página permanece montada al cambiar de módulo). Con una consulta ya en vuelo no se
  // lanza otra. La primera consulta de la sesión no marca `cargando` (se deriva: aún no hay datos de
  // esta sesión); las recargas sí, y conservan la lista, los filtros y la búsqueda.
  useEffect(() => {
    const s = sesion.current
    if (!idUsuario || !activo || !s || s.enVuelo) return
    consultar(s, s.numero > 0)
  }, [idUsuario, generacion, activo, consultar])

  const actualizar = useCallback(() => {
    const s = sesion.current
    if (!s?.idUsuario || s.enVuelo) return
    consultar(s, true)
  }, [consultar])

  const publicar = useCallback((s) => {
    if (sesion.current !== s) return
    const ids = new Set()
    for (const [clave, tipo] of s.locks) if (TIPOS_PRODUCTO.has(tipo)) ids.add(clave)
    setEnCurso({ generacion: s.generacion, ids, creando: s.locks.has(CLAVE_CREAR_PRODUCTO) })
  }, [])

  // Ejecuta una escritura con su candado. `aplicar(estado, dato)` incorpora el
  // resultado correcto a la lista local antes de recargar.
  const ejecutar = useCallback(
    async (clave, tipo, llamada, campo, aplicar, limiteMs = null) => {
      const s = sesion.current
      if (!s?.idUsuario) return { ok: false, error: MENSAJES_CATALOGO_HOOK.sinSesion }
      if (s.locks.has(clave)) {
        const creacion = clave === CLAVE_CREAR_PRODUCTO || clave === CLAVE_CREAR_CATEGORIA
        return {
          ok: false,
          error: creacion ? MENSAJES_CATALOGO_HOOK.creacionEnCurso : MENSAJES_CATALOGO_HOOK.enCurso,
        }
      }
      s.locks.set(clave, tipo)
      publicar(s)

      let respuesta
      let temporizador = null
      let vencido = false
      try {
        const pendiente = Promise.resolve(llamada())
        respuesta =
          limiteMs === null
            ? await pendiente
            : await Promise.race([
                pendiente,
                new Promise((resolve) => {
                  temporizador = setTimeout(() => resolve(LIMITE_VENCIDO), limiteMs)
                }),
              ])
        if (respuesta === LIMITE_VENCIDO) {
          // El límite venció pero la llamada original puede seguir ejecutándose en el
          // servidor: el candado se mantiene hasta que esa promesa termine, para que
          // ninguna operación incompatible compita con ella. Al terminar (bien o mal)
          // se libera el candado y se recarga el catálogo. Si la sesión cambió, el
          // candado pertenece a la sesión anterior y no hay nada que liberar.
          vencido = true
          const liberar = () => {
            s.locks.delete(clave)
            if (sesion.current !== s) return
            publicar(s)
            consultar(s, true)
          }
          pendiente.then(liberar, liberar)
          respuesta = { data: null, error: MENSAJES_CATALOGO_HOOK.estadoNoConfirmado, incierto: true }
        }
      } catch {
        respuesta = { data: null, error: MENSAJES_CATALOGO_HOOK.incierto, incierto: true }
      } finally {
        clearTimeout(temporizador)
      }
      if (!vencido) s.locks.delete(clave)
      if (sesion.current !== s) return { ok: false, error: MENSAJES_CATALOGO_HOOK.sesionCambiada }
      publicar(s)

      if (respuesta?.error || !respuesta?.data) {
        const incierto = Boolean(respuesta?.incierto)
        // Incierto: la escritura pudo aplicarse; se recarga una vez y no se reintenta.
        if (incierto) consultar(s, true)
        return {
          ok: false,
          error: respuesta?.error || MENSAJES_CATALOGO_HOOK.generico,
          ...(incierto ? { incierto: true } : {}),
        }
      }

      const dato = respuesta.data
      setEstado((previo) => (previo.generacion === s.generacion ? aplicar(previo, dato) : previo))
      consultar(s, true)
      return { ok: true, [campo]: dato }
    },
    [consultar, publicar],
  )

  const crearProducto = useCallback(
    (datos) =>
      ejecutar(CLAVE_CREAR_PRODUCTO, 'crear', () => crearProductoServicio(datos), 'producto', conProducto),
    [ejecutar],
  )
  const editarProducto = useCallback(
    (id, datos) => ejecutar(id, 'editar', () => editarProductoServicio(id, datos), 'producto', conProducto),
    [ejecutar],
  )
  const cambiarPrecio = useCallback(
    (id, precio, motivo) =>
      ejecutar(id, 'precio', () => cambiarPrecioServicio(id, precio, motivo), 'producto', conProducto),
    [ejecutar],
  )
  const cambiarEstado = useCallback(
    (id, nuevoEstado) =>
      ejecutar(
        id,
        'estado',
        () => cambiarEstadoServicio(id, nuevoEstado),
        'producto',
        conProducto,
        TIEMPO_CAMBIO_ESTADO_MS,
      ),
    [ejecutar],
  )
  const crearCategoria = useCallback(
    (nombre) =>
      ejecutar(CLAVE_CREAR_CATEGORIA, 'crear', () => crearCategoriaServicio(nombre), 'categoria', conCategoria),
    [ejecutar],
  )
  const renombrarCategoria = useCallback(
    (id, nombre) =>
      ejecutar(
        claveCategoria(id),
        'categoria',
        () => renombrarCategoriaServicio(id, nombre),
        'categoria',
        conCategoria,
      ),
    [ejecutar],
  )

  // Lectura sin candado ni recarga.
  const cargarHistorial = useCallback(async (productoId) => {
    const s = sesion.current
    if (!s?.idUsuario) return { ok: false, error: MENSAJES_CATALOGO_HOOK.sinSesion }
    let respuesta
    try {
      respuesta = await obtenerHistorial(productoId)
    } catch {
      respuesta = { data: null, error: MENSAJES_CATALOGO_HOOK.generico }
    }
    if (sesion.current !== s) return { ok: false, error: MENSAJES_CATALOGO_HOOK.sesionCambiada }
    if (respuesta?.error || !Array.isArray(respuesta?.data)) {
      return { ok: false, error: respuesta?.error || MENSAJES_CATALOGO_HOOK.generico }
    }
    return { ok: true, historial: respuesta.data }
  }, [])

  // Filtros ligados a la generación: otra sesión ve los valores iniciales en ese
  // mismo render, sin efectos de limpieza. Setters estables; sin sesión no hacen nada.
  const filtrosActuales = filtros.generacion === generacion ? filtros : null
  const textoBusqueda = filtrosActuales?.texto ?? ''
  const categoriaGuardada = filtrosActuales?.categoriaId ?? FILTRO_CATEGORIA_TODAS
  const estadoGuardado = filtrosActuales?.estado ?? FILTRO_ESTADO_TODOS

  const cambiarFiltro = useCallback((parcial) => {
    const s = sesion.current
    if (!s?.idUsuario) return
    setFiltros((previo) => {
      const actual =
        previo.generacion === s.generacion
          ? previo
          : { generacion: s.generacion, texto: '', categoriaId: FILTRO_CATEGORIA_TODAS, estado: FILTRO_ESTADO_TODOS }
      const siguiente = { ...actual, ...parcial }
      const igual = Object.keys(parcial).every((k) => actual[k] === siguiente[k])
      return igual && actual === previo ? previo : siguiente
    })
  }, [])
  const setTextoBusqueda = useCallback((valor) => cambiarFiltro({ texto: limitarConsulta(valor) }), [cambiarFiltro])
  const setFiltroCategoria = useCallback(
    (valor) => {
      if (typeof valor === 'string') cambiarFiltro({ categoriaId: valor })
    },
    [cambiarFiltro],
  )
  // El filtro de estado es solo del Administrador: el Empleado lo ignora.
  const setFiltroEstado = useCallback(
    (valor) => {
      if (esAdminRef.current && FILTROS_ESTADO_PRODUCTO.includes(valor)) cambiarFiltro({ estado: valor })
    },
    [cambiarFiltro],
  )

  const actual = idUsuario && estado.generacion === generacion ? estado : null
  const productos = actual?.productos ?? SIN_ELEMENTOS
  const categorias = actual?.categorias ?? SIN_ELEMENTOS
  const cargando = Boolean(idUsuario) && (!actual || actual.cargando)

  // Si la categoría filtrada ya no existe tras una carga correcta, vale "Todas".
  const categoriaExiste =
    categoriaGuardada === FILTRO_CATEGORIA_TODAS ||
    categoriaGuardada === FILTRO_SIN_CATEGORIA ||
    !actual?.cargado ||
    categorias.some((c) => c.id === categoriaGuardada)
  const filtroCategoria = categoriaExiste ? categoriaGuardada : FILTRO_CATEGORIA_TODAS
  const filtroEstado = esAdministrador ? estadoGuardado : FILTRO_ESTADO_TODOS

  const productosFiltrados = useMemo(
    () =>
      ordenarProductos(
        filtrarCatalogo(productos, {
          busqueda: textoBusqueda,
          categoriaId: filtroCategoria,
          estado: filtroEstado,
          esAdministrador,
        }),
      ),
    [productos, textoBusqueda, filtroCategoria, filtroEstado, esAdministrador],
  )

  const enCursoActual = idUsuario && enCurso.generacion === generacion ? enCurso : null

  return {
    productos,
    productosFiltrados,
    categorias,
    textoBusqueda,
    setTextoBusqueda,
    filtroCategoria,
    setFiltroCategoria,
    filtroEstado,
    setFiltroEstado,
    cargando,
    errorCarga: actual?.errorCarga ?? null,
    puedeActualizar: Boolean(idUsuario) && !cargando,
    actualizar,
    rol,
    esAdministrador,
    cargandoRol,
    errorRol,
    reintentarRol,
    operacionesEnCurso: enCursoActual?.ids ?? SIN_IDS,
    creando: enCursoActual?.creando ?? false,
    crearProducto,
    editarProducto,
    cambiarPrecio,
    cambiarEstado,
    crearCategoria,
    renombrarCategoria,
    obtenerHistorial: cargarHistorial,
  }
}
