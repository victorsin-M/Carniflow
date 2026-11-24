import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Cliente de Supabase simulado: cada channel() crea un canal falso que guarda sus
// bindings y el callback de subscribe, para emitir eventos y estados a mano.
const simulado = vi.hoisted(() => {
  const canales = []
  const crearCanal = (nombre) => {
    const canal = {
      nombre,
      bindings: [],
      alEstado: null,
      on: vi.fn((tipo, opciones, callback) => {
        canal.bindings.push({ tipo, opciones, callback })
        return canal
      }),
      subscribe: vi.fn((callback) => {
        canal.alEstado = callback
        return canal
      }),
      emitir(evento, payload) {
        canal.bindings.filter((b) => b.opciones.event === evento).forEach((b) => b.callback(payload))
      },
      estado(valor, error) {
        canal.alEstado?.(valor, error)
      },
    }
    canales.push(canal)
    return canal
  }
  return {
    canales,
    supabase: {
      channel: vi.fn(crearCanal),
      removeChannel: vi.fn(async () => 'ok'),
      from: vi.fn(),
      rpc: vi.fn(),
    },
  }
})
vi.mock('./supabaseClient.js', () => ({ supabase: simulado.supabase }))

import {
  ESTADO_REALTIME,
  MOTIVO_DESCONEXION,
  mapearDesdeSQL,
  suscribirPedidos,
} from './pedidosService.js'

const NEGOCIO = '11111111-1111-4111-8111-111111111111'
const OTRO_NEGOCIO = '22222222-2222-4222-8222-222222222222'

const fila = (cambios = {}) => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  negocio_id: NEGOCIO,
  folio: 7,
  fecha_hora: '2026-11-13T16:00:00+00:00',
  cliente_nombre: 'Ana López',
  cliente_telefono: '',
  tipo_entrega: 'domicilio',
  entrega_direccion: 'Calle 1',
  entrega_zona: 'Centro',
  productos: '1 kg arrachera',
  importe: 250,
  forma_pago: 'Efectivo',
  observaciones: '',
  estado: 'pendiente',
  ...cambios,
})
const evento = (tipo, nueva) => ({ eventType: tipo, schema: 'public', table: 'pedidos', new: nueva, old: {} })

const ultimoCanal = () => simulado.canales[simulado.canales.length - 1]

function suscribir(negocioId = NEGOCIO) {
  const manejadores = { onInsert: vi.fn(), onUpdate: vi.fn(), onEstado: vi.fn() }
  const cancelar = suscribirPedidos(negocioId, manejadores)
  return { ...manejadores, cancelar, canal: ultimoCanal() }
}

beforeEach(() => {
  vi.clearAllMocks()
  simulado.canales.length = 0
  simulado.supabase.removeChannel.mockImplementation(async () => 'ok')
})

describe('negocioId inválido: no se suscribe', () => {
  it.each([undefined, null, '', 'negocio-1', 7, {}, `${NEGOCIO} `, `${NEGOCIO},estado=eq.x`, NEGOCIO.slice(1)])(
    '%j → no crea canal; cancelar no hace nada y no falla',
    async (negocioId) => {
      const onEstado = vi.fn()
      const cancelar = suscribirPedidos(negocioId, { onEstado })
      expect(typeof cancelar).toBe('function')
      expect(simulado.supabase.channel).not.toHaveBeenCalled()
      await expect(cancelar()).resolves.toBeUndefined()
      expect(simulado.supabase.removeChannel).not.toHaveBeenCalled()
      expect(onEstado).not.toHaveBeenCalled()
    },
  )
})

describe('Canal y filtros', () => {
  it('escucha INSERT y UPDATE de public.pedidos filtrados por negocio, y se suscribe una vez', () => {
    const { canal } = suscribir()
    expect(canal.bindings.map((b) => [b.tipo, b.opciones])).toEqual([
      ['postgres_changes', { event: 'INSERT', schema: 'public', table: 'pedidos', filter: `negocio_id=eq.${NEGOCIO}` }],
      ['postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pedidos', filter: `negocio_id=eq.${NEGOCIO}` }],
    ])
    expect(canal.subscribe).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.from).not.toHaveBeenCalled()
    expect(simulado.supabase.rpc).not.toHaveBeenCalled()
  })

  it('cada suscripción usa un nombre de canal distinto, sin el negocioId', () => {
    suscribir()
    suscribir()
    suscribir(OTRO_NEGOCIO)
    const nombres = simulado.supabase.channel.mock.calls.map(([nombre]) => nombre)
    expect(new Set(nombres).size).toBe(3)
    nombres.forEach((nombre) => {
      expect(nombre).toMatch(/^pedidos-\d+-/)
      expect(nombre).not.toContain(NEGOCIO)
      expect(nombre).not.toContain(OTRO_NEGOCIO)
    })
  })
})

describe('Eventos', () => {
  it('INSERT y UPDATE válidos llegan convertidos con mapearDesdeSQL a su callback', () => {
    const { canal, onInsert, onUpdate } = suscribir()
    canal.emitir('INSERT', evento('INSERT', fila()))
    canal.emitir('UPDATE', evento('UPDATE', fila({ estado: 'preparado' })))

    expect(onInsert.mock.calls).toEqual([[mapearDesdeSQL(fila())]])
    expect(onUpdate.mock.calls).toEqual([[mapearDesdeSQL(fila({ estado: 'preparado' }))]])
    expect(onInsert.mock.calls[0][0]).toMatchObject({ id: fila().id, negocioId: NEGOCIO, folio: 7, importe: 250 })
  })

  it('acepta importe nulo (Importe_Pendiente) y importe numérico en texto', () => {
    const { canal, onInsert } = suscribir()
    canal.emitir('INSERT', evento('INSERT', fila({ importe: null })))
    canal.emitir('INSERT', evento('INSERT', fila({ importe: '250.50' })))
    expect(onInsert.mock.calls.map(([p]) => p.importe)).toEqual([null, 250.5])
  })

  it.each([
    ['de otro negocio', fila({ negocio_id: OTRO_NEGOCIO })],
    ['sin negocio', fila({ negocio_id: undefined })],
    ['sin id', fila({ id: undefined })],
    ['con id que no es UUID', fila({ id: 'p1' })],
    ['con folio 0', fila({ folio: 0 })],
    ['con folio decimal', fila({ folio: 1.5 })],
    ['con folio no numérico', fila({ folio: 'x' })],
    ['con fecha inválida', fila({ fecha_hora: 'ayer' })],
    ['sin fecha', fila({ fecha_hora: null })],
    ['con estado desconocido', fila({ estado: 'cancelado' })],
    ['con tipo de entrega desconocido', fila({ tipo_entrega: 'envio' })],
    ['con importe no numérico', fila({ importe: 'mucho' })],
    ['nula', null],
    ['que no es objeto', 'fila'],
  ])('descarta una fila %s', (_caso, nueva) => {
    const { canal, onInsert, onUpdate } = suscribir()
    canal.emitir('INSERT', evento('INSERT', nueva))
    canal.emitir('UPDATE', evento('UPDATE', nueva))
    expect(onInsert).not.toHaveBeenCalled()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('descarta payloads sin new y eventos con un tipo distinto del esperado', () => {
    const { canal, onInsert, onUpdate } = suscribir()
    canal.emitir('INSERT', { eventType: 'INSERT' })
    canal.emitir('INSERT', null)
    canal.emitir('INSERT', evento('UPDATE', fila()))
    canal.emitir('UPDATE', evento('DELETE', fila()))
    expect(onInsert).not.toHaveBeenCalled()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('un error en un callback del consumidor no se propaga ni corta los siguientes eventos', () => {
    const onInsert = vi.fn(() => {
      throw new Error('fallo del consumidor')
    })
    suscribirPedidos(NEGOCIO, { onInsert })
    const canal = ultimoCanal()
    expect(() => canal.emitir('INSERT', evento('INSERT', fila()))).not.toThrow()
    expect(() => canal.emitir('INSERT', evento('INSERT', fila({ folio: 8 })))).not.toThrow()
    expect(onInsert).toHaveBeenCalledTimes(2)
  })

  it('funciona sin manejadores', () => {
    suscribirPedidos(NEGOCIO)
    const canal = ultimoCanal()
    expect(() => {
      canal.emitir('INSERT', evento('INSERT', fila()))
      canal.estado('SUBSCRIBED')
    }).not.toThrow()
  })
})

describe('Estados del canal', () => {
  it('SUBSCRIBED, CHANNEL_ERROR, TIMED_OUT y CLOSED inesperado; la reconexión se marca', () => {
    const { canal, onEstado } = suscribir()
    canal.estado('SUBSCRIBED')
    canal.estado('CHANNEL_ERROR', new Error('caída'))
    canal.estado('SUBSCRIBED')
    canal.estado('TIMED_OUT')
    canal.estado('CLOSED')
    canal.estado('DESCONOCIDO')

    expect(onEstado.mock.calls.map(([e]) => e)).toEqual([
      { estado: ESTADO_REALTIME.conectado, reconexion: false },
      { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.error },
      { estado: ESTADO_REALTIME.conectado, reconexion: true },
      { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.tiempoAgotado },
      { estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.cerrado },
    ])
  })

  it('no expone el error técnico del canal al consumidor', () => {
    const { canal, onEstado } = suscribir()
    canal.estado('CHANNEL_ERROR', new Error('detalle interno del servidor'))
    expect(JSON.stringify(onEstado.mock.calls)).not.toContain('detalle interno')
  })
})

describe('Cancelación', () => {
  it('libera el canal una sola vez y la promesa se resuelve; es idempotente', async () => {
    const { canal, cancelar } = suscribir()
    const primera = cancelar()
    const segunda = cancelar()
    expect(segunda).toBe(primera)
    await expect(primera).resolves.toBeUndefined()
    expect(simulado.supabase.removeChannel).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.removeChannel).toHaveBeenCalledWith(canal)
  })

  it('después de cancelar no se ejecuta ningún callback, tampoco el CLOSED del cierre voluntario', async () => {
    const { canal, cancelar, onInsert, onUpdate, onEstado } = suscribir()
    canal.estado('SUBSCRIBED')
    onEstado.mockClear()

    const limpieza = cancelar()
    canal.estado('CLOSED')
    canal.emitir('INSERT', evento('INSERT', fila()))
    canal.emitir('UPDATE', evento('UPDATE', fila()))
    canal.estado('SUBSCRIBED')
    await limpieza
    canal.emitir('INSERT', evento('INSERT', fila()))

    expect(onInsert).not.toHaveBeenCalled()
    expect(onUpdate).not.toHaveBeenCalled()
    expect(onEstado).not.toHaveBeenCalled()
  })

  it.each([
    ['devuelve "timed out"', () => Promise.resolve('timed out')],
    ['devuelve "error"', () => Promise.resolve('error')],
    ['rechaza la promesa', () => Promise.reject(new Error('fallo de red'))],
    ['lanza un error síncrono', () => {
      throw new Error('fallo síncrono')
    }],
    ['devuelve un valor no promesa', () => undefined],
  ])('si removeChannel %s, cancelar se resuelve sin error', async (_caso, implementacion) => {
    simulado.supabase.removeChannel.mockImplementation(implementacion)
    const { cancelar } = suscribir()
    await expect(cancelar()).resolves.toBeUndefined()
    await expect(cancelar()).resolves.toBeUndefined()
    expect(simulado.supabase.removeChannel).toHaveBeenCalledTimes(1)
  })

  it('cancelar una suscripción no afecta a otra', async () => {
    const a = suscribir()
    const b = suscribir()
    await a.cancelar()
    b.canal.emitir('INSERT', evento('INSERT', fila()))
    expect(b.onInsert).toHaveBeenCalledTimes(1)
    expect(simulado.supabase.removeChannel).toHaveBeenCalledWith(a.canal)
    expect(simulado.supabase.removeChannel).not.toHaveBeenCalledWith(b.canal)
  })
})

describe('Errores al crear el canal', () => {
  it('si channel() lanza: no se propaga, se notifica la desconexión y cancelar no falla', async () => {
    simulado.supabase.channel.mockImplementationOnce(() => {
      throw new Error('sin socket')
    })
    const onEstado = vi.fn()
    let cancelar
    expect(() => {
      cancelar = suscribirPedidos(NEGOCIO, { onEstado })
    }).not.toThrow()
    expect(onEstado.mock.calls).toEqual([[{ estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.error }]])
    await expect(cancelar()).resolves.toBeUndefined()
    expect(simulado.supabase.removeChannel).not.toHaveBeenCalled()
  })

  it('si subscribe() lanza: se libera el canal creado y se notifica una sola desconexión', async () => {
    simulado.supabase.channel.mockImplementationOnce((nombre) => {
      const canal = {
        nombre,
        on: vi.fn(() => canal),
        subscribe: vi.fn(() => {
          throw new Error('fallo al suscribir')
        }),
      }
      return canal
    })
    const onEstado = vi.fn()
    const cancelar = suscribirPedidos(NEGOCIO, { onEstado })
    expect(onEstado).toHaveBeenCalledTimes(1)
    expect(onEstado.mock.calls[0][0]).toEqual({ estado: ESTADO_REALTIME.desconectado, motivo: MOTIVO_DESCONEXION.error })
    expect(simulado.supabase.removeChannel).toHaveBeenCalledTimes(1)
    await expect(cancelar()).resolves.toBeUndefined()
    expect(simulado.supabase.removeChannel).toHaveBeenCalledTimes(1)
  })
})

describe('Propiedad: solo se entregan filas válidas del negocio, convertidas (100 casos)', () => {
  it('para filas arbitrarias, onInsert recibe exactamente las válidas y en orden', () => {
    const filaArbitraria = fc.record({
      id: fc.oneof(fc.uuid(), fc.constantFrom('p1', '', null)),
      negocio_id: fc.constantFrom(NEGOCIO, OTRO_NEGOCIO, null),
      folio: fc.oneof(fc.integer({ min: -2, max: 9999 }), fc.constantFrom(1.5, 'x', null)),
      fecha_hora: fc.constantFrom('2026-11-13T16:00:00+00:00', 'ayer', null),
      estado: fc.constantFrom('pendiente', 'preparado', 'otro'),
      tipo_entrega: fc.constantFrom('domicilio', 'tienda', 'envio'),
      importe: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 9999 }), fc.constant('mucho')),
    })
    const esperadaValida = (f) =>
      typeof f.id === 'string' && /^[0-9a-f-]{36}$/i.test(f.id) &&
      f.negocio_id === NEGOCIO &&
      Number.isSafeInteger(Number(f.folio)) && Number(f.folio) >= 1 &&
      f.fecha_hora === '2026-11-13T16:00:00+00:00' &&
      ['pendiente', 'preparado'].includes(f.estado) &&
      ['domicilio', 'tienda'].includes(f.tipo_entrega) &&
      f.importe !== 'mucho'

    fc.assert(
      fc.property(fc.array(filaArbitraria, { maxLength: 12 }), (parciales) => {
        simulado.canales.length = 0
        const onInsert = vi.fn()
        suscribirPedidos(NEGOCIO, { onInsert })
        const canal = ultimoCanal()
        const filas = parciales.map((p) => fila(p))
        filas.forEach((f) => canal.emitir('INSERT', evento('INSERT', f)))
        expect(onInsert.mock.calls.map(([p]) => p)).toEqual(filas.filter(esperadaValida).map(mapearDesdeSQL))
      }),
      { numRuns: 100 },
    )
  })
})