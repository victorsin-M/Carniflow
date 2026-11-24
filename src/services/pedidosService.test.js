import { beforeEach, describe, expect, it, vi } from 'vitest'

// Supabase simulado: registra la cadena de llamadas y devuelve respuestas
// configurables. Ninguna prueba hace conexiones reales.
const simulado = vi.hoisted(() => {
  const llamadas = []
  const respuestas = {}

  const terminal = (tabla) => {
    const r = respuestas[tabla]
    if (r instanceof Error) return Promise.reject(r)
    return Promise.resolve(r ?? { data: null, error: null })
  }

  const constructor = (tabla) => {
    const b = {}
    for (const metodo of ['select', 'eq', 'neq', 'in', 'filter', 'match']) {
      b[metodo] = vi.fn((...args) => {
        llamadas.push([tabla, metodo, ...args])
        return b
      })
    }
    b.order = vi.fn((...args) => {
      llamadas.push([tabla, 'order', ...args])
      return terminal(tabla)
    })
    b.maybeSingle = vi.fn(() => {
      llamadas.push([tabla, 'maybeSingle'])
      return terminal(tabla)
    })
    b.single = vi.fn(() => {
      llamadas.push([tabla, 'single'])
      return terminal(tabla)
    })
    for (const escritura of ['insert', 'update', 'upsert', 'delete']) {
      b[escritura] = vi.fn(() => {
        llamadas.push([tabla, escritura])
        return b
      })
    }
    return b
  }

  const supabase = {
    from: vi.fn((tabla) => {
      llamadas.push([tabla, 'from'])
      return constructor(tabla)
    }),
    rpc: vi.fn(),
  }
  return { supabase, llamadas, respuestas }
})

vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  MENSAJES_CONSULTA,
  getPedidos,
  mapearDesdeSQL,
  mensajeErrorConsulta,
  obtenerNegocioDelEmpleado,
} from './pedidosService.js'

const NEGOCIO = '11111111-1111-4111-8111-111111111111'
const OTRO_NEGOCIO = '22222222-2222-4222-8222-222222222222'

const fila = (extra = {}) => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  negocio_id: NEGOCIO,
  folio: 7,
  fecha_hora: '2026-11-11T15:30:00+00:00',
  cliente_nombre: 'Ana López',
  cliente_telefono: '',
  tipo_entrega: 'domicilio',
  entrega_direccion: 'Calle 1 #23',
  entrega_zona: 'Centro',
  productos: '2 kg arrachera',
  importe: 350.5,
  forma_pago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...extra,
})

const llamadasDe = (metodo) => simulado.llamadas.filter(([, m]) => m === metodo)
const ESCRITURAS = ['insert', 'update', 'upsert', 'delete']

beforeEach(() => {
  vi.clearAllMocks()
  simulado.llamadas.length = 0
  for (const k of Object.keys(simulado.respuestas)) delete simulado.respuestas[k]
})

describe('obtenerNegocioDelEmpleado', () => {
  it('consulta empleados_negocios con maybeSingle, sin filtrar por usuario ni usar ids fijos', async () => {
    simulado.respuestas.empleados_negocios = { data: { negocio_id: NEGOCIO }, error: null }

    const r = await obtenerNegocioDelEmpleado()

    expect(r).toEqual({ data: NEGOCIO, error: null })
    expect(simulado.supabase.from).toHaveBeenCalledWith('empleados_negocios')
    expect(llamadasDe('select')).toEqual([['empleados_negocios', 'select', 'negocio_id']])
    expect(llamadasDe('maybeSingle')).toHaveLength(1)
    // RLS limita la consulta a auth.uid(): no hay filtros manuales por user_id.
    expect(llamadasDe('eq')).toHaveLength(0)
  })

  it('usuario sin carnicería: devuelve null sin error', async () => {
    simulado.respuestas.empleados_negocios = { data: null, error: null }
    expect(await obtenerNegocioDelEmpleado()).toEqual({ data: null, error: null })
  })

  it('más de una membresía (PGRST116): error, nunca elige una', async () => {
    simulado.respuestas.empleados_negocios = {
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    }
    expect(await obtenerNegocioDelEmpleado()).toEqual({
      data: null,
      error: MENSAJES_CONSULTA.membresiaInvalida,
    })
  })

  it('tabla no expuesta en la Data API (PGRST205): mensaje de configuración', async () => {
    simulado.respuestas.empleados_negocios = {
      data: null,
      error: { code: 'PGRST205', message: "Could not find the table 'public.empleados_negocios'" },
    }
    const r = await obtenerNegocioDelEmpleado()
    expect(r.error).toBe(MENSAJES_CONSULTA.configuracion)
    expect(r.error).not.toContain('public.empleados_negocios')
  })

  it('excepción de red: no lanza y devuelve mensaje de conexión', async () => {
    simulado.respuestas.empleados_negocios = new TypeError('Failed to fetch')
    await expect(obtenerNegocioDelEmpleado()).resolves.toEqual({
      data: null,
      error: MENSAJES_CONSULTA.conexion,
    })
  })
})

describe('getPedidos', () => {
  it('pide columnas explícitas del negocio, ordenadas por fecha descendente, y las mapea', async () => {
    simulado.respuestas.pedidos = { data: [fila()], error: null }

    const r = await getPedidos(NEGOCIO)

    expect(r.error).toBeNull()
    expect(r.data).toEqual([mapearDesdeSQL(fila())])
    const [[, , columnas]] = llamadasDe('select')
    expect(columnas).not.toContain('*')
    expect(columnas).toContain('negocio_id')
    expect(llamadasDe('eq')).toEqual([['pedidos', 'eq', 'negocio_id', NEGOCIO]])
    expect(llamadasDe('order')).toEqual([['pedidos', 'order', 'fecha_hora', { ascending: false }]])
  })

  it('lista vacía: devuelve [] sin error', async () => {
    simulado.respuestas.pedidos = { data: [], error: null }
    expect(await getPedidos(NEGOCIO)).toEqual({ data: [], error: null })
  })

  it('sin negocioId no consulta Supabase', async () => {
    expect(await getPedidos(null)).toEqual({ data: [], error: MENSAJES_CONSULTA.sinNegocio })
    expect(simulado.supabase.from).not.toHaveBeenCalled()
  })

  it('descarta filas de otra carnicería (defensa adicional a RLS)', async () => {
    simulado.respuestas.pedidos = {
      data: [fila(), fila({ id: 'otro', negocio_id: OTRO_NEGOCIO })],
      error: null,
    }
    const r = await getPedidos(NEGOCIO)
    expect(r.data).toHaveLength(1)
    expect(r.data.every((p) => p.negocioId === NEGOCIO)).toBe(true)
  })

  it('permiso denegado (42501): data vacía y mensaje de permiso', async () => {
    simulado.respuestas.pedidos = {
      data: null,
      error: { code: '42501', message: 'permission denied for table pedidos' },
    }
    expect(await getPedidos(NEGOCIO)).toEqual({ data: [], error: MENSAJES_CONSULTA.permiso })
  })

  it('token expirado (PGRST303): mensaje de sesión', async () => {
    simulado.respuestas.pedidos = { data: null, error: { code: 'PGRST303', message: 'JWT expired' } }
    expect((await getPedidos(NEGOCIO)).error).toBe(MENSAJES_CONSULTA.sesion)
  })

  it('excepción de red: no lanza', async () => {
    simulado.respuestas.pedidos = new TypeError('Failed to fetch')
    await expect(getPedidos(NEGOCIO)).resolves.toEqual({
      data: [],
      error: MENSAJES_CONSULTA.conexion,
    })
  })
})

describe('solo lectura', () => {
  it('ninguna función escribe ni llama RPC', async () => {
    simulado.respuestas.empleados_negocios = { data: { negocio_id: NEGOCIO }, error: null }
    simulado.respuestas.pedidos = { data: [fila()], error: null }

    await obtenerNegocioDelEmpleado()
    await getPedidos(NEGOCIO)

    expect(simulado.llamadas.filter(([, m]) => ESCRITURAS.includes(m))).toEqual([])
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('mapearDesdeSQL', () => {
  it('convierte snake_case al modelo Pedido', () => {
    expect(mapearDesdeSQL(fila())).toEqual({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      negocioId: NEGOCIO,
      folio: 7,
      fechaHora: '2026-11-11T15:30:00+00:00',
      cliente: { nombre: 'Ana López', telefono: '' },
      tipoEntrega: 'domicilio',
      entrega: { direccion: 'Calle 1 #23', zona: 'Centro' },
      productos: '2 kg arrachera',
      importe: 350.5,
      formaPago: 'Efectivo',
      observaciones: '',
      estado: 'pendiente',
    })
  })

  it('importe NULL se conserva como null (Importe_Pendiente)', () => {
    expect(mapearDesdeSQL(fila({ importe: null })).importe).toBeNull()
  })

  it('importe NUMERIC recibido como texto pasa a number', () => {
    expect(mapearDesdeSQL(fila({ importe: '150.50' })).importe).toBe(150.5)
  })
})

describe('mensajeErrorConsulta', () => {
  it('nunca devuelve el texto crudo del servidor', () => {
    const crudo = 'relation "public.pedidos" does not exist'
    expect(mensajeErrorConsulta({ code: 'XX000', message: crudo })).toBe(MENSAJES_CONSULTA.generico)
  })
})