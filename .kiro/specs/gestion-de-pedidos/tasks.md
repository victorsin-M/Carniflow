# Implementation Plan: Gestión de Pedidos

## Overview

Implementación del módulo **Gestión de Pedidos** de CarniFlow siguiendo una arquitectura de cuatro capas con flujo de datos unidireccional: base de datos PostgreSQL (Supabase) → servicios (`supabaseClient.js`, `pedidosService.js`) → lógica de negocio (`AuthContext`, `usePedidos.js`) → presentación (componentes React). La autenticación se gestiona mediante Supabase Auth; la persistencia y el aislamiento entre negocios se garantizan con RLS en PostgreSQL; la sincronización en tiempo real entre empleados se implementa con Supabase Realtime.

## Tasks

- [x] 1. Configurar el entorno de pruebas
  - Instalar `vitest`, `@vitest/coverage-v8`, `fast-check`, `@testing-library/react` y `jsdom` como `devDependencies`
  - Crear `vitest.config.js` en la raíz con entorno `jsdom`, `globals: true` y el plugin de React
  - Agregar los scripts `"test": "vitest --run"` y `"test:coverage": "vitest run --coverage"` en `package.json`
  - _Requisitos: 8.1, 8.2, 8.3, 8.4_

- [x] 2. Escribir migraciones SQL
  - [x] 2.1 Crear `supabase/migrations/001_initial_schema.sql`
    - Definir tabla `negocios` con columnas `id` (UUID PK), `nombre` (TEXT), `ultimo_folio` (INTEGER DEFAULT 0), `creado_en` (TIMESTAMPTZ DEFAULT now())
    - Definir tabla `empleados_negocios` con columnas `id` (UUID PK), `user_id` (UUID FK → auth.users), `negocio_id` (UUID FK → negocios), `creado_en` (TIMESTAMPTZ DEFAULT now()), restricción `UNIQUE (user_id)` (MVP: un empleado, una carnicería). Esta tabla no tiene políticas de escritura (INSERT/UPDATE/DELETE) para el rol `anon`/`authenticated`; solo puede ser modificada por administradores
    - Definir tabla `pedidos` con todas las columnas del modelo: `id`, `negocio_id` (FK → negocios), `folio` (INTEGER), `fecha_hora` (TIMESTAMPTZ DEFAULT now()), `cliente_nombre`, `cliente_telefono`, `tipo_entrega` CHECK (`'domicilio'`|`'tienda'`), `entrega_direccion`, `entrega_zona`, `productos`, `importe` (NUMERIC nullable con CHECK (importe > 0)), `forma_pago`, `observaciones`, `estado` CHECK (`'pendiente'`|`'preparado'`) DEFAULT `'pendiente'`
    - Agregar restricción `UNIQUE (negocio_id, folio)`
    - Crear índices: `idx_pedidos_negocio_fecha ON pedidos (negocio_id, fecha_hora DESC)`, `idx_pedidos_negocio_estado ON pedidos (negocio_id, estado)`, `idx_pedidos_negocio_zona ON pedidos (negocio_id, entrega_zona)`
    - Habilitar RLS en `negocios`, `empleados_negocios` y `pedidos`
    - Crear función auxiliar `negocio_del_empleado()` con `SECURITY DEFINER SET search_path = public, pg_temp` que devuelve el `negocio_id` del usuario autenticado leyendo `empleados_negocios WHERE user_id = auth.uid()`; no usa `LIMIT 1` porque `UNIQUE (user_id)` garantiza una sola fila
    - Definir políticas RLS usando `negocio_del_empleado()`:
      - `empleados_negocios`: solo SELECT con `user_id = auth.uid()` (sin políticas de escritura)
      - `negocios`: SELECT con `id = negocio_del_empleado()`
      - `pedidos` SELECT: `negocio_id = negocio_del_empleado()`
      - `pedidos` INSERT WITH CHECK: `negocio_id = negocio_del_empleado()` (defensa en profundidad; la inserción real la hace `crear_pedido`)
      - `pedidos` UPDATE, `TO authenticated`: `USING: negocio_id = negocio_del_empleado() AND estado = 'pendiente'; WITH CHECK: negocio_id = negocio_del_empleado() AND estado IN ('pendiente','preparado')`
    - Revocar `EXECUTE` de `negocio_del_empleado` de `PUBLIC`; conceder solo a `authenticated`
    - Privilegios SQL: REVOCAR INSERT sobre pedidos a PUBLIC, anon y authenticated; conceder SELECT a authenticated sobre las tres tablas; conceder UPDATE por columnas (cliente_nombre, cliente_telefono, tipo_entrega, entrega_direccion, entrega_zona, productos, importe, forma_pago, observaciones, estado) sobre pedidos
    - _Requisitos: 9.1, 9.3, 9.4, 9.6_
    - Estado: migración ya ejecutada manualmente en Supabase; no se vuelve a ejecutar. Los ajustes posteriores van en migraciones nuevas.
    - Nota: los privilegios de escritura sobre `pedidos` definidos aquí fueron retirados después por `003_editar_pedido.sql` (tarea 2.4).

  - [x] 2.2 Crear `supabase/migrations/002_crear_pedido.sql`
    - Implementar función `crear_pedido(p_negocio_id UUID, p_cliente_nombre TEXT, p_cliente_telefono TEXT, p_tipo_entrega TEXT, p_entrega_dir TEXT, p_entrega_zona TEXT, p_productos TEXT, p_importe NUMERIC, p_forma_pago TEXT, p_observaciones TEXT) RETURNS pedidos LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''` (todas las referencias calificadas: `public.*`, `auth.uid()`)
    - La migración está envuelta en `BEGIN; ... COMMIT;`
    - Paso 1 dentro de la función: verificar que `auth.uid()` tiene una fila en `empleados_negocios` con `negocio_id = p_negocio_id`; si no existe, `RAISE EXCEPTION 'ACCESO_DENEGADO: el empleado no pertenece al negocio indicado'`
    - Paso 2: `SELECT ultimo_folio + 1 INTO v_folio FROM negocios WHERE id = p_negocio_id FOR UPDATE` para bloquear la fila y obtener el folio atómicamente
    - Paso 3: `UPDATE negocios SET ultimo_folio = v_folio WHERE id = p_negocio_id`
    - Paso 4: `INSERT INTO pedidos (...) VALUES (...) RETURNING * INTO v_pedido` y retornar `v_pedido`
    - Si cualquier paso falla, la transacción entera hace rollback (contador no se adelanta)
    - La función se ejecuta con los privilegios de su propietario (SECURITY DEFINER); como INSERT directo está revocado a los roles de cliente, esta es la única vía de creación de pedidos. Verificar que el propietario tenga INSERT en pedidos y UPDATE en negocios
    - `REVOKE ALL ... FROM PUBLIC, anon, service_role; GRANT EXECUTE ... TO authenticated`
    - Validación en servidor: nombre obligatorio; tipo de entrega `domicilio` o `tienda`; dirección y zona obligatorias si es domicilio y almacenadas vacías si es tienda; productos y forma de pago obligatorios; importe NULL o mayor que 0, con rechazo explícito de NaN
    - Códigos de error: `NO_AUTENTICADO` y `ACCESO_DENEGADO` (42501), `DATOS_INVALIDOS` (22023), `NEGOCIO_NO_ENCONTRADO` (P0002)
    - Bloque de verificación final: el propietario no es un rol de cliente, tiene los permisos necesarios (INSERT en pedidos, SELECT/UPDATE de `ultimo_folio` en negocios, SELECT en empleados_negocios) y el EXECUTE efectivo es solo para `authenticated`
    - Estado: ejecutada en Supabase; la función pertenece a postgres; prueba real 22023 sin crear pedido; pedido #0001 registrado correctamente.
    - _Requisitos: 1.6, 9.3, 9.5_

  - [x] 2.3 Crear `supabase/migrations/004_realtime.sql`
    - Publicar la tabla `pedidos` en la publicación de Supabase Realtime para habilitar `postgres_changes`
    - El número 003 lo usa `003_editar_pedido.sql`; 004 queda reservado para Realtime.
    - Implementada en `supabase/migrations/004_realtime.sql`: transacción `BEGIN`/`COMMIT`, idempotente. Comprueba que existe `supabase_realtime`, que publica INSERT y UPDATE (si no, se detiene sin cambiar la configuración global) y que la identidad de réplica permite publicar UPDATE (predeterminada con clave primaria). Si la publicación no es `FOR ALL TABLES` y la tabla falta, añade solo `public.pedidos`. Verificación final: tabla publicada, RLS activo, política `empleado_lee_sus_pedidos` presente y SELECT de `authenticated`. No modifica datos, políticas RLS ni privilegios; mantiene la identidad de réplica predeterminada.
    - Diagnósticos previos de solo lectura en Supabase (D1–D9 y P1–P3), correctos: PostgreSQL 17.11; `supabase_realtime` con insert y update activos y sin tablas publicadas; RLS activo, identidad `d` y clave `pedidos_pkey`; solo tres políticas (INSERT y SELECT por negocio para `public`, UPDATE para `authenticated`); `anon` sin ningún privilegio de tabla ni SELECT por columna; `authenticated` solo con SELECT; `negocio_del_empleado()` con propietario `postgres`, SECURITY DEFINER, EXECUTE solo para `authenticated` y definición igual al repositorio; CREATE en `public` desactivado para `anon`, `authenticated` y PUBLIC.
    - Estado: ejecutada manualmente en Supabase con autorización y sin errores. Verificaciones posteriores V1–V5 correctas: `public.pedidos` es la única tabla publicada, con sus 14 columnas y sin filtro de filas; la configuración de la publicación, RLS, identidad de réplica, las tres políticas y los privilegios no cambiaron. La llegada de eventos se comprobará con la suscripción (tareas 4.1 y 6.5).
    - _Requisitos: 10.1, 10.2_

  - [x] 2.4 Crear `supabase/migrations/003_editar_pedido.sql`
    - Función `editar_pedido(p_pedido_id UUID, p_cliente_nombre TEXT, p_cliente_telefono TEXT, p_tipo_entrega TEXT, p_entrega_dir TEXT, p_entrega_zona TEXT, p_productos TEXT, p_importe NUMERIC, p_forma_pago TEXT, p_observaciones TEXT) RETURNS public.pedidos`, `SECURITY DEFINER`, `SET search_path = ''`; no recibe `negocio_id` (lo obtiene de `empleados_negocios` con `auth.uid()`)
    - Valida sesión (`NO_AUTENTICADO`, 42501), membresía (`ACCESO_DENEGADO`, 42501) y datos (`DATOS_INVALIDOS`, 22023): forma de pago entre Efectivo/Tarjeta/Transferencia; importe NULL o en (0, 9 999 999,99] con máximo 2 decimales
    - Bloquea el pedido con `FOR UPDATE` dentro del negocio del empleado: inexistente u otra carnicería → `PEDIDO_NO_ENCONTRADO` (CF001, mismo error para no revelar pedidos ajenos); no pendiente → `PEDIDO_NO_EDITABLE` (CF002)
    - Actualiza solo los 9 campos editables; `id`, `negocio_id`, `folio`, `fecha_hora` y `estado` no cambian
    - Retira a `PUBLIC`, `anon` y `authenticated` toda escritura directa sobre `pedidos` (tabla y columnas, incluido `estado`); `authenticated` conserva SELECT; EXECUTE solo para `authenticated`
    - Migración en `BEGIN; ... COMMIT;` con bloque de verificación de propietario, privilegios efectivos y RLS, y `NOTIFY pgrst, 'reload schema'`; no modifica datos, 001, 002 ni políticas RLS
    - Estado: ejecutada en Supabase ("Success. No rows returned"); edición real del pedido #0001 confirmada
    - _Requisitos: 7.3, 7.4, 7.5, 7.6, 7.7, 9.3, 9.7_

  - [x] 2.5 Crear `supabase/migrations/005_marcar_preparado.sql`
    - Necesaria porque 003 revocó todo UPDATE directo, incluido `estado`: "Marcar preparado" no puede usar `.update()` desde el navegador
    - Función `marcar_pedido_preparado(p_pedido_id UUID) RETURNS public.pedidos` con el mismo patrón que `editar_pedido`: `SECURITY DEFINER`, `search_path = ''`, sin recibir `negocio_id`, `FOR UPDATE` dentro del negocio del empleado, CF001/CF002, único cambio `estado = 'preparado'` (el cliente no elige el estado)
    - EXECUTE solo para `authenticated`; transacción con bloque de verificación
    - Numeración confirmada: 005 (004 reservado para Realtime)
    - Estado: ejecutada en Supabase. Comprobaciones de solo lectura A–F correctas (firma `(uuid)`, propietario `postgres`, SECURITY DEFINER, `search_path` vacío, EXECUTE solo `authenticated`, sin escritura directa sobre `pedidos`, RLS activo, membresía); el cuerpo instalado coincide con el archivo (solo difieren los saltos de línea CRLF).
    - Prueba real con el pedido de prueba #0002: Cancelar lo mantuvo pendiente; Confirmar lo cambió a preparado; siguió preparado tras F5; una segunda llamada RPC devolvió CF002 sin devolver pedido; #0001 siguió pendiente e intacto.
    - _Requisitos: 6.1, 6.2, 6.6, 6.7_

- [x] 3. Crear el cliente Supabase y variables de entorno
  - [x] 3.1 Crear `.env.example` en la raíz del proyecto
    - Incluir las variables `VITE_SUPABASE_URL=` y `VITE_SUPABASE_ANON_KEY=` como plantilla documentada
    - Verificar que `.env.local` está en `.gitignore` para no exponer credenciales
    - _Requisitos: 9.4_

  - [x] 3.2 Crear `src/services/supabaseClient.js`
    - Importar `createClient` de `@supabase/supabase-js`
    - Leer `import.meta.env.VITE_SUPABASE_URL` e `import.meta.env.VITE_SUPABASE_ANON_KEY`
    - Exportar la instancia única como `export const supabase = createClient(url, key)`
    - Esta instancia es la única que usarán `pedidosService.js` y `AuthContext.jsx`
    - _Requisitos: 9.4_

- [x] 4. Implementar `pedidosService.js`
  - [x] 4.1 Crear `src/services/pedidosService.js` — funciones de acceso a datos
    - Estado: implementado. Incluye obtenerNegocioDelEmpleado, getPedidos, mapearDesdeSQL, createPedido, updatePedido, mensajeErrorConsulta, clasificarErrorGuardado, clasificarErrorEdicion, marcarPedidoPreparado, clasificarErrorPreparado y suscribirPedidos (pedidosService.realtime.test.js, 43 pruebas, con una propiedad de 100 casos). Pendiente de cerrar con la autorización de la usuaria.
    - `obtenerNegocioDelEmpleado()`: `supabase.from('empleados_negocios').select('negocio_id').maybeSingle()` sin filtrar por user_id (RLS limita a auth.uid(); UNIQUE (user_id)); PGRST116 se trata como error.
    - Los errores se traducen a mensajes definidos por la aplicación; el texto del servidor nunca se muestra.
    - Implementar función auxiliar `mapearDesdeSQL(row)` que convierte columnas snake_case de PostgreSQL al objeto JavaScript `Pedido` camelCase (incluir todos los campos del modelo: `id`, `negocioId`, `folio`, `fechaHora`, `cliente.nombre`, `cliente.telefono`, `tipoEntrega`, `entrega.direccion`, `entrega.zona`, `productos`, `importe`, `formaPago`, `observaciones`, `estado`)
    - Implementar `getPedidos(negocioId)` → `{ data: Pedido[], error: string | null }`: llamar `supabase.from('pedidos').select(<columnas explícitas>).eq('negocio_id', negocioId).order('fecha_hora', { ascending: false })`; descartar filas de otro negocio como defensa adicional; mapear cada fila con `mapearDesdeSQL`; ante error de Supabase devolver `{ data: [], error: mensaje }`
    - Implementar `createPedido(negocioId, datos)` → `{ data: Pedido | null, error: string | null, incierto: boolean }`: usa únicamente `rpc('crear_pedido')` (nunca `.insert()`), acepta la fila directa o en arreglo, y marca `incierto: true` ante fallo de red, 5xx sin código, respuesta vacía o fila de otro negocio; llamar `supabase.rpc('crear_pedido', { p_negocio_id: negocioId, p_cliente_nombre: datos.clienteNombre, ... })` con todos los parámetros requeridos por la función SQL; la función verifica membresía, genera el folio e inserta el pedido en una sola transacción; ante error (incluyendo `ACCESO_DENEGADO`) devolver `{ data: null, error: mensaje }`; mapear el resultado con `mapearDesdeSQL`
    - Implementar `updatePedido(id, datos)` → `{ data, error, incierto, desactualizado }`: usa únicamente `supabase.rpc('editar_pedido', { p_pedido_id: id, ...9 parámetros de datos })`, nunca `.update()`; no envía `negocio_id`, folio, fecha ni estado; acepta la fila directa o en arreglo y solo una fila con el mismo id (si no, `incierto: true`); CF001/CF002 → `desactualizado: true`; mensajes en `MENSAJES_EDICION`.
    - Implementar `marcarPedidoPreparado(id)` mediante `supabase.rpc('marcar_pedido_preparado', { p_pedido_id: id })` (tarea 2.5); no puede usar `.update()` porque 003 revocó todo UPDATE directo. Implementado: solo envía `{ p_pedido_id: id }`; acepta la fila solo si `id` coincide y `estado === 'preparado'` (si no, `incierto: true`); CF001/22P02/CF002/40001/40P01 → `desactualizado: true`.
    - Implementado `suscribirPedidos(negocioId, { onInsert, onUpdate, onEstado })` → `cancelar(): Promise<void>`:
      - Escucha INSERT y UPDATE de `public.pedidos` con filtro `negocio_id=eq.<negocioId>` (optimización; RLS es la barrera).
      - Valida cada fila (id UUID, mismo negocio, folio entero ≥ 1, fecha válida, estado y tipo de entrega conocidos, importe null o finito) y la mapea con `mapearDesdeSQL`; descarta las inválidas o de otro negocio.
      - Nombre de canal único por suscripción, sin `negocioId` (realtime-js 2.119 reutiliza el canal si el topic se repite).
      - `onEstado` informa con `ESTADO_REALTIME`/`MOTIVO_DESCONEXION`: conectado (con `reconexion`) o desconectado por error, tiempo agotado o cierre inesperado; nunca el error técnico.
      - Un `negocioId` inválido no crea canal.
      - `cancelar()` es idempotente, nunca rechaza y no deja callbacks después de cancelar.
      - Los errores de los callbacks y de `channel()`/`subscribe()` se capturan.
    - Ninguna función debe lanzar excepciones; todos los errores se capturan y se devuelven como `{ error: string }` (suscribirPedidos tampoco lanza)
    - _Requisitos: 1.6, 6.2, 7.4, 9.1, 9.2, 9.5, 9.6, 10.1_

  - [x]* 4.2 Escribir pruebas de ejemplo para `pedidosService`
    - Estado: Cubierto en pedidosService.test.js, pedidosService.crear.test.js y pedidosService.editar.test.js (32 pruebas de updatePedido: parámetros exactos de la RPC, que no se envían negocio_id/folio/fecha/estado, que nunca se usa `.from()`, respuestas válidas e inválidas, CF001, CF002 y validaciones; propiedad de 200 casos sobre los mensajes). marcarPedidoPreparado cubierto en pedidosService.preparado.test.js (37 pruebas: parámetros exactos, nunca `.from()`/`.update()`, respuestas válidas e inválidas, CF001, CF002, concurrencia, sesión, red).
    - Usar `vi.mock('@supabase/supabase-js')` con un mock de Supabase en memoria
    - Verificar que `getPedidos` llama a `.from('pedidos').select(columnas explícitas).eq('negocio_id', ...)` y devuelve lista mapeada correctamente
    - Verificar que `getPedidos` devuelve `{ data: [], error: "..." }` ante error de Supabase
    - Verificar que `createPedido` llama a `rpc('crear_pedido', { p_negocio_id: negocioId, ...parámetros })` con todos los campos requeridos
    - Verificar que `createPedido` devuelve el pedido mapeado (camelCase) cuando el RPC tiene éxito
    - Verificar que `createPedido` devuelve `{ data: null, error: "..." }` cuando el RPC devuelve error (incluyendo el caso `ACCESO_DENEGADO`)
    - Verificar que `createPedido` NO realiza ninguna llamada adicional a `.insert()` (la inserción la hace la función SQL internamente)
    - Verificar que `updatePedido` llama únicamente a `rpc('editar_pedido', ...)` con los parámetros exactos y devuelve el pedido actualizado mapeado
    - Verificar que `marcarPedidoPreparado` llama únicamente a `rpc('marcar_pedido_preparado', ...)` y devuelve el pedido actualizado mapeado
    - Verificar que `mapearDesdeSQL` convierte correctamente todas las columnas snake_case a camelCase (incluyendo `importe: null` y numérico)
    - _Requisitos: 9.2, 9.3, 9.5, 9.6_

  - [x]* 4.3 Escribir prueba de propiedad: round-trip de serialización desde PostgreSQL
    - **Property 14: Round-trip de serialización desde PostgreSQL**
    - **Valida: Requisito 9.6**
    - Generar objetos `row` arbitrarios que representen filas SQL (snake_case, incluyendo `importe: null` y numérico, campos opcionales vacíos y no vacíos)
    - Verificar que `mapearDesdeSQL(row)` produce un objeto con exactamente los campos camelCase esperados sin pérdida de datos: `NULL` SQL → `null` JS, `NUMERIC` → `number`, `TIMESTAMPTZ` → string ISO 8601 preservado
    - Ejecutar con mínimo 100 iteraciones
    - _Requisitos: 9.6_

  - [ ]* 4.4 Escribir prueba de propiedad: aislamiento de datos entre negocios (mock RLS)
    - **Property 16: Aislamiento de datos entre Negocios**
    - **Valida: Requisitos 9.1, 9.3**
    - Generar pares arbitrarios de `negocioIdA` y `negocioIdB` distintos
    - Configurar el mock de Supabase para que `.eq('negocio_id', id)` filtre correctamente y solo devuelva filas del negocio solicitado
    - Verificar que `getPedidos(negocioIdA)` nunca incluye pedidos cuyo `negocio_id` sea `negocioIdB`
    - Ejecutar con mínimo 100 iteraciones

- [x] 5. Implementar autenticación: `AuthContext`, `useAuth` y `LoginPage`
  - [x] 5.1 Crear `src/contexts/AuthContext.jsx`
    - Definir `AuthContext` con `createContext(null)`
    - En `AuthProvider`: al montar, llamar `supabase.auth.getSession()` para recuperar sesión persistida; suscribir a `supabase.auth.onAuthStateChange` para reaccionar a cambios de sesión (login, logout, expiración); cancelar la suscripción al desmontar
    - Exponer en el contexto: `empleado` (objeto user de Supabase o `null`), `sesionActiva` (boolean), `cargandoSesion` (boolean — `true` durante la verificación inicial), `login(correo, contrasena)` → `Promise<{ ok, error }>`, `logout()` → `Promise<{ ok, error }>`, `avisoSesion` (aviso de sesión expirada)
    - `login` llama a `supabase.auth.signInWithPassword({ email: correo, password: contrasena })`; devuelve `{ ok: false, error: error.message }` si falla
    - `logout` llama a `supabase.auth.signOut()`
    - La pantalla de carga la muestra App.jsx mientras cargandoSesion === true
    - Los errores de Auth se traducen con `mensajeErrorAuth` y nunca se muestra el texto del servidor
    - _Requisitos: 8.1, 8.2, 8.4, 8.5, 8.6, 8.7_

  - [x] 5.2 Crear `src/hooks/useAuth.js`
    - Importar `useContext` y `AuthContext`
    - Exportar `useAuth()` que devuelve `useContext(AuthContext)`
    - _Requisitos: 8.1_

  - [x] 5.3 Crear `src/components/auth/LoginPage.jsx`
    - Estado local: `correo`, `contrasena`, `cargando`, `error`
    - Campos `<input type="email">` y `<input type="password">` con semántica correcta para autocompletado
    - Al enviar, llamar `useAuth().login(correo, contrasena)`; si falla, mostrar mensaje de error junto al formulario
    - Botón de envío deshabilitado mientras `cargando === true`
    - Aplicar estilos Tailwind coherentes con la paleta (fondo crema `#F7F3ED`, rojo primario `#A82D32`, carbón `#242424`)
    - _Requisitos: 8.1, 8.2, 8.3_

  - [x]* 5.4 Escribir pruebas de ejemplo para `AuthContext` y `LoginPage`
    - Login con credenciales válidas establece `sesionActiva === true` y no muestra error
    - Login con credenciales inválidas muestra mensaje de error y `sesionActiva` permanece `false`
    - Al montar con sesión persistida en `getSession`, `cargandoSesion` pasa a `false` y `sesionActiva` es `true`
    - Cerrar sesión llama a `supabase.auth.signOut()` y pone `empleado` a `null`
    - Botón de envío está deshabilitado mientras `cargando === true`
    - _Requisitos: 8.1, 8.2, 8.3, 8.4, 8.5_

- [x] 6. Implementar el hook `usePedidos` (adaptado a Supabase + Realtime)
  - [x] 6.1 Crear `src/hooks/usePedidos.js` — inicialización async y estado base
    - Estado: implementado, pendiente de revisión de la usuaria. Incluye pedidos, cargando, errorCarga, sinNegocio, recargar, filtroEstado, textoBusqueda, filtroZona, zonas; negocioId interno no expuesto; respuestas tardías descartadas al cerrar sesión o cambiar de usuario, y también al cerrar sesión y volver a entrar con el mismo usuario (identificador de generación de sesión: toda respuesta asíncrona de una sesión anterior se ignora). La recarga (`recargar()`) reaplica sobre su respuesta los eventos Realtime y resultados locales recibidos mientras estaba en vuelo y no pisa pedidos con una operación en curso. Realtime añade `desconectado` (de `onEstado`), `vistaActualizada`, `errorResincronizacion`, `pedidosRemotosNuevos` (`Array<{ secuencia, pedido }>`, máximo 20) y `descartarAnunciosHasta(secuencia)`.
    - Al montar, llamar `pedidosService.getPedidos(negocioId)` de forma async para cargar pedidos del negocio del empleado autenticado
    - Obtener negocioId con pedidosService.obtenerNegocioDelEmpleado() (RLS limita la consulta a la membresía propia; no se usa auth.uid() en JavaScript ni user_metadata).
    - Si la carga devuelve `error`, exponer el mensaje en `errorCarga` y dejar `pedidos` como array vacío
    - Exponer estado inicial: `pedidos`, `errorCarga`, `textoBusqueda`, `filtroZona`, `filtroEstado`, `zonas`, `desconectado`
    - `desconectado` inicia en `false`; pasa a `true` cuando `onEstado` informa `desconectado` (error, tiempo agotado o cierre inesperado) y vuelve a `false` con `conectado`; se reinicia al cambiar de usuario
    - _Requisitos: 9.2, 10.4_

  - [x] 6.2 Implementar lógica de filtrado y derivación en `usePedidos`
    - Estado: completo.
      - Estado y búsqueda: ya documentados.
      - Zona: `filtroZona` ('' = Todas, ligado al usuario y conservado en las recargas), `setFiltroZona` (estable; ignora claves inválidas), `etiquetaZona` y `zonas = useMemo(() => zonasDisponibles(pedidos))` sobre la lista completa.
      - `pedidosFiltrados = filtrarPedidos(pedidos, { zona, estado, busqueda })` con `useMemo`.
      - No se vuelve a ordenar: se conserva el orden recibido del servicio, que ya es de más reciente a más antiguo (decisión aprobada en el filtro de estado).
      - "Tienda" usa una clave interna propia; las zonas se agrupan por `normalizarTexto` (con la ñ distinta de la n) y se etiquetan con la grafía del pedido más reciente.
    - Calcular `pedidosFiltrados` como valor derivado (o `useMemo`) aplicando los tres filtros en cascada sobre `pedidos`: texto (nombre o folio, case-insensitive), zona (incluyendo `filtroZona === 'Tienda' && tipoEntrega === 'tienda'`), estado
    - Ordenar resultado de más reciente a más antiguo por `fechaHora`
    - Calcular `zonas` como lista dinámica de zonas únicas presentes en la lista, más `'Tienda'` si existe algún pedido con `tipoEntrega === 'tienda'`
    - Exponer `setTextoBusqueda`, `setFiltroZona`, `setFiltroEstado`
    - _Requisitos: 3.2, 4.2, 4.4, 4.5, 5.2, 5.3, 5.4, 5.5_

  - [x] 6.3 Implementar `crearPedido` en `usePedidos`
    - Si `errorCarga` no es `null`, devolver `{ ok: false, error: "..." }` sin ejecutar nada más
    - Llamar `pedidosService.createPedido(negocioId, datos)` de forma async
    - Si el servicio devuelve error, no actualizar el estado en memoria y devolver `{ ok: false, error }`
    - Si el servicio tiene éxito, agregar el pedido devuelto al estado en memoria (anteponer a la lista) y devolver `{ ok: true }`
    - Solo actúa si hay carnicería y la lista cargó sin error (`MENSAJE_CREACION_NO_DISPONIBLE`)
    - Antepone el pedido sin duplicar por id
    - Ante resultado incierto llama a `recargar()` y no reintenta automáticamente
    - Descarta el resultado si cambió el usuario
    - _Requisitos: 1.6, 1.7, 1.8_

  - [x] 6.4 Implementar `editarPedido` y `marcarPreparado` en `usePedidos`
    - Estado: completo. `editarPedido` (usePedidos.editar.test.jsx) y `marcarPreparado` (usePedidos.preparado.test.jsx, 27 pruebas) implementados y probados.
    - `editarPedido(id, datos)`:
      - Buscar el pedido por `id` en la lista interna; si no existe, devolver `{ ok: false, error: "Pedido no encontrado." }`
      - Si el pedido tiene `estado === 'preparado'`, devolver `{ ok: false, error: "No se puede editar un pedido ya preparado." }`
      - Llamar `pedidosService.updatePedido(id, datos)` de forma async; si falla, no actualizar estado en memoria; devolver `{ ok: false, error }`
      - Si tiene éxito, reemplazar el pedido en el estado en memoria con el objeto devuelto por el servicio y devolver `{ ok: true }`
      - Rechaza una segunda edición del mismo pedido mientras la primera está en curso (candado compartido `operacionesEnCurso`, id → 'editar' | 'marcar'; una edición sobre un pedido que se está marcando se rechaza con `operacionEnCurso`); pedidos distintos sí pueden editarse a la vez
      - Si la sesión se cerró o cambió durante la operación (`usuarioVigente`), no toca la lista ni recarga
      - Si el resultado es `incierto` o `desactualizado`, llama a `recargar()`
      - Si el servidor devolviera un pedido con otro id u otro negocio, no se aplica y se recarga
      - Al tener éxito reemplaza el pedido en su misma posición y devuelve `{ ok: true, pedido }`
    - `marcarPreparado(id)`:
      - Buscar el pedido por `id` en la lista interna; si no existe, devolver `{ ok: false, error: "Pedido no encontrado." }`
      - Si el pedido ya tiene `estado === 'preparado'`, devolver `{ ok: false, error: "El pedido ya está preparado." }`
      - Llamar `pedidosService.marcarPedidoPreparado(id)` (vía RPC `marcar_pedido_preparado`) de forma async; si falla, no actualizar estado en memoria; devolver `{ ok: false, error }`
      - Si tiene éxito, reemplazar el pedido en el estado en memoria y devolver `{ ok: true }`
      - Usa el mismo candado compartido: rechaza un segundo marcado (`enCurso`) y el marcado de un pedido que se está editando (`operacionEnCurso`); se libera en `finally`.
      - Si la sesión se cerró o cambió durante la operación, no toca la lista ni recarga (`sesionCambiada`).
      - Si el resultado es `incierto` o `desactualizado`, llama a `recargar()`; sin reintento automático.
      - Solo aplica un pedido con el mismo id, el mismo negocio y `estado === 'preparado'`; si no, recarga y devuelve incierto.
      - Al tener éxito reemplaza el pedido en su misma posición y devuelve `{ ok: true, pedido }`.
    - _Requisitos: 6.1, 6.2, 6.7, 6.8, 6.10, 7.3, 7.4, 7.5, 7.8_

  - [x] 6.5 Implementar suscripción Realtime en `usePedidos`
    - Estado: implementado en `usePedidos.js` y probado en `usePedidos.realtime.test.jsx`; pendiente de revisión de la usuaria. Los eventos aplazados se reconcilian con una resincronización (no se aplican directamente). Aislamiento por generación de sesión (también con el mismo usuario), eventos durante `recargar()` reaplicados, `vistaActualizada` false con cualquier trabajo pendiente, consultas con número de secuencia (una respuesta antigua no se aplica sobre una posterior), reintentos de resincronización con espera creciente (`ESPERAS_REINTENTO_MS` = 1 s, 2 s, 4 s; máximo 3 reintentos, cancelables) y anuncios en cola sin duplicados. Sigue pendiente el banner en `PedidosPage` (12.1) y la comprobación con dos sesiones reales.
    - Efecto sobre `[idUsuario, negocioId]` que llama `pedidosService.suscribirPedidos(negocioId, { onInsert, onUpdate, onEstado })`; el cleanup llama `cancelar()`; se ignoran los eventos de una sesión anterior
    - A: resincronización silenciosa (sin `cargando`) tras la primera suscripción y tras cada reconexión (`reconexion: true`)
    - C: INSERT por `id`: si existe, se reemplaza; si no, se inserta según `fechaHora` conservando el orden de la lista
    - UPDATE reemplaza por `id` en su posición; D: un `id` desconocido dispara una resincronización con antirrebote y una sola consulta en vuelo
    - B: los eventos de un pedido con una operación en curso (editar o marcar) no se descartan: se aplazan y, al terminar la operación, se reconcilian o se resincroniza. Una respuesta de resincronización o de recarga no pisa un pedido con operación en curso (conserva su versión local y se reconcilia al terminar). Las respuestas de consultas antiguas no pisan eventos más recientes ni consultas posteriores ya aplicadas (número de secuencia de consulta). El versionado (`actualizado_en`) queda para una futura migración; no se modifica la base ahora
    - E: exponer lo necesario para anunciar de forma accesible los pedidos nuevos remotos, sin duplicados y nunca durante la carga inicial o una resincronización: `pedidosRemotosNuevos` (cola de `{ secuencia, pedido }`, últimos 20) y `descartarAnunciosHasta(secuencia)` (estable)
    - Si una resincronización falla, se reintenta con esperas de `ESPERAS_REINTENTO_MS` (máximo 3 reintentos, sin reintentos simultáneos, cancelados al cambiar de sesión o desmontar); agotados, queda `errorResincronizacion` y `vistaActualizada = false` hasta la siguiente reconexión, evento que requiera resincronizar o `recargar()` exitoso
    - `desconectado` según `onEstado`
    - _Requisitos: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x]* 6.6 Escribir pruebas de ejemplo para `usePedidos`
    - Estado: parcial. Cubierto: carga inicial, creación y edición (usePedidos.test.jsx, usePedidos.crear.test.jsx, usePedidos.editar.test.jsx). `marcarPreparado` cubierto (usePedidos.preparado.test.jsx). El filtro de estado está cubierto (usePedidos.filtro.test.jsx, 37 pruebas; usePedidos.filtro.sesion.test.jsx, 12). La búsqueda está cubierta (usePedidos.busqueda.test.jsx, 40 pruebas). La zona está cubierta (usePedidos.zona.test.jsx, 24 pruebas). Realtime: implementado en `usePedidos.realtime.test.jsx` (36 pruebas, incluida la Propiedad 18); pendiente de revisión de la usuaria.
    - Incluida en el alcance (decisión de la usuaria: CarniFlow Integral).
    - Carga inicial llama a `getPedidos(negocioId)` y popula el estado interno
    - Error de red en carga inicial expone `errorCarga` no nulo y lista vacía
    - `crearPedido` exitoso agrega el pedido al estado y devuelve `{ ok: true }`
    - Error en `createPedido` devuelve `{ ok: false }` y no modifica el estado en memoria
    - `editarPedido` exitoso actualiza el pedido en estado preservando `id`, `folio`, `fechaHora` y `estado`
    - `marcarPreparado` ante fallo de escritura no modifica el estado en memoria
    - Búsqueda "ana" filtra solo pedidos cuyo nombre contiene "ana" (case-insensitive)
    - Búsqueda activa + filtro de estado devuelven solo pedidos que cumplen ambos predicados
    - Recibir evento Realtime INSERT agrega el pedido por `id` y por `fechaHora` (si ya existe, lo reemplaza) sin reiniciar filtros
    - Recibir evento Realtime UPDATE reemplaza el pedido en su posición sin reiniciar filtros
    - Un UPDATE de un `id` desconocido resincroniza una sola vez
    - Un evento de un pedido con una operación en curso se aplaza y se reconcilia al terminar
    - Una respuesta antigua de consulta no pisa un evento más nuevo ni una consulta posterior (fuera de orden)
    - Una respuesta de resincronización o de recarga no pisa un pedido con operación en curso
    - Aislamiento de sesión: tras cerrar sesión y volver a entrar con el mismo usuario, las respuestas antiguas (resincronización, creación, edición) no tocan la lista ni anuncian
    - Los eventos recibidos durante `recargar()` se reaplican sobre su respuesta
    - `vistaActualizada` es false con antirrebote, recarga en vuelo o eventos aplazados
    - Reintentos de resincronización: esperas crecientes, límite, cancelación y limpieza del error
    - Varios INSERT seguidos no pierden anuncios (sin duplicados, máximo 20, reinicio por sesión)
    - Resincronización silenciosa al conectar y al reconectar
    - `desconectado` según `onEstado` (`desconectado` → `true`, `conectado` → `false`)
    - Al desmontar, se llama a `cancelar()`
    - _Requisitos: 1.7, 1.8, 3.2, 4.2, 4.4, 4.5, 6.2, 7.4, 9.2, 10.1, 10.3, 10.4, 10.5_

  - [ ]* 6.7 Escribir prueba de propiedad: folio único e incremental (mock del RPC)
    - **Property 2: Folio único, incremental y no reutilizable por Negocio**
    - **Valida: Requisitos 1.6, 9.5**
    - Generar secuencias de N creaciones arbitrarias (1–20 pedidos) con mock del RPC `crear_pedido` que incrementa un contador en memoria
    - Verificar que todos los folios devueltos por el servicio son distintos
    - Verificar que el folio del pedido i es numéricamente mayor que el del pedido i-1
    - Nota: la unicidad real del folio la garantiza crear_pedido en PostgreSQL; esta propiedad solo puede probarse contra un mock.
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 6.8 Escribir prueba de propiedad: filtrado combinado acumulativo
    - **Property 9: Filtrado combinado acumulativo**
    - **Valida: Requisitos 4.2, 4.4, 4.5, 5.2, 5.3, 5.4, 5.5**
    - Estado: completo. Propiedad verificada para zona, estado y búsqueda: filtrosPedido.zona.test.js (los tres filtros en sus 6 órdenes dan la intersección, 100 casos, y cada zona contra un oráculo independiente), filtrosPedido.busqueda.test.js, filtrosPedido.test.js y usePedidos.zona.test.jsx.
    - Generar listas arbitrarias de pedidos y combinaciones arbitrarias de `textoBusqueda`, `filtroZona`, `filtroEstado`
    - Verificar que cada elemento de `pedidosFiltrados` satisface simultáneamente todos los predicados activos
    - Verificar que ningún pedido que incumpla cualquier predicado aparece en el resultado
    - Ejecutar con mínimo 100 iteraciones

  - [ ]* 6.9 Escribir prueba de propiedad: ordenamiento más reciente primero
    - **Property 7: Ordenamiento más reciente primero**
    - **Valida: Requisito 3.2**
    - Generar listas de pedidos con timestamps arbitrarios (incluyendo iguales, invertidos y desordenados)
    - Verificar que para todo índice i: `new Date(pedidos[i].fechaHora) >= new Date(pedidos[i+1].fechaHora)`
    - Ejecutar con mínimo 100 iteraciones

  - [ ]* 6.10 Escribir prueba de propiedad: incorporación inmediata al estado tras guardar
    - **Property 3: Incorporación inmediata al estado general tras guardar**
    - **Valida: Requisitos 1.7, 1.8, 3.3**
    - Estado: pendiente. Crear con búsqueda o filtro activos está cubierto con pruebas de ejemplo (usePedidos.busqueda.test.jsx, PedidosPage.busqueda.test.jsx). El mensaje genérico con zona activa está cubierto por pruebas de ejemplo (PedidosPage.zona.test.jsx). Sigue faltando la prueba de propiedad.
    - Generar pedidos válidos arbitrarios y combinaciones de filtros activos
    - Verificar que tras `crearPedido` exitoso el pedido existe en la lista interna
    - Verificar que el pedido aparece en `pedidosFiltrados` si y solo si cumple los filtros activos
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 6.11 Escribir prueba de propiedad: filtros preservados al recibir evento Realtime
    - **Property 18: Filtros preservados al recibir actualización Realtime**
    - **Valida: Requisito 10.3**
    - Estado: implementado (100 casos con fast-check en `usePedidos.realtime.test.jsx`, bloque "Propiedad 18"); pendiente de revisión de la usuaria. Resultado de la última ejecución: pasa (100 casos).
    - Incluida en el alcance (decisión de la usuaria: CarniFlow Integral).
    - Los eventos se generan invocando los callbacks de un mock de `suscribirPedidos`.
    - Generar estados arbitrarios de filtros activos y eventos Realtime arbitrarios (INSERT y UPDATE)
    - Verificar que tras recibir un evento, `textoBusqueda`, `filtroZona` y `filtroEstado` mantienen exactamente los valores previos al evento
    - Verificar que `pedidosFiltrados` se recalcula aplicando los filtros previos sobre la lista actualizada
    - Ejecutar con mínimo 100 iteraciones

- [x] 7. Implementar componentes genéricos de campo
  - [x] 7.1 Crear `src/components/pedidos/campos/CampoTexto.jsx`
    - Props: `label`, `valor`, `onChange`, `error`, `obligatorio`, `deshabilitado` (opcional)
    - Estructura: `<label>` + `<input>` + mensaje de error condicional
    - Indicador visual de campo requerido cuando `obligatorio === true`
    - Aplicar estilos Tailwind coherentes con la paleta (fondo crema `#F7F3ED`, borde carbón `#242424`, error en rojo `#A82D32`)
    - _Requisitos: 1.1, 2.1_

  - [x] 7.2 Crear `src/components/pedidos/campos/CampoSelector.jsx`
    - Props: `label`, `valor`, `onChange`, `error`, `obligatorio`, `opciones: { valor, etiqueta }[]`, `deshabilitado` (opcional)
    - Estructura: `<label>` + `<select>` + mensaje de error condicional
    - Opción vacía inicial cuando `valor === ''` para forzar selección explícita
    - Mismos estilos que `CampoTexto`
    - _Requisitos: 1.1, 1.2, 1.3, 2.1_

  - [x] 7.3 Crear `src/components/pedidos/campos/CampoTextarea.jsx`
    - Props: `label`, `valor`, `onChange`, `error`, `obligatorio`, `deshabilitado` (opcional)
    - Estructura: `<label>` + `<textarea>` + mensaje de error condicional
    - Mismos estilos que `CampoTexto`
    - _Requisitos: 1.1, 2.1_

- [x] 8. Implementar `PedidoFormPanel`
  - [x] 8.1 Crear `src/components/pedidos/PedidoFormPanel.jsx` — estructura y campos
    - Estado: implementado para creación y edición. Diálogo modal, foco inicial y atrapado, Esc cancela salvo al guardar, el fondo no cierra. En edición: título "Editar pedido #XXXX", botón "Guardar cambios", campos precargados con `camposDesdePedido`.
    - Props: `pedido` (null para nuevo, objeto para edición), `onGuardar`, `onCancelar`
    - Estado interno: `campos` (objeto con todos los campos del formulario), `errores` (objeto por campo), `intentoGuardar` (boolean), `guardando` (boolean — `true` mientras se espera respuesta de Supabase)
    - Título dinámico: `"Nuevo pedido"` vs `"Editar pedido #XXXX"`
    - Inicializar `campos` desde `pedido` solo al montar; la página vuelve a montar el panel con `key={pedido?.id ?? 'nuevo'}` para no pisar lo escrito si la lista se recarga
    - Si se guarda sin cambios reales (`sinCambios`), se cierra sin llamar al servidor
    - Candado de envío inmediato (`useRef`) para evitar envíos duplicados
    - Renderizar todos los campos usando `CampoTexto`, `CampoSelector`, `CampoTextarea`
    - Mostrar/ocultar campos `direccion` y `zona` según `campos.tipoEntrega === 'domicilio'`
    - _Requisitos: 1.1, 1.2, 1.3, 7.1, 7.2_

  - [x] 8.2 Implementar lógica de validación en `PedidoFormPanel`
    - Función `validar(campos)` que devuelve objeto `errores` con los mensajes exactos del `design.md` para cada campo inválido
    - Campos siempre obligatorios: `nombre`, `tipoEntrega`, `productos`, `formaPago`
    - Campos condicionales (solo si `tipoEntrega === 'domicilio'`): `direccion`, `zona`
    - `importe`: vacío → `null` (sin error); valor no vacío que no sea número > 0 → error
    - `telefono` y `observaciones`: siempre opcionales, nunca producen error
    - Forma de pago con selector Efectivo/Tarjeta/Transferencia
    - Reglas del importe: vacío = null; punto o coma con 1 o 2 decimales; sin separadores de miles; máximo 7 dígitos enteros
    - Cambiar el tipo de entrega revalida dirección y zona
    - Al fallar la validación, el foco pasa al primer campo inválido
    - Las reglas viven en `src/utils/validacionPedido.js`
    - Al pulsar Guardar (on-submit): ejecutar `validar` sobre todos los campos; si hay errores, activar `intentoGuardar = true` y mostrarlos sin llamar `onGuardar`
    - Botón Guardar deshabilitado mientras `guardando === true` o mientras haya errores activos tras el primer intento fallido
    - Tras `intentoGuardar === true`: en cada `onChange` de un campo, revalidar solo ese campo y actualizar su entrada en `errores`
    - Si no hay errores, construir objeto de datos limpio y llamar `onGuardar(datos)`
    - _Requisitos: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

  - [x]* 8.3 Escribir pruebas de ejemplo para `PedidoFormPanel`
    - Estado: cubierto en PedidoFormPanel.test.jsx (creación), PedidoFormPanel.editar.test.jsx (edición: precarga, guardado, validaciones, errores, duplicados, cancelar) y PedidoFormPanel.integracion.test.jsx (formulario + hook).
    - Abrir formulario en modo edición carga los datos del pedido en cada campo
    - Pulsar Guardar con nombre vacío muestra error en nombre y no llama `onGuardar`
    - Pulsar Guardar con importe `0` muestra error; importe vacío guarda `null`
    - Pulsar Guardar con tipo "domicilio" sin dirección muestra error en dirección
    - Pulsar Guardar con tipo "tienda" sin dirección no muestra error en dirección
    - Después del primer intento fallido, corregir el nombre elimina solo el error de nombre
    - El botón Guardar está deshabilitado cuando hay errores activos tras el primer intento
    - _Requisitos: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 7.2_

  - [ ]* 8.4 Escribir prueba de propiedad: visibilidad condicional de campos por tipo de entrega
    - **Property 1: Visibilidad condicional de campos por tipo de entrega**
    - **Valida: Requisitos 1.2, 1.3, 2.2, 2.3**
    - Estado: parcial. validacionPedido.test.js prueba la propiedad sobre las reglas (100 iteraciones); falta la comprobación sobre el DOM en cada iteración.
    - Generar estados arbitrarios del formulario con `tipoEntrega` aleatorio
    - Verificar que cuando `tipoEntrega === 'domicilio'`, los campos dirección y zona están presentes en el DOM y son obligatorios en la validación
    - Verificar que cuando `tipoEntrega === 'tienda'`, esos campos no están en el DOM y la validación no los requiere
    - Ejecutar con mínimo 100 iteraciones

  - [ ]* 8.5 Escribir prueba de propiedad: validación on-submit con revalidación on-change
    - **Property 5: Validación on-submit con revalidación on-change y botón deshabilitado con errores activos**
    - **Valida: Requisitos 2.1, 2.5, 2.6**
    - Generar estados arbitrarios del formulario antes del primer intento de guardar
    - Verificar que no se muestran errores antes de pulsar Guardar
    - Después de un intento fallido, generar cambios en campos individuales y verificar que solo el campo modificado actualiza su error
    - Verificar que el botón Guardar está deshabilitado cuando hay errores activos
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 8.6 Escribir prueba de propiedad: rechazo de importes inválidos
    - **Property 6: Rechazo de importe con valor no válido**
    - **Valida: Requisito 2.4**
    - Generar valores arbitrarios para el campo importe que no sean cadena vacía ni número > 0 (`0`, negativos, strings no numéricos, espacios)
    - Verificar que la función `validar` produce error en ese campo para cada uno
    - Verificar que cadena vacía no produce error (resultado es `null`)
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 8.7 Escribir prueba de propiedad: datos inválidos nunca se persisten
    - **Property 4: Datos inválidos nunca se envían a Supabase**
    - **Valida: Requisitos 2.1, 2.2, 2.4**
    - Generar estados arbitrarios del formulario con al menos un campo inválido
    - Verificar que `onGuardar` nunca es llamado y que `pedidosService` (mockeado) no recibe ninguna invocación
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 8.8 Escribir prueba de propiedad: carga del formulario en modo edición
    - **Property 12: Carga del formulario en modo edición**
    - **Valida: Requisito 7.2**
    - Estado: cubierto en PedidoFormPanel.editar.test.jsx (propiedad de 100 casos, incluida la forma de pago).
    - Generar pedidos arbitrarios con `estado === 'pendiente'`
    - Verificar que al inicializar `PedidoFormPanel` con ese pedido, cada campo contiene exactamente el valor del pedido original
    - Ejecutar con mínimo 100 iteraciones

- [x] 9. Punto de control — lógica de negocio
  - Asegurarse de que todas las pruebas de las tareas 4, 5, 6, 7 y 8 pasan. Preguntar al usuario si hay dudas antes de continuar con la capa de presentación.

- [x] 10. Implementar componentes de lista
  - [x] 10.1 Crear `src/components/pedidos/PedidoRow.jsx`
    - Estado: implementado. Botones "Editar" y "Marcar preparado" solo en pedidos pendientes (nombres accesibles "Editar pedido #XXXX" y "Marcar preparado el pedido #XXXX"); confirmación en la misma fila (`role="group"`, "Confirmar"/"Cancelar", foco inicial en Cancelar, Escape cancela; en espera "Marcando…" con `aria-disabled` y `aria-busy`). Los pedidos preparados no muestran acciones.
    - Props: `pedido`, `onEditar`, `marcado` y `faseMarcado` (sustituyen a `onMarcarPreparado`)
    - Mostrar: folio (formato `#0001`), hora de recepción (formato HH:MM), nombre del cliente, zona (o `Tienda` cuando `tipoEntrega === 'tienda'`), resumen de productos, estado
    - Pedidos `pendiente`: fondo crema `#F7F3ED`, botones "Marcar preparado" y "Editar" visibles
    - Pedidos `preparado`: acento verde `#39775A`, botones "Marcar preparado" y "Editar" ocultos
    - Aplicar estilos Tailwind coherentes con la paleta
    - _Requisitos: 3.1, 3.3, 6.1, 6.3, 6.4, 6.5, 6.8, 7.1, 7.5_

  - [x] 10.2 Crear `src/components/pedidos/PedidosTable.jsx`
    - Estado: implementado. Columna "Acciones" con `onEditar` o `marcado`; pasa a cada fila `faseMarcado = marcado.faseDe(id)`; mensajes de lista vacía con y sin filtros. Prop opcional `mensajeVacio` para los mensajes del filtro de estado ("No hay pedidos pendientes." / "No hay pedidos preparados.").
    - Props: `pedidos`, `onEditar`, `marcado`, `hayFiltrosActivos: boolean`
    - Renderizar `PedidoRow` por cada pedido en `pedidos`
    - Cuando `pedidos.length === 0` y `hayFiltrosActivos === false`: mostrar `"No hay pedidos registrados."`
    - Cuando `pedidos.length === 0` y `hayFiltrosActivos === true`: mostrar `"Ningún pedido coincide con los filtros aplicados."`
    - _Requisitos: 3.1, 3.4, 4.3, 5.6_

  - [x]* 10.3 Escribir pruebas de ejemplo para `PedidoRow` y `PedidosTable`
    - Estado: cubierto en PedidosTable.test.jsx (columnas, "Tienda", listas vacías con y sin filtros), PedidosPage.editar.test.jsx y PedidosPage.preparado.test.jsx (botones "Editar" y "Marcar preparado" solo en pendientes; preparados sin botones).
    - Pedido `preparado` no muestra botones de editar ni de marcar preparado
    - Pedido `pendiente` muestra ambos botones
    - Lista vacía sin filtros muestra `"No hay pedidos registrados"`
    - Lista vacía con filtros activos muestra `"Ningún pedido coincide"`
    - La columna zona muestra `"Tienda"` cuando `tipoEntrega === 'tienda'`
    - _Requisitos: 3.1, 3.4, 4.3, 5.6, 6.1, 6.3, 7.1, 7.5_

  - [ ]* 10.4 Escribir prueba de propiedad: mensaje informativo cuando la lista filtrada está vacía
    - **Property 8: Mensaje informativo cuando la lista filtrada está vacía**
    - **Valida: Requisitos 3.4, 4.3, 5.6**
    - Estado: pendiente. Los mensajes de lista vacía del filtro de estado están cubiertos por pruebas de ejemplo (PedidosPage.filtro.test.jsx y PedidosPage.filtro.casos.test.jsx). Los mensajes de búsqueda sin coincidencias también están cubiertos por pruebas de ejemplo (PedidosPage.busqueda.test.jsx); falta la prueba de propiedad.
    - Para cualquier combinación de filtros que produzca `pedidos.length === 0`, verificar que `PedidosTable` renderiza exactamente uno de los dos mensajes informativos (nunca ambos, nunca ninguno)
    - Ejecutar con mínimo 100 iteraciones

  - [ ]* 10.5 Escribir prueba de propiedad: acciones disponibles según estado del pedido
    - **Property 11: Acciones disponibles según estado del pedido**
    - **Valida: Requisitos 6.1, 7.1, 7.5**
    - Estado: pendiente. El comportamiento está implementado y cubierto por pruebas de ejemplo; falta la prueba de propiedad específica.
    - Generar pedidos con estado arbitrario
    - Verificar que cuando `estado === 'pendiente'`, `PedidoRow` renderiza las acciones "marcar preparado" y "editar"
    - Verificar que cuando `estado === 'preparado'`, ninguna de esas acciones está presente
    - Ejecutar con mínimo 100 iteraciones

- [x] 11. Implementar `PedidosToolbar`
  - [x] 11.1 Crear `src/components/pedidos/PedidosToolbar.jsx`
    - Estado: completo por decisión aprobada por la usuaria. Los controles independientes son el equivalente funcional de `PedidosToolbar`, así que no se crea `src/components/pedidos/PedidosToolbar.jsx`. El título de la tarea conserva el nombre original como referencia.
    - Búsqueda: `src/components/pedidos/BusquedaPedidos.jsx` (`role="search"`, etiqueta visible "Buscar pedido", `input type="search"` con máximo de 50, botón "Limpiar búsqueda" que devuelve el foco al campo y Escape para limpiar). Usa `textoBusqueda` y `setTextoBusqueda` del hook.
    - Estado: `src/components/pedidos/FiltroEstado.jsx` (`role="radiogroup"` "Filtrar por estado" con botones de opción nativos Todos, Pendientes y Preparados; una parada de Tab, flechas nativas, marca ✓ además del color y contorno de foco visible). Usa `filtroEstado` y `setFiltroEstado`.
    - Zona: `src/components/pedidos/FiltroZona.jsx` (`<select>` nativo con etiqueta visible "Zona de entrega", "Todas las zonas" primero, zonas en orden alfabético español, "Recoger en tienda" distinta de una zona escrita "Tienda" y " (sin pedidos)" para una zona seleccionada que desaparece). Usa `zonas`, `filtroZona`, `etiquetaZona` y `setFiltroZona`.
    - Composición: `PedidosPage.jsx` coloca la búsqueda, el filtro de estado y el filtro de zona, en ese orden, encima de la tabla. Se ocultan en la primera carga, con error y sin carnicería, y siguen visibles durante las recargas (decisión I).
    - "Nuevo pedido": permanece en su ubicación actual, junto al título "Pedidos" en `PedidosPage.jsx`, con el rojo primario `#A82D32`. No se mueve a una barra para proteger la restauración del foco ya probada (decisión J).
    - Cubierto por pruebas: `PedidosPage.busqueda.test.jsx`, `PedidosPage.filtro.test.jsx` y `PedidosPage.zona.test.jsx`, entre otras.
    - _Requisitos: 4.1, 4.4, 4.8, 5.1, 5.2, 5.3, 5.5, 5.7, 5.13, 5.15_

- [x] 12. Implementar `PedidosPage`
  - [x] 12.1 Crear `src/components/pedidos/PedidosPage.jsx`
    - Estado: implementado, pendiente de revisión de la usuaria. Implementado: lista, creación y edición (abrir solo pedidos pendientes, panel con `key` por pedido, confirmación "Pedido #XXXX actualizado.", foco restaurado al botón Editar del pedido, a "Nuevo pedido" o al título; remontaje al cambiar de usuario; "Marcar preparado": confirmación en la fila, una sola visible, bloqueo de doble clic, mensaje "Pedido #XXXX marcado como preparado.", alerta de error sin afirmar éxito, sin reintentos automáticos, foco al mensaje tras el éxito (sin quitar el foco si el empleado está en otro control) y al botón "Marcar preparado" tras cancelar o error). Filtro por estado: la tabla muestra `pedidosFiltrados`; el filtro y la búsqueda se ocultan en la primera carga, con error y sin carnicería, y siguen visibles durante las recargas (decisión I); mensajes de lista vacía por estado; cambiar de filtro cierra la confirmación no procesada sin interrumpir marcados en curso y lleva el foco a la opción elegida si la confirmación enfocada desaparece; aviso al crear con Preparados, que se retira al cambiar de filtro; reinicio a Todos al cambiar de usuario. Búsqueda: mensajes de búsqueda sin coincidencias según el estado; escribir cierra la confirmación no procesada sin interrumpir marcados en curso ni mover el foco; avisos al crear o editar un pedido oculto por la búsqueda o el filtro, retirados al cambiarlos; anuncio del número de resultados en una región `aria-live="polite"` tras 500 ms, vacío con 0 resultados. Filtro por zona: selector junto a búsqueda y estado; visible durante las recargas; cambiar la zona cierra la confirmación no procesada sin interrumpir marcados en curso; mensaje genérico de filtros combinados; avisos de pedido oculto por la zona al crear o editar, retirados al cambiar un filtro; anuncio de resultados también al cambiar la zona; reinicio a "Todas las zonas" al cambiar de usuario. Realtime (parte final de 12.1, probada en `PedidosPage.realtime.test.jsx`, 30 pruebas): componente `EstadoConexion` con cuatro situaciones distintas (conexión perdida con el texto exacto "Sin conexión en tiempo real. Los datos pueden no estar actualizados."; resincronización en curso; error tras agotar los reintentos con alerta y "Reintentar" que no vacía la lista; confirmación breve de conexión recuperada, que no aparece en la primera conexión ni se repite); anuncio agrupado de pedidos nuevos de otros empleados en una región `aria-live="polite"` propia (decisión E: "Nuevo pedido #0012 de Ana.", "3 pedidos nuevos: #0012, #0013 y #0014.", "N pedidos nuevos." con el total real aunque la cola se desborde); foco que no cae en `body` cuando un cambio remoto retira o modifica la fila enfocada; confirmación "Marcar preparado" cerrada con aviso si el pedido cambia por otro empleado; panel de edición que bloquea el guardado (con lo escrito conservado) si el pedido pasa a preparado y avisa sin sobrescribir si solo cambian sus datos; y `crearPedido` con la sesión cambiada ignorado en silencio. Añadidos mínimos en `usePedidos`: `anunciosOmitidos`, `reintentarResincronizacion` y `{ ok: true, sesionCambiada: true }` en `crearPedido`. Aviso visible de pedidos nuevos remotos. Pruebas manuales con dos sesiones aprobadas por la usuaria (9/9 pruebas, 64/64 comprobaciones). Cerrada con autorización de la usuaria.
    - La viñeta `PedidosToolbar` está cubierta por `BusquedaPedidos`, `FiltroEstado` y `FiltroZona` (tarea 11.1, decisión de la usuaria); el botón de cerrar sesión está en el encabezado de la página.
    - La página ya incluye: botón "Nuevo pedido" (solo si hay carnicería y la lista cargó), panel de creación y de edición, confirmaciones "Pedido #XXXX registrado." y "Pedido #XXXX actualizado.", aviso de cuenta sin carnicería y error de carga con "Reintentar".
    - Instanciar `usePedidos()` y `useAuth()` y distribuir estado y acciones a los hijos
    - Estado local: `panelAbierto: boolean`, `pedidoEnEdicion: Pedido | null`
    - Si `errorCarga` no es `null`, renderizar un banner de error visible con el mensaje (por encima de la lista, sin ocultarla)
    - Si `desconectado === true`, renderizar banner de advertencia: `"Sin conexión en tiempo real. Los datos pueden no estar actualizados."`; ocultarlo automáticamente cuando `desconectado` vuelve a `false`; el banner no bloquea el trabajo
    - Decisión E: anunciar en una región `aria-live="polite"` los pedidos nuevos recibidos de otro empleado, sin duplicados y nunca durante la carga inicial o una resincronización
    - Aviso visible de pedidos nuevos remotos (`data-aviso-pedidos-remotos`): debajo de búsqueda y filtros, con el mismo texto que la región `sr-only`, agrupación de 500 ms, retiro a los 8 s, `aria-hidden="true"`, sin foco ni botón de cerrar, y limpieza al cambiar de sesión. Mejora pendiente no implementada (decisión de la usuaria): anunciar los pedidos recuperados por resincronización tras una desconexión
    - Renderizar `PedidosToolbar` con props de búsqueda/filtros y `onNuevoPedido`
    - Renderizar `PedidosTable` con `pedidosFiltrados`, `onEditar` y `onMarcarPreparado`; calcular `hayFiltrosActivos` como `textoBusqueda !== '' || filtroZona !== '' || filtroEstado !== ''`
    - Renderizar `PedidoFormPanel` condicionalmente cuando `panelAbierto === true`, posicionado como panel lateral derecho superpuesto sobre la tabla
    - `onNuevoPedido`: establecer `pedidoEnEdicion = null`, `panelAbierto = true`
    - `onEditar(pedido)`: establecer `pedidoEnEdicion = pedido`, `panelAbierto = true`
    - `onGuardar(datos)`: llamar `crearPedido(datos)` o `editarPedido(id, datos)` según `pedidoEnEdicion`; si la acción devuelve `{ ok: true }`, cerrar el panel; si devuelve `{ ok: false }`, mantener el panel abierto y mostrar el error
    - `onCancelar`: establecer `panelAbierto = false`
    - Incluir botón de cerrar sesión que llama a `useAuth().logout()`
    - _Requisitos: 1.7, 1.8, 3.3, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 6.2, 6.5, 6.8, 6.9, 6.10, 7.1, 7.2, 7.3, 7.4, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_

  - [x]* 12.2 Escribir prueba de propiedad: inmutabilidad de metadatos al editar
    - **Property 13: Inmutabilidad de metadatos al editar**
    - **Valida: Requisito 7.4**
    - Incluida en el alcance (decisión de la usuaria: CarniFlow Integral).
    - Estado: completo; aprobado por la usuaria. Prueba en `src/hooks/usePedidos.editar.propiedad.test.jsx` (100 casos con fast-check; resultado: pasa). Usa el hook y el servicio reales con una RPC `editar_pedido` simulada con la semántica de la función SQL. Para listas y datos de edición arbitrarios (con claves extra `id`, `folio`, `fechaHora`, `estado`, `negocioId`) comprueba que la RPC solo recibe el id y los 9 campos de datos, y que tras `editarPedido` se conservan `id`, `folio`, `fechaHora`, `estado` y `negocioId`, los datos cambian y el resto de la lista no.
    - Nota: la inmutabilidad la garantiza `editar_pedido` (solo actualiza los 9 campos) y el servicio no envía esos campos; la propiedad específica ya está cubierta por esta prueba.
    - Generar pedidos arbitrarios y datos de edición arbitrarios
    - Verificar que tras `editarPedido`, los campos `id`, `folio`, `fechaHora` y `estado` no cambian
    - Ejecutar con mínimo 100 iteraciones

  - [x]* 12.3 Escribir prueba de propiedad: transición de estado pendiente → preparado
    - **Property 10: Transición de estado pendiente → preparado**
    - **Valida: Requisito 6.2**
    - Generar pedidos arbitrarios con `estado === 'pendiente'`
    - Verificar que tras `marcarPreparado(id)` exitoso, el pedido en la lista interna tiene `estado === 'preparado'`
    - Verificar que el servicio recibió solo el id del pedido (`marcarPedidoPreparado(id)`, RPC `marcar_pedido_preparado`); el cliente no envía el estado
    - Ejecutar con mínimo 100 iteraciones
    - Implementada en `src/hooks/usePedidos.preparado.test.jsx` (bloque "Propiedad 10"): 100 iteraciones; también verifica que se conserva el orden y que los demás pedidos no cambian
    - Limitación: la propiedad se verifica en el hook con el servicio simulado (`marcarPedidoPreparado` mockeado). No prueba la RPC `marcar_pedido_preparado` ni la base de datos real; esa parte se cubre con las pruebas del servicio y la prueba manual en Supabase (Etapa 4)

- [x] 13. Integrar el módulo en `App.jsx`
  - [x] 13.1 Modificar `src/App.jsx` para envolver la app en `AuthProvider` y enrutar condicionalmente
    - Importar y renderizar `<AuthProvider>` como proveedor raíz
    - Leer `{ sesionActiva, cargandoSesion }` desde `useAuth()`
    - Mientras `cargandoSesion === true`, mostrar pantalla de carga (spinner o fondo crema) para evitar parpadeo
    - Cuando `cargandoSesion === false` y `sesionActiva === false`, renderizar `<LoginPage />`
    - Cuando `cargandoSesion === false` y `sesionActiva === true`, renderizar `<PedidosPage />`
    - Verificar que los estilos globales de `index.css` y el fondo crema `#F7F3ED` se aplican correctamente
    - _Requisitos: 1.1, 3.1, 3.4, 8.1, 8.2, 8.4, 8.6_

- [x] 14. Punto de control final
  - Asegurarse de que todas las pruebas pasan con `npm run test`. Revisar que los estilos, el flujo de autenticación y la persistencia en Supabase funcionan correctamente. Preguntar al usuario si hay dudas o ajustes antes de dar el módulo por completo.
  - Estado: completo; validado manualmente por la usuaria. Decisiones de la usuaria: tareas opcionales 4.4, 6.7, 6.9, 6.10, 8.4, 8.5, 10.4 y 10.5 aplazadas y abiertas; validación de aislamiento entre negocios obligatoria antes del despliegue (aunque 4.4 sea opcional); NVDA y Safari aplazados a la etapa de accesibilidad y compatibilidad; cierre de sesión local implementado y validado manualmente; bloque C (estilos) validado manualmente (16/16); bloque D (diseño responsivo) validado manualmente (19/19).
  - Resumen del checkpoint 14 (confirmado por la usuaria): bloque A 7/7, bloque B 7/7, detección de conectividad 63/63, prevención de traducción 27/27, bloque C (estilos) 16/16, bloque D (diseño responsivo) 19/19; total 139/139 comprobaciones distintas (regresión del bloque D, 27/27, aparte y sin sumar). Automatizadas: 1031/1031 pruebas en 43 archivos, lint sin errores ni avisos, build sin errores.
  - Limitaciones: la independencia de conectividad entre sesiones no demuestra el aislamiento de datos entre negocios (obligatorio antes del despliegue); la ausencia de solicitudes HTTP sin red se comprobó con Fetch/XHR en DevTools; las resincronizaciones concurrentes están respaldadas por pruebas automatizadas, no por las manuales; `navigator.onLine` no garantiza acceso a Internet; la protección contra traducción no resiste cualquier modificación externa del DOM; en Opera GX no se confirmó un traductor integrado; NVDA y Safari siguen pendientes.
  - Resultados de la revisión manual final: bloque A aprobado 7/7; bloque B aprobado 7/7; incidencia de detección con "Offline" de DevTools (en Opera GX y Edge el aviso no apareció tras 60 s) diagnosticada: la detección dependía solo del latido del canal; detección complementaria por el navegador (`navigator.onLine`, eventos `offline` y `online`) implementada en `usePedidos` (Requisito 10.11 y 10.12) y validada manualmente (7 pruebas, 63/63: detección inmediata 5/5, espera sin red 5/5, recuperación 7/7, cambios rápidos 7/7, Opera GX 10/10, Edge 10/10, Wi-Fi real 9/9, independencia entre sesiones 10/10); bloques C (estilos) y D (diseño responsivo) pendientes en ese momento (bloque C validado después, 16/16; bloque D validado después, 19/19).
  - Incidencia de diseño responsivo (bloque D, D4/D5): en móvil la página se desbordaba horizontalmente; medido por la usuaria en Chrome a 390 × 844: filtro Preparados 649/390 (259 px de desbordamiento), Pendientes 390/390. Causa: el sr-only absoluto de PedidoRow sin ancestro posicionado dentro del contenedor overflow-x-auto de PedidosTable. Corrección: `relative` en ese contenedor; 2 pruebas nuevas en PedidosTable.test.jsx (1031/1031 en 43 archivos) y mutación detectada. Resuelta y validada manualmente: bloque D 19/19; regresión R1 9/9 (lista a 390, 360 y 320 px), R2 6/6 (formulario a 320 × 640, 360 × 800 y 1366 × 768), R3 6/6 (escritorio a 1366 × 768, 1280 × 800 y 1024 × 768) y R4 6/6 (27/27, repeticiones sin sumar al total). La corrección con `relative` bastó: no se necesita `flex-wrap` ni modificar `PedidoFormPanel.jsx`.
  - Incidencia de traducción automática: en Chrome con la traducción activa, al cambiar el filtro de estado aparecía `NotFoundError` en `FiltroEstado.jsx:54` (sin traducción, en incógnito, Edge y Opera GX funcionaba). Corrección preventiva: `lang="es"`, `translate="no"`, meta `google` `notranslate` y título `CarniFlow` en `index.html`, y la etiqueta del filtro en un `<span>` estable. Validada manualmente: Chrome normal 9/9, Microsoft Edge 9/9 y Opera GX 9/9 (27/27); no se reprodujo la incidencia original en las condiciones probadas.

## Notes

- Las tareas marcadas con `*` son opcionales y pueden omitirse para un MVP más rápido; las pruebas de propiedad aportan mayor confianza en invariantes críticas
- Las llamadas a Supabase se aislan en todas las pruebas mediante `vi.mock('@supabase/supabase-js')` con el mock documentado en `design.md`; ninguna prueba debe realizar peticiones de red reales
- Las Propiedades 16 (aislamiento RLS real) y 17 (folio atómico ante concurrencia real) requieren verificación contra un proyecto Supabase de pruebas con RLS activo; no son candidatas a PBT con mocks
- Los estilos usan la paleta definida en el diseño: Rojo `#A82D32`, Crema `#F7F3ED`, Carbón `#242424`, Verde `#39775A`; configurar estas variables en Tailwind v4 mediante `@theme` en `index.css`
- `fast-check` debe configurarse globalmente con `fc.configureGlobal({ numRuns: 100 })` en el setup de Vitest
- Las migraciones SQL en `supabase/migrations/` son versionadas y deben ejecutarse en orden numérico para recrear el esquema desde cero (Requisito 9.7)
- El `negocioId` del empleado autenticado se consulta desde la tabla `empleados_negocios`, filtrando por `user_id` del usuario autenticado. Nunca se usa `user_metadata` para autorizar el acceso a un negocio.
- Las pruebas simulan módulos propios con `vi.mock` (`./supabaseClient.js`, `./pedidosService.js`, `./useAuth.js`); ninguna hace conexiones reales.
- Numeración de migraciones: 001, 002, 003, 004 y 005 ejecutadas (no se editan). Los siguientes números libres son para la migración de reproducibilidad de privilegios (requisito 9.7) y el endurecimiento de `crear_pedido`.
- Verificación de la edición: 325 pruebas automáticas aprobadas, `npm run lint` y `npm run build` sin errores; prueba real en Supabase: el pedido #0001 se editó, la tabla mostró el cambio y se conservó tras recargar (F5).
- Verificación de Marcar preparado: 431 pruebas automáticas aprobadas en 24 archivos, `npm run lint` y `npm run build` sin errores. Prueba real en Supabase con el pedido de prueba #0002 (Cancelar → pendiente; Confirmar → preparado sin recargar y sin botones Editar ni Marcar preparado; preparado tras F5; consulta directa: #0001 pendiente y #0002 preparado; segunda RPC → CF002 sin pedido; #0001 intacto). No se capturó evidencia visual del mensaje de éxito ni de que el foco llegue a él.
- Foco y accesibilidad de Marcar preparado cubiertos por pruebas automáticas (React Testing Library sobre jsdom) en `PedidosPage.preparado.foco.test.jsx` (19 pruebas):
  - el mensaje "Pedido #XXXX marcado como preparado." usa el folio real y recibe el foco tras el éxito, también después de una recarga;
  - el foco vuelve a "Marcar preparado" de la fila al cancelar o ante un error;
  - el foco no se roba si el empleado está en otro control o en el formulario;
  - al cambiar o cerrar la sesión no quedan mensajes de la cuenta anterior.
  Comportamientos conocidos que se conservan: con dos marcados simultáneos solo se ve el mensaje del último que termina; con el formulario abierto, el mensaje aparece detrás y "Pedido #XXXX registrado." lo reemplaza si se guarda un pedido. Decisión: conservar `role="status"` con foco programático, sin cambios de diseño.
- Pruebas manuales de Marcar preparado pendientes:
  - comprobación con NVDA y Chrome del posible anuncio duplicado del mensaje, que tiene `role="status"` y recibe el foco;
  - orden real de tabulación y recorrido completo solo con teclado (Tab, Enter, Escape) en un navegador, porque jsdom no reproduce el orden real;
  - comprobación visual del mensaje de éxito y de su foco en el navegador.
  Opcional: CF002 desde la interfaz con una segunda pestaña desactualizada; CF002 ya está verificado por RPC directa y en pruebas automáticas. #0002 queda como pedido de prueba; el marcado no es reversible desde la app.
- Verificación del filtro por estado: 587 pruebas automáticas aprobadas en 30 archivos (156 del filtro), `npm run lint` y `npm run build` sin errores. Confirmado por la usuaria en el navegador: Todos, Pendientes y Preparados filtran correctamente, las flechas cambian de filtro y el foco es visible. Excepción de ESLint aprobada en `usePedidos` (`react-hooks/set-state-in-effect`) para limpiar el filtro al cambiar de identidad.
- Pruebas manuales del filtro por estado pendientes: Safari (con una confirmación abierta, hacer clic en un filtro debe dejar el foco en la opción elegida) y NVDA con Chrome (anuncios al cambiar de filtro, del mensaje de lista vacía y del aviso, y posible doble anuncio al marcar el último pendiente). No confirmados explícitamente: una sola parada de Tab, selección con Espacio y contraste de la opción seleccionada.
- Verificación de la búsqueda: 804 pruebas automáticas aprobadas en 34 archivos (217 de la búsqueda), `npm run lint` y `npm run build` sin errores. Confirmado por la usuaria en el navegador: búsqueda por nombre y por folio, combinación con Todos, Pendientes y Preparados, botón "Limpiar búsqueda", Escape para limpiar y, con teclado, Tab hasta "Limpiar búsqueda" y Enter, que limpia y devuelve el foco al campo. El criterio 5.9 se actualizó: el filtro y la búsqueda siguen visibles durante las recargas (decisión I).
- Pruebas manuales de la búsqueda pendientes: lectores de pantalla (NVDA con Chrome: anuncio del número de resultados, mensaje con 0 resultados y avisos de pedido oculto) y Safari (Escape, botón nativo oculto y foco). No verificada: escritura con composición de caracteres.
- Verificación del filtro por zona: 885 pruebas automáticas aprobadas en 37 archivos (81 de la zona), `npm run lint` sin errores ni avisos y `npm run build` sin errores. Confirmado por la usuaria en el navegador: el selector aparece y filtra correctamente, "Todas las zonas" recupera los pedidos, la navegación con flechas funciona y el foco es visible. Una interrupción durante una prueba de mutación dejó una mutación temporal en `PedidosPage.jsx`; se restauró desde el respaldo, con el hash verificado, y no queda ninguna activa.
- Pruebas manuales del filtro por zona pendientes: NVDA con Chrome (nombre del selector, opciones y anuncio de resultados), Safari y la zona desaparecida en el navegador (opción "(sin pedidos)", cubierta por pruebas automáticas). Observación: la columna Zona muestra "Tienda" tanto para recoger en tienda como para una zona escrita "Tienda"; el selector sí las distingue.
- Pendientes fuera de las tareas: migración nueva para reproducir los privilegios reales de Supabase (requisito 9.7); `crearPedido` devuelve `ok: true` si la sesión cambia mientras guarda; `crear_pedido` (002) es menos estricta que `editar_pedido`; filtrar por día o paginar la lista; eliminar `SesionIniciada.jsx`, que ya no se usa; al implementar Realtime descartar el INSERT duplicado del pedido recién creado por id.
- Verificación de Realtime en la base (tarea 2.3): diagnósticos previos D1–D9 y P1–P3 y verificaciones V1–V5 correctos, ejecutados manualmente en Supabase. Estado real de permisos: `anon` no tiene privilegios de tabla ni SELECT por columna sobre `pedidos`, y no puede ejecutar `negocio_del_empleado()`. Esto corrige la nota anterior según la cual `anon` conservaba SELECT. El repositorio todavía no reproduce esos privilegios (requisito 9.7). Endurecimientos pendientes: migración de reproducibilidad de privilegios, `search_path = ''` en `negocio_del_empleado()` (hoy `public, pg_temp`) y endurecimiento de `crear_pedido`.
- Verificación de la tarea 4.1 (suscribirPedidos): 928 pruebas automáticas aprobadas en 38 archivos (43 del servicio Realtime), `npm run lint` sin errores ni avisos y `npm run build` sin errores. Pruebas de mutación detectadas: sin comprobación tras cancelar, sin comprobación de negocio_id, nombre de canal fijo y cancelar no idempotente. Falta la prueba con dos sesiones reales.
- Pruebas manuales de Realtime con dos sesiones (ejecutadas; resultados abajo): misma cuenta en Chrome (sesión A) y Edge (sesión B), decisión de la usuaria; sin cambios en Supabase, usuarios ni membresías. Pedidos de prueba con cliente "Prueba RT NN"; #0001 y #0002 no se modifican. Hallazgo documentado (resuelto con `signOut({ scope: 'local' })`, decisión de la usuaria): `cerrarSesion` llama a `supabase.auth.signOut()` sin opciones y supabase-js 2.119 usa por defecto el alcance global, que revoca la sesión del mismo usuario en todos los navegadores; con la misma cuenta en dos navegadores, cerrar sesión en uno termina también la otra sesión al renovar su token. Resuelto: `logout()` usa `signOut({ scope: 'local' })`.
- Resultado final de las pruebas manuales de Realtime (Chrome/Opera GX y Edge, misma cuenta): 9/9 pruebas principales aprobadas por la usuaria y 64/64 comprobaciones (incluye prueba 8, notificaciones de pedidos nuevos, 8/8, y prueba 9, cierre y reinicio de sesión, 8/8). Pedidos #0001 y #0002 sin modificar. Validaciones manuales pendientes (NO validadas): aislamiento entre negocios distintos y entre empleados con cuentas distintas; lectura efectiva con NVDA y Safari; agrupación de pedidos simultáneos (solo pruebas automáticas); agotamiento de reintentos de resincronización; cambio de sesión durante una operación en curso; edición concurrente con cambios remotos de datos; cierre de sesión local (`signOut({ scope: 'local' })`: validado después en el checkpoint 14, bloques A y B, 7/7 cada uno). Riesgos técnicos que siguen: sin versionado (`actualizado_en`), prueba automática inestable aplazada, requisito 9.7, `search_path` de `negocio_del_empleado`, endurecimiento de `crear_pedido` y columna Zona "Tienda". Historial: la prueba 1–7 aprobada por la usuaria (48 de 48 comprobaciones) y la prueba 8 mostró que el anuncio de pedidos nuevos solo existía para lectores de pantalla; se añadió el aviso visible (Requisito 10.6–10.10), verificado con 1011 de 1011 pruebas en 41 archivos, lint sin errores ni avisos y build sin errores; la prueba 8 se repitió con Prueba RT 07 (folio #0010, creada desde Edge, aviso visible y región ARIA con el mismo texto, sin duplicados) y la prueba 9 de cierre de sesión se aprobó. Mejora pendiente, no implementada por decisión de la usuaria: anunciar los pedidos recuperados por resincronización tras una desconexión.
- Detección complementaria de desconexión por el navegador (Requisito 10.11 y 10.12): diagnóstico: en la revisión manual con "Offline" de DevTools el aviso tardó o no apareció (Opera GX y Edge, 60 s), porque dependía solo del latido del canal (cada 25 s); la causa exacta del retraso no se confirmó. Corrección: `usePedidos` combina el canal con `navigator.onLine` y los eventos `offline`/`online` (aviso inmediato, sin consultas ni reintentos sin red, recuperada solo con canal conectado, red y resincronización correcta), con limpieza de listeners; `pedidosService.js` y las dependencias no cambian. Verificación: 1027 de 1027 pruebas en 41 archivos (13 nuevas: 11 del hook y 2 de la página), lint sin errores ni avisos, build sin errores y 5 mutaciones focalizadas detectadas, con restauración verificada por hash. Validación manual confirmada por la usuaria en el checkpoint 14: 7 pruebas, 63/63 comprobaciones (detección inmediata 5/5, espera sin red 5/5, recuperación 7/7, cambios rápidos 7/7, Opera GX 10/10, Edge 10/10, desconexión real de Wi-Fi 9/9, independencia entre sesiones 10/10). `navigator.onLine === true` no garantiza Internet (lo cubre el latido); la independencia entre sesiones no demuestra el aislamiento de datos entre negocios; la ausencia de solicitudes HTTP sin red se comprobó con Fetch/XHR en DevTools; las resincronizaciones concurrentes están respaldadas solo por pruebas automatizadas; Safari y móviles quedan para la etapa de compatibilidad. Se conservan todos los riesgos anteriores.

- Incidencia de traducción automática del navegador: causa probable, el traductor sustituye los nodos de texto por `<font>` y React falla (`NotFoundError`) al insertar o quitar el `✓` junto al texto suelto de la etiqueta (issue 11538 de React). Corrección preventiva: `lang="es"`, `translate="no"`, meta `google` `notranslate`, título `CarniFlow` y etiqueta en `<span>` estable (criterio 3.5). Verificación: 1029 de 1029 pruebas en 43 archivos (2 nuevas: resistencia del filtro y `index.html`), lint sin errores ni avisos, build sin errores y mutación detectada (volver al texto suelto), con restauración verificada por hash. Validación manual confirmada por la usuaria en el checkpoint 14: Chrome normal 9/9, Microsoft Edge 9/9 y Opera GX 9/9 (3/3 pruebas, 27/27 comprobaciones); filtros con ratón y teclado, indicador de selección conservado, sin pantallas en blanco ni errores de consola. No se reprodujo la incidencia original de Chrome en las condiciones probadas. No protege contra cualquier modificación externa del DOM; en Opera GX no se confirmó un traductor integrado (solo se comprobó que los filtros funcionaron sin errores).

- Revisión manual de estilos (checkpoint 14, bloque C), confirmada por la usuaria: 7/7 secciones y 16/16 comprobaciones, sin incidencias nuevas (C1 paleta y coherencia 3/3, C2 lista y estados 3/3, C3 filtros y búsqueda 2/2, C4 foco visible con teclado 2/2, C5 avisos y mensajes 3/3, C6 formularios y errores 2/2, C7 legibilidad al 200 % de zoom 1/1). Limitaciones: revisión visual sin medir valores hexadecimales ni contraste; C1 respaldado con capturas (la de inicio de sesión, de Opera GX); no es una auditoría completa de accesibilidad ni una certificación WCAG; NVDA, Safari y el aislamiento real entre negocios siguen pendientes. Total manual del checkpoint 14 tras este bloque: 120/120 (el bloque D se validó después). Se conservan todas las limitaciones y riesgos anteriores.

- Desbordamiento horizontal en móvil (bloque D): corregido con `relative` en el contenedor de PedidosTable (259 px de desbordamiento en Preparados a 390 px); validación manual completada (bloque D 19/19; regresión 27/27); el pie del formulario a 320 px no se cortó, por lo que no se necesita `flex-wrap`.
- Cierre del checkpoint 14: validado manualmente por la usuaria, 139/139 comprobaciones distintas (A 7 + B 7 + conectividad 63 + traducción 27 + C 16 + D 19), más la regresión del bloque D (27/27) aparte, sin sumar. Automatizadas: 1031/1031 pruebas en 43 archivos, lint sin errores ni avisos, build sin errores. Limitaciones: pruebas responsivas por emulación en Chrome, no en dispositivos físicos; en la regresión D6 no se confirmaron individualmente los avisos remotos y de confirmación; posible inestabilidad de `PedidosPage.zona.test.jsx` (un fallo aislado `norte (sin pedidos)` frente a `Norte (sin pedidos)`, no reproducido); `max-w-xs` no limita el ancho de la columna Productos; no se declara conformidad WCAG completa; NVDA, Safari y el aislamiento real entre negocios siguen pendientes (el aislamiento es obligatorio antes del despliegue). Se conservan las opcionales aplazadas y abiertas (4.4, 6.7, 6.9, 6.10, 8.4, 8.5, 10.4 y 10.5) y todos los riesgos técnicos.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "3.1"] },
    { "id": 1, "tasks": ["3.2"] },
    { "id": 2, "tasks": ["4.1", "5.1"] },
    { "id": 3, "tasks": ["4.2", "4.3", "4.4", "5.2", "5.3"] },
    { "id": 4, "tasks": ["5.4", "6.1"] },
    { "id": 5, "tasks": ["6.2", "6.3"] },
    { "id": 6, "tasks": ["6.4", "6.5"] },
    { "id": 7, "tasks": ["6.6", "6.7", "6.8", "6.9", "6.10", "6.11", "7.1", "7.2", "7.3"] },
    { "id": 8, "tasks": ["8.1"] },
    { "id": 9, "tasks": ["8.2", "10.1", "11.1"] },
    { "id": 10, "tasks": ["8.3", "8.4", "8.5", "8.6", "8.7", "8.8", "10.2"] },
    { "id": 11, "tasks": ["10.3", "10.4", "10.5", "12.1"] },
    { "id": 12, "tasks": ["12.2", "12.3"] },
    { "id": 13, "tasks": ["13.1"] }
  ]
}
```
