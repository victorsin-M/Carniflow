# Tarea 4.6: pruebas manuales de concurrencia por la API real (RPC)

Procedimiento manual con dos pruebas de solicitudes simultáneas: (C2) dos
reactivaciones con el mismo nombre normalizado y (C3) dos cambios de precio sobre
el mismo producto. Se ejecuta después de la tarea 4.5 (aprobada) y reutiliza el
negocio de prueba "ZZ Prueba A" y su Administrador A. Las convenciones de los
bloques son las de `supabase/pruebas/4_5_pruebas_rest.md`.

**No ejecutar sin autorización expresa de la usuaria.** Este documento no se ha
ejecutado. No contiene valores reales: no hay correos, tokens, claves ni UUID.
Los identificadores se leen en tiempo de ejecución y nunca se imprimen.

## Orden de ejecución

1. Bloque C1 (preparación, secuencial): crea dos productos `ZZ Carrera`, ambos inactivos.
2. Bloque C2 (carrera de reactivación): dos solicitudes simultáneas.
3. Bloque C3 (carrera de precios): dos solicitudes simultáneas.
4. Consulta SQL final de solo lectura (SQL Editor, propietario).

El orden es obligatorio. **Ante cualquier fallo, detenerse y no ejecutar el
siguiente bloque.** No hay reintentos automáticos. Un bloque detenido no se
repite sin antes verificar la base con la consulta SQL final: los bloques C1, C2 y
C3 escriben datos persistentes, y repetirlos sin entender el estado puede duplicar
productos o cambiar precios dos veces.

## Estado de partida (resultado aprobado de la tarea 4.5)

| Elemento | Valor |
|---|---|
| Negocio "ZZ Prueba A" | 1 categoría (`ZZ Prueba Categoria`), 1 producto (`ZZ Prueba Producto 1`, activo, `50.00`, con esa categoría), 1 registro de precio |
| Negocio real | sin productos, categorías ni registros de precio |
| Totales | 2 negocios, 3 membresías (2 administradores, 1 empleado), 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` |

Cada bloque valida el estado que necesita antes de escribir y se detiene sin
escribir si no coincide.

## Actor y protecciones

Un solo actor: **Administrador A**, en su perfil de navegador, con la app abierta
en la pestaña (mismo origen). Los bloques se pegan en la consola de DevTools de
esa pestaña. Si el navegador pide escribir `allow pasting`, hacerlo solo con los
bloques de este documento.

Protecciones, idénticas a las del Bloque 1 de la tarea 4.5:

- La URL debe ser exactamente `https://<ref>.supabase.co`, con `<ref>` tomado del
  nombre de la clave `sb-<ref>-auth-token` de `localStorage`. Si no coincide, el
  bloque se detiene antes de cualquier solicitud.
- Solo clave `anon`: se rechaza `sb_secret_`, un JWT con `role` distinto de `anon` o
  con `ref` de otro proyecto.
- Cada `fetch` usa `redirect: 'error'` y `credentials: 'omit'`, y comprueba el
  origen del destino antes de enviarse.
- Tiempo máximo de 15 segundos por solicitud (`AbortController`).
- El JWT debe tener `role` `authenticated`, `sub` con formato UUID y `exp` a más de
  60 segundos.
- Antes de cualquier escritura, el bloque pide con `prompt()` el UUID del negocio
  "ZZ Prueba A" (Parte 3.b de `supabase/pruebas/4_5_crear_datos_prueba.sql`), lo
  valida y lo compara exactamente con el `negocio_id` de la membresía. Además exige
  rol `administrador` y nombre del negocio `ZZ Prueba A`.
- No se imprimen tokens, claves, correos, UUID ni cuerpos de respuesta. La tabla
  `console.table(resultados)` se muestra en `finally`.
- El access token (JWT) sigue siendo válido hasta su `exp` aunque se cierre la
  sesión de la app. No compartirlo ni copiarlo, y cerrar la pestaña al terminar.

**Sin paso de identificadores entre bloques.** Cada bloque localiza los productos
por lectura REST dentro del negocio A, sin imprimir ids: C2 por
`nombre_normalizado = 'zz carrera'` y C3 por `nombre = 'ZZ Prueba Producto 1'`.

**Excepción a la regla de solicitudes secuenciales.** En 4_5 todas las solicitudes
son secuenciales. Aquí C1 sigue siendo secuencial, pero C2 y C3 lanzan exactamente
**dos solicitudes concurrentes** (las dos escrituras de la carrera) con
`Promise.all` tras una barrera común: ambas promesas se crean en el mismo tick, sin
`await` intermedio. Es la única excepción. Las lecturas y validaciones siguen siendo
secuenciales.

## Contratos confirmados en `006_catalogo.sql`

Los resultados esperados salen de estas definiciones.

| Tema | Lo que hace 006 |
|---|---|
| `crear_producto(p_nombre, p_unidad_venta, p_precio, p_categoria_id, p_descripcion, p_sku)` | Guarda `btrim(p_nombre)`: recorta solo los extremos y **conserva los espacios internos**. `'  zz   CARRERA '` queda guardado como `'zz   CARRERA'`. Crea el producto activo y su registro de precio inicial (`precio_anterior` nulo) en la misma transacción. Un nombre duplicado entre activos da `CF106` |
| `productos.nombre_normalizado` | Columna generada `normalizar_texto_catalogo(nombre)`: minúsculas, sin tildes, espacios exteriores eliminados e interiores reducidos a uno. Tanto `ZZ Carrera` como `  zz   CARRERA ` dan `'zz carrera'`. `authenticated` tiene `SELECT` de tabla completa, sin privilegios por columna, así que puede leerla por REST (el administrador ve activos e inactivos) |
| `cambiar_estado_producto(p_producto_id, p_estado)` | Bloquea **solo la fila del producto** con `FOR UPDATE`. Si ya tiene el estado pedido, devuelve la fila sin tocarla. Al reactivar: `CF114` si el precio es 0; **comprobación previa** (`EXISTS` de otro producto activo del negocio con el mismo `nombre_normalizado`) que da `CF107`; después el `UPDATE`, con un bloque `EXCEPTION` que atrapa `unique_violation` y, si la restricción es `idx_productos_nombre_unico_activo`, **la traduce a `CF107`**. Cualquier otra restricción se relanza cruda |
| Carrera de reactivación | Las dos filas son distintas, así que `FOR UPDATE` no las serializa. En READ COMMITTED, si ambas transacciones están activas a la vez, ninguna ve a la otra en la comprobación previa. Ambas llegan al `UPDATE`: la primera completa y la segunda espera en el índice único parcial `idx_productos_nombre_unico_activo` hasta que la primera confirma, y entonces recibe `unique_violation`, que la función traduce a `CF107`. Si las transacciones no se solapan, la segunda ve a la primera en la comprobación previa y recibe `CF107` por esa vía. **En ambos casos el perdedor recibe HTTP 400 con `CF107`.** |
| `23505` crudo | Con 006 no se espera: `unique_violation` del índice de nombre siempre se traduce. Si el perdedor recibiera HTTP 409 con `23505` sería una desviación: la función no tradujo la violación (por ejemplo, otro nombre de restricción). Los datos seguirían protegidos por el índice (nunca dos activos), pero el contrato de la función estaría incumplido. Los bloques lo tratan como resultado inesperado y se detienen |
| Registros de precio | `cambiar_estado_producto` solo hace `UPDATE productos`. **No crea `registros_precio`**, ni al activar ni al desactivar. Solo `crear_producto` y `cambiar_precio_producto` los crean |
| `cambiar_precio_producto(p_producto_id, p_precio_nuevo, p_motivo)` | Valida rol y formato (`^[0-9]{1,8}(\.[0-9]{1,2})?$`, mayor que 0), y bloquea la fila con `FOR UPDATE`. Rechaza `CF117` si el producto está inactivo y `CF115` si el precio nuevo es igual al vigente. Después toma `clock_timestamp()`, actualiza `precio_vigente` e inserta el registro con `precio_anterior` = precio vigente leído **tras el bloqueo**. Devuelve la fila de `productos` (`precio_vigente` numérico, p. ej. `61`) |
| Carrera de precios | El `FOR UPDATE` sobre la misma fila serializa las dos llamadas. La segunda espera, y al obtener el bloqueo lee el precio ya cambiado por la primera (READ COMMITTED vuelve a evaluar la fila bloqueada). Los precios `61.00`, `62.00` y `50.00` son distintos entre sí, así que no hay `CF115` en ningún orden. Resultado: ambas 200, cadena `50.00 -> a -> b` con `secuencia` creciente |
| `historial_precios_producto(p_producto_id)` | Solo administrador del negocio. Devuelve precios como texto, ordenados por `secuencia` descendente (más reciente primero). La `secuencia` es una identidad: crece, pero puede tener huecos; las comprobaciones usan el orden, no valores contiguos |

Errores `CFxxx` (`RAISE ... ERRCODE`) llegan por PostgREST como HTTP 400 con
`code` = `CFxxx`.

## Datos persistentes resultantes

Todo se crea con las funciones reales como Administrador A, nunca con SQL directo.
Al terminar quedan, todos en "ZZ Prueba A":

| Elemento | Cantidad | Detalle |
|---|---|---|
| Categorías | 1 | `ZZ Prueba Categoria` |
| Productos | 3 | `ZZ Prueba Producto 1` (activo), un `ZZ Carrera` activo y otro inactivo (cuál de los dos queda activo lo decide la carrera) |
| Registros de precio | 5 | 3 altas (una por producto) + 2 cambios de precio de C3 |

El historial es inmutable y su clave foránea no tiene cascada, por lo que estos
datos persisten y **el negocio de prueba no podrá eliminarse**. Después de esta
tarea se ejecuta `supabase/pruebas/4_5_limpieza.sql` (desactiva productos y elimina
membresías). No se crea nada en el negocio real.

## Qué prueba y qué no

**(a) Dos solicitudes concurrentes del mismo usuario con el mismo JWT.** Es lo que
prueban C2 y C3: dos llamadas RPC lanzadas a la vez desde una misma pestaña. En
el servidor son dos transacciones independientes de PostgREST con el mismo `sub`.
Si PostgreSQL las ejecuta de forma simultánea, ejercitan el bloqueo de fila
(C3) y el índice único parcial (C2).

**(b) Dos sesiones autenticadas independientes** (dos inicios de sesión distintos,
cada uno con su propio JWT). Es lo que nombra la tarea 4.6. **No queda probada con
este procedimiento.** Con un mismo JWT y un mismo usuario, la ruta de
autorización es la misma para las dos solicitudes. Las funciones no dependen de la
sesión, solo de `auth.uid()` y de la membresía, así que se espera el mismo
comportamiento, pero esa inferencia no es evidencia. **La tarea 4.6 no debe darse
por cumplida en ese punto sin una decisión de la usuaria**: aceptar (a) como
suficiente, o ejecutar una variante con dos perfiles de navegador con sesiones
propias. Esa variante no se incluye aquí porque añadiría datos persistentes
(otra cuenta o más productos) y su sincronización por hora es menos precisa que
una barrera en una sola pestaña.

**Qué demuestra y qué no la medición de tiempos.** Cada solicitud registra
`inicio_ms` y `fin_ms` (`performance.now()` relativo al arranque de la barrera) y,
si el navegador la expone, la cabecera `Date` del servidor (resolución de 1 segundo;
en una llamada entre orígenes suele no estar expuesta y la tabla muestra
`no expuesta`). El bloque calcula si los intervalos del cliente `[inicio, fin]` se
solapan. **Ese solapamiento no demuestra que las transacciones se solaparan en
PostgreSQL**: la red, HTTP/2, PostgREST y el pool de conexiones pueden serializar
las solicitudes, y el intervalo del cliente incluye tiempos fuera de la base. Lo
inverso también es cierto: intervalos sin solape en el cliente indican que no hubo
simultaneidad real en la red, pero no prueban lo contrario en la base.

- Sí prueba: el resultado es correcto bajo el intento de concurrencia. En C2,
  exactamente una reactivación tiene éxito, la otra recibe `CF107` y nunca hay dos
  productos activos con el mismo nombre normalizado. En C3, ambos cambios se
  registran, la cadena de precios no se rompe y el precio vigente es el del último
  registro (sin actualización perdida). El resultado correcto se exige igual si
  hubo solapamiento o no.
- Solo con solapamiento real en la base esos resultados demuestran los
  mecanismos de bloqueo. Esa evidencia no la entrega este procedimiento: haría falta
  observar la base (por ejemplo, esperas de bloqueo en el servidor), que está fuera
  del alcance de estos bloques. Un solapamiento en el cliente más el resultado
  correcto es un indicio razonable, no una prueba.
- C2 no distingue qué vía produjo el `CF107` (comprobación previa o violación del
  índice traducida): el mensaje y el código son los mismos, y el cliente no puede
  saberlo.
- No repetir la carrera para "conseguir" solapamiento: C2 consume su estado inicial
  (queda un producto activo) y cada repetición añadiría datos persistentes.

## Bloque C1. Preparación (secuencial)

Sesión: Administrador A. Crea 2 productos persistentes (y 2 registros de precio de
alta). Todas las solicitudes son secuenciales.

Antes de escribir, valida: A tiene exactamente 1 producto (`ZZ Prueba Producto 1`,
activo, `50.00`), 1 categoría y 1 registro de precio, y ningún producto con el nombre
normalizado `zz carrera`. Si no coincide, se detiene sin escribir.

Si una escritura falla o queda incierta (`sin respuesta`), detener y no repetir el
bloque. Verificar con la consulta SQL final qué se creó. Si quedó un producto
`ZZ Carrera` activo, revisarlo con la SQL y avisar.

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1 | `GET empleados_negocios` (propia) | 200, 1 fila, rol `administrador`, `negocio_id` igual al UUID pedido |
| 0.2 | `GET negocios` | 200, 1 fila, nombre `ZZ Prueba A` |
| 0.3 | `GET productos` de A | 200, 1 fila: `ZZ Prueba Producto 1`, activo, `'50.00'` |
| 0.4, 0.5 | `GET categorias`, `GET registros_precio` de A | 200, 1 fila cada una |
| 0.6 | `GET productos` con `nombre_normalizado=eq.zz carrera` | 200, 0 filas |
| 1.1 | `POST rpc/crear_producto` (`ZZ Carrera`, `pieza`, `'10.00'`) | 200, objeto con `id` |
| 1.2 | `POST rpc/cambiar_estado_producto` (`inactivo`) | 200, `estado` `inactivo` |
| 1.3 | `POST rpc/crear_producto` (`'  zz   CARRERA '`, `pieza`, `'10.00'`) | 200, objeto con `id`. Es posible porque el primero ya está inactivo (el nombre solo es único entre activos) |
| 1.4 | `POST rpc/cambiar_estado_producto` (`inactivo`) | 200, `estado` `inactivo` |
| 1.5 | `GET productos` por `nombre_normalizado=eq.zz carrera` | 200, 2 filas, ambas `inactivo`, ids iguales a los creados, nombres guardados `ZZ Carrera` y `zz   CARRERA` |
| 1.6 | Comprobación local | 0 productos activos con ese nombre normalizado |
| 1.7 | `GET productos` de A | 200, 3 filas |
| 1.8 | `GET registros_precio` de A | 200, 3 filas (las RPC de estado no crean registros) |

```js
(async () => {
  const ACTOR = 'Administrador A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';
  let t0 = performance.now();
  let escribio = false;

  const fallo = (mensaje) => {
    const e = new Error(mensaje);
    e.propio = true;
    return e;
  };

  const claims = (jwt) => {
    try {
      const parte = String(jwt).split('.')[1];
      const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    } catch {
      throw fallo('No se pudo leer un JWT (formato inválido).');
    }
  };

  const iniciar = () => {
    const claves = Object.keys(localStorage).filter(
      (k) => k.startsWith('sb-') && k.endsWith('-auth-token'),
    );
    if (claves.length !== 1) {
      throw fallo('Se esperaba 1 sesión de la app en localStorage y hay ' + claves.length + '.');
    }
    // supabase-js guarda la sesión en sb-<ref>-auth-token, con <ref> = primer
    // segmento del host de la URL del proyecto (sin storageKey personalizado).
    ref = claves[0].slice(3, -'-auth-token'.length);
    if (!/^[a-z0-9]{20}$/.test(ref)) {
      throw fallo('La clave de sesión no contiene un identificador de proyecto válido.');
    }
    try {
      const sesion = JSON.parse(localStorage.getItem(claves[0]));
      token = String(sesion?.access_token ?? sesion?.currentSession?.access_token ?? '');
    } catch {
      throw fallo('La sesión guardada no se pudo leer.');
    }
    const c = claims(token);
    if (c.role !== 'authenticated') throw fallo('El JWT no tiene role authenticated.');
    if (!UUID_RE.test(String(c.sub))) throw fallo('El JWT no tiene sub con formato UUID.');
    if (!(Number(c.exp) * 1000 > Date.now() + 60000)) {
      throw fallo('El JWT venció o vence en menos de 1 minuto: recarga la app e inicia sesión de nuevo.');
    }
    url = String(prompt('URL del proyecto (https://<ref>.supabase.co):') || '')
      .trim()
      .replace(/\/+$/, '');
    anon = String(prompt('Clave pública anon (nunca service_role):') || '').trim();
    if (url !== 'https://' + ref + '.supabase.co') {
      throw fallo('La URL escrita no corresponde al proyecto de la sesión de esta pestaña. No se envió nada.');
    }
    if (!anon || anon.startsWith('sb_secret_')) throw fallo('Clave anon ausente o secreta.');
    if (anon.split('.').length === 3) {
      const ca = claims(anon);
      if (ca.role !== 'anon') throw fallo('La clave escrita no es la clave anon.');
      if (ca.ref !== undefined && ca.ref !== ref) {
        throw fallo('La clave anon no corresponde al proyecto de la sesión de esta pestaña.');
      }
    }
  };

  const llamar = async (metodo, ruta, cuerpo, representacion, tiempos) => {
    const cabeceras = { apikey: anon, Authorization: 'Bearer ' + token };
    const init = { method: metodo, headers: cabeceras, redirect: 'error', credentials: 'omit' };
    if (cuerpo !== undefined) {
      cabeceras['Content-Type'] = 'application/json';
      init.body = JSON.stringify(cuerpo);
    }
    if (representacion) cabeceras.Prefer = 'return=representation';
    const destino = url + '/rest/v1/' + ruta;
    if (new URL(destino).origin !== 'https://' + ref + '.supabase.co') {
      throw fallo('El destino de la solicitud no corresponde al proyecto de la sesión. No se envió nada.');
    }
    const sinRespuesta = () => {
      const e = fallo(
        metodo !== 'GET'
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque C1 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    if (metodo !== 'GET') escribio = true;
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
    if (tiempos) tiempos.inicio = performance.now() - t0;
    let resp;
    let texto;
    try {
      try {
        resp = await fetch(destino, init);
      } catch {
        throw sinRespuesta();
      }
      try {
        texto = await resp.text();
      } catch {
        throw sinRespuesta();
      }
    } finally {
      clearTimeout(temporizador);
      if (tiempos) tiempos.fin = performance.now() - t0;
    }
    let datos = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = null;
    }
    const objeto = datos !== null && typeof datos === 'object' && !Array.isArray(datos);
    return {
      http: resp.status,
      code: objeto && typeof datos.code === 'string' ? datos.code : null,
      message: objeto ? (datos.message ?? null) : null,
      details: objeto ? (datos.details ?? null) : null,
      hint: objeto ? (datos.hint ?? null) : null,
      fecha: resp.headers.get('Date'),
      filas: Array.isArray(datos) ? datos.length : resp.ok && objeto ? 1 : null,
      datos,
    };
  };

  const paso = async (caso, llamada, hacer, validar) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: 'no' };
    resultados.push(fila);
    let res;
    try {
      res = await hacer();
    } catch (e) {
      if (e && e.sinRespuesta) fila.http = 'sin respuesta';
      else if (!(e && e.propio)) fila.http = 'error de red';
      throw e;
    }
    fila.http = res.http;
    fila.code = res.code ?? 'n/a';
    fila.filas = res.filas ?? '-';
    if (!validar(res)) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
    fila.conforme = 'sí';
    return res;
  };

  const verificar = (caso, llamada, condicion) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: condicion ? 'sí' : 'no' };
    resultados.push(fila);
    if (!condicion) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
  };

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const uno = (d) => (Array.isArray(d) ? d[0] : d);
  const CARRERA = 'nombre_normalizado=eq.' + encodeURIComponent('zz carrera');

  try {
    iniciar();

    // Antes de cualquier escritura: el negocio debe ser el de prueba.
    const esperado = String(
      prompt('UUID del negocio ZZ Prueba A, obtenido en la Parte 3.b de 4_5_crear_datos_prueba.sql:') || '',
    )
      .trim()
      .toLowerCase();
    if (!UUID_RE.test(esperado)) throw fallo('El UUID del negocio de prueba no tiene formato UUID.');

    const miembro = await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) =>
        lista(1)(r) &&
        String(r.datos[0].negocio_id).toLowerCase() === esperado &&
        r.datos[0].rol === 'administrador',
    );
    const N = miembro.datos[0].negocio_id;

    await paso(
      '0.2',
      'GET negocios (nombre ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba A',
    );
    await paso(
      '0.3',
      'GET productos (A: solo ZZ Prueba Producto 1 activo 50.00)',
      () => llamar('GET', 'productos?select=id,nombre,estado,precio:precio_vigente::text&negocio_id=eq.' + N),
      (r) =>
        lista(1)(r) &&
        r.datos[0].nombre === 'ZZ Prueba Producto 1' &&
        r.datos[0].estado === 'activo' &&
        r.datos[0].precio === '50.00',
    );
    await paso('0.4', 'GET categorias (A: 1)', () => llamar('GET', 'categorias?select=id&negocio_id=eq.' + N), lista(1));
    await paso('0.5', 'GET registros_precio (A: 1)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(1));
    await paso(
      '0.6',
      'GET productos (A: 0 con nombre normalizado de carrera)',
      () => llamar('GET', 'productos?select=id&negocio_id=eq.' + N + '&' + CARRERA),
      lista(0),
    );

    const crear1 = await paso(
      '1.1',
      'POST rpc/crear_producto (ZZ Carrera)',
      () => llamar('POST', 'rpc/crear_producto', { p_nombre: 'ZZ Carrera', p_unidad_venta: 'pieza', p_precio: '10.00' }),
      (r) => r.http === 200 && UUID_RE.test(String(uno(r.datos)?.id)),
    );
    const id1 = uno(crear1.datos).id;

    await paso(
      '1.2',
      'POST rpc/cambiar_estado_producto (inactivo)',
      () => llamar('POST', 'rpc/cambiar_estado_producto', { p_producto_id: id1, p_estado: 'inactivo' }),
      (r) => r.http === 200 && uno(r.datos)?.id === id1 && uno(r.datos)?.estado === 'inactivo',
    );

    const crear2 = await paso(
      '1.3',
      'POST rpc/crear_producto (nombre con espacios y mayúsculas)',
      () => llamar('POST', 'rpc/crear_producto', { p_nombre: '  zz   CARRERA ', p_unidad_venta: 'pieza', p_precio: '10.00' }),
      (r) => r.http === 200 && UUID_RE.test(String(uno(r.datos)?.id)),
    );
    const id2 = uno(crear2.datos).id;

    await paso(
      '1.4',
      'POST rpc/cambiar_estado_producto (inactivo)',
      () => llamar('POST', 'rpc/cambiar_estado_producto', { p_producto_id: id2, p_estado: 'inactivo' }),
      (r) => r.http === 200 && uno(r.datos)?.id === id2 && uno(r.datos)?.estado === 'inactivo',
    );

    const rel = await paso(
      '1.5',
      'GET productos (A: 2 de carrera, inactivos)',
      () => llamar('GET', 'productos?select=id,nombre,estado&negocio_id=eq.' + N + '&' + CARRERA),
      (r) =>
        lista(2)(r) &&
        r.datos.every((f) => f.estado === 'inactivo') &&
        r.datos.map((f) => f.id).sort().join() === [id1, id2].sort().join() &&
        r.datos.map((f) => f.nombre).sort().join('|') === ['ZZ Carrera', 'zz   CARRERA'].sort().join('|'),
    );
    verificar('1.6', 'Comprobación local: 0 activos con nombre de carrera', rel.datos.filter((f) => f.estado === 'activo').length === 0);
    await paso('1.7', 'GET productos (A: 3)', () => llamar('GET', 'productos?select=id&negocio_id=eq.' + N), lista(3));
    await paso('1.8', 'GET registros_precio (A: 3)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(3));
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
    if (escribio) {
      console.error('Ya se enviaron escrituras: no repitas este bloque ni ninguna escritura. Ejecuta la consulta SQL final y avisa. Si quedó un ZZ Carrera activo, revísalo con la SQL.');
    }
  } finally {
    console.table(resultados);
  }
})();
```

Si el Bloque C1 termina sin error, la tabla tiene 14 filas, todas con `conforme` =
`sí`. No continuar si falta alguna fila o alguna dice `no`.

## Bloque C2. Carrera de reactivación

Sesión: Administrador A. Dos solicitudes `cambiar_estado_producto(..., 'activo')`
simultáneas, una por cada producto `ZZ Carrera`. Ambas tienen el mismo nombre
normalizado, así que solo una puede quedar activa.

Antes de escribir, valida el estado de partida: exactamente 2 productos de carrera,
ambos inactivos, 0 activos, y 3 productos en A. Si no coincide, se detiene sin
escribir. Si alguna de las dos solicitudes queda sin respuesta, el resultado es
incierto: no reintentar y verificar con la SQL final.

Cada solicitud de la carrera registra HTTP, `code`, `inicio_ms`, `fin_ms` y la
cabecera `Date` del servidor si el navegador la expone. La fila 2.3 indica si los
intervalos del cliente se solapan. **Ese dato no demuestra que las transacciones se
solaparan en PostgreSQL** (ver "Qué prueba y qué no"): el resultado correcto se
exige igual con o sin solapamiento.

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1, 0.2 | Membresía y negocio | Igual que en C1 |
| 0.3 | `GET productos` por `nombre_normalizado=eq.zz carrera` | 200, 2 filas, ambas `inactivo` |
| 0.4 | Comprobación local | 0 activos |
| 0.5 | `GET productos` de A | 200, 3 filas |
| 2.1, 2.2 | `POST rpc/cambiar_estado_producto` (`activo`), simultáneas | Exactamente una responde 200 con `estado` `activo` y la otra HTTP 400 con `CF107`. Cuál gana no importa. Un `23505` o cualquier otro código es resultado inesperado |
| 2.3 | Solapamiento de intervalos del cliente | Informativo (`conforme` `sí`): indica `sí` o `no` |
| 2.4 | `GET productos` por nombre normalizado | 200, 2 filas |
| 2.5, 2.6 | Comprobación local | 1 activo y 1 inactivo |
| 2.7 | `GET registros_precio` de A | 200, 3 filas (sin cambios: activar no crea registros) |

```js
(async () => {
  const ACTOR = 'Administrador A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';
  let t0 = performance.now();
  let escribio = false;

  const fallo = (mensaje) => {
    const e = new Error(mensaje);
    e.propio = true;
    return e;
  };

  const claims = (jwt) => {
    try {
      const parte = String(jwt).split('.')[1];
      const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    } catch {
      throw fallo('No se pudo leer un JWT (formato inválido).');
    }
  };

  const iniciar = () => {
    const claves = Object.keys(localStorage).filter(
      (k) => k.startsWith('sb-') && k.endsWith('-auth-token'),
    );
    if (claves.length !== 1) {
      throw fallo('Se esperaba 1 sesión de la app en localStorage y hay ' + claves.length + '.');
    }
    // supabase-js guarda la sesión en sb-<ref>-auth-token, con <ref> = primer
    // segmento del host de la URL del proyecto (sin storageKey personalizado).
    ref = claves[0].slice(3, -'-auth-token'.length);
    if (!/^[a-z0-9]{20}$/.test(ref)) {
      throw fallo('La clave de sesión no contiene un identificador de proyecto válido.');
    }
    try {
      const sesion = JSON.parse(localStorage.getItem(claves[0]));
      token = String(sesion?.access_token ?? sesion?.currentSession?.access_token ?? '');
    } catch {
      throw fallo('La sesión guardada no se pudo leer.');
    }
    const c = claims(token);
    if (c.role !== 'authenticated') throw fallo('El JWT no tiene role authenticated.');
    if (!UUID_RE.test(String(c.sub))) throw fallo('El JWT no tiene sub con formato UUID.');
    if (!(Number(c.exp) * 1000 > Date.now() + 60000)) {
      throw fallo('El JWT venció o vence en menos de 1 minuto: recarga la app e inicia sesión de nuevo.');
    }
    url = String(prompt('URL del proyecto (https://<ref>.supabase.co):') || '')
      .trim()
      .replace(/\/+$/, '');
    anon = String(prompt('Clave pública anon (nunca service_role):') || '').trim();
    if (url !== 'https://' + ref + '.supabase.co') {
      throw fallo('La URL escrita no corresponde al proyecto de la sesión de esta pestaña. No se envió nada.');
    }
    if (!anon || anon.startsWith('sb_secret_')) throw fallo('Clave anon ausente o secreta.');
    if (anon.split('.').length === 3) {
      const ca = claims(anon);
      if (ca.role !== 'anon') throw fallo('La clave escrita no es la clave anon.');
      if (ca.ref !== undefined && ca.ref !== ref) {
        throw fallo('La clave anon no corresponde al proyecto de la sesión de esta pestaña.');
      }
    }
  };

  const llamar = async (metodo, ruta, cuerpo, representacion, tiempos) => {
    const cabeceras = { apikey: anon, Authorization: 'Bearer ' + token };
    const init = { method: metodo, headers: cabeceras, redirect: 'error', credentials: 'omit' };
    if (cuerpo !== undefined) {
      cabeceras['Content-Type'] = 'application/json';
      init.body = JSON.stringify(cuerpo);
    }
    if (representacion) cabeceras.Prefer = 'return=representation';
    const destino = url + '/rest/v1/' + ruta;
    if (new URL(destino).origin !== 'https://' + ref + '.supabase.co') {
      throw fallo('El destino de la solicitud no corresponde al proyecto de la sesión. No se envió nada.');
    }
    const sinRespuesta = () => {
      const e = fallo(
        metodo !== 'GET'
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque C2 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    if (metodo !== 'GET') escribio = true;
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
    if (tiempos) tiempos.inicio = performance.now() - t0;
    let resp;
    let texto;
    try {
      try {
        resp = await fetch(destino, init);
      } catch {
        throw sinRespuesta();
      }
      try {
        texto = await resp.text();
      } catch {
        throw sinRespuesta();
      }
    } finally {
      clearTimeout(temporizador);
      if (tiempos) tiempos.fin = performance.now() - t0;
    }
    let datos = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = null;
    }
    const objeto = datos !== null && typeof datos === 'object' && !Array.isArray(datos);
    return {
      http: resp.status,
      code: objeto && typeof datos.code === 'string' ? datos.code : null,
      message: objeto ? (datos.message ?? null) : null,
      details: objeto ? (datos.details ?? null) : null,
      hint: objeto ? (datos.hint ?? null) : null,
      fecha: resp.headers.get('Date'),
      filas: Array.isArray(datos) ? datos.length : resp.ok && objeto ? 1 : null,
      datos,
    };
  };

  const paso = async (caso, llamada, hacer, validar) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: 'no' };
    resultados.push(fila);
    let res;
    try {
      res = await hacer();
    } catch (e) {
      if (e && e.sinRespuesta) fila.http = 'sin respuesta';
      else if (!(e && e.propio)) fila.http = 'error de red';
      throw e;
    }
    fila.http = res.http;
    fila.code = res.code ?? 'n/a';
    fila.filas = res.filas ?? '-';
    if (!validar(res)) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
    fila.conforme = 'sí';
    return res;
  };

  const verificar = (caso, llamada, condicion) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: condicion ? 'sí' : 'no' };
    resultados.push(fila);
    if (!condicion) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
  };

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const uno = (d) => (Array.isArray(d) ? d[0] : d);
  const CARRERA = 'nombre_normalizado=eq.' + encodeURIComponent('zz carrera');

  // Única excepción a las solicitudes secuenciales: dos solicitudes simultáneas.
  // Ambas promesas se crean en el mismo tick (sin await intermedio) y esperan la
  // misma barrera; al soltarla, los dos fetch se lanzan de inmediato, seguidos.
  const concurrente = async (caso1, llamada1, hacer1, caso2, llamada2, hacer2, casoSolape, parValido) => {
    const nueva = (caso, llamada) => ({
      caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-',
      inicio_ms: '-', fin_ms: '-', fecha_servidor: '-', conforme: 'no',
    });
    const f1 = nueva(caso1, llamada1);
    const f2 = nueva(caso2, llamada2);
    resultados.push(f1, f2);
    const t1 = {};
    const t2 = {};
    let soltar;
    const barrera = new Promise((resolver) => {
      soltar = resolver;
    });
    const captura = (p) => p.then((r) => ({ r }), (e) => ({ e }));
    t0 = performance.now();
    const p1 = captura(barrera.then(() => hacer1(t1)));
    const p2 = captura(barrera.then(() => hacer2(t2)));
    soltar();
    const [s1, s2] = await Promise.all([p1, p2]);

    const redondear = (n) => Math.round(n * 10) / 10;
    const rellenar = (fila, t, s) => {
      if (typeof t.inicio === 'number') fila.inicio_ms = redondear(t.inicio);
      if (typeof t.fin === 'number') fila.fin_ms = redondear(t.fin);
      if (s.e) {
        fila.http = s.e.sinRespuesta ? 'sin respuesta' : s.e.propio ? '-' : 'error de red';
        return;
      }
      fila.http = s.r.http;
      fila.code = s.r.code ?? 'n/a';
      fila.filas = s.r.filas ?? '-';
      fila.fecha_servidor = s.r.fecha ?? 'no expuesta';
    };
    rellenar(f1, t1, s1);
    rellenar(f2, t2, s2);
    if (s1.e || s2.e) {
      throw fallo('Al menos una de las dos solicitudes no obtuvo respuesta: el resultado es INCIERTO. No reintentes: ejecuta la consulta SQL final y avisa.');
    }

    const solapan = t1.inicio < t2.fin && t2.inicio < t1.fin;
    resultados.push({
      caso: casoSolape, actor: ACTOR,
      llamada: 'Intervalos del cliente solapados: ' + (solapan ? 'sí' : 'no') + ' (no demuestra solapamiento de transacciones en PostgreSQL)',
      http: '-', code: 'n/a', filas: '-', inicio_ms: '-', fin_ms: '-', fecha_servidor: '-', conforme: 'sí',
    });

    if (!parValido(s1.r, s2.r)) {
      throw fallo('Resultado inesperado en la carrera (casos ' + caso1 + ' y ' + caso2 + '). Detener la prueba y ejecutar la consulta SQL final.');
    }
    f1.conforme = 'sí';
    f2.conforme = 'sí';
    return [s1.r, s2.r];
  };

  try {
    iniciar();

    // Antes de cualquier escritura: el negocio debe ser el de prueba.
    const esperado = String(
      prompt('UUID del negocio ZZ Prueba A, obtenido en la Parte 3.b de 4_5_crear_datos_prueba.sql:') || '',
    )
      .trim()
      .toLowerCase();
    if (!UUID_RE.test(esperado)) throw fallo('El UUID del negocio de prueba no tiene formato UUID.');

    const miembro = await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) =>
        lista(1)(r) &&
        String(r.datos[0].negocio_id).toLowerCase() === esperado &&
        r.datos[0].rol === 'administrador',
    );
    const N = miembro.datos[0].negocio_id;

    await paso(
      '0.2',
      'GET negocios (nombre ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba A',
    );

    const previo = await paso(
      '0.3',
      'GET productos (A: 2 de carrera, inactivos)',
      () => llamar('GET', 'productos?select=id,estado&negocio_id=eq.' + N + '&' + CARRERA),
      (r) => lista(2)(r) && r.datos.every((f) => f.estado === 'inactivo'),
    );
    verificar('0.4', 'Comprobación local: 0 activos con nombre de carrera', previo.datos.filter((f) => f.estado === 'activo').length === 0);
    await paso('0.5', 'GET productos (A: 3)', () => llamar('GET', 'productos?select=id&negocio_id=eq.' + N), lista(3));

    const idA = previo.datos[0].id;
    const idB = previo.datos[1].id;
    const reactivar = (id) => (t) =>
      llamar('POST', 'rpc/cambiar_estado_producto', { p_producto_id: id, p_estado: 'activo' }, false, t);
    const gana = (r) => r.http === 200 && uno(r.datos)?.estado === 'activo';
    const pierde = (r) => r.http === 400 && r.code === 'CF107';

    await concurrente(
      '2.1',
      'POST rpc/cambiar_estado_producto (activo) solicitud 1',
      reactivar(idA),
      '2.2',
      'POST rpc/cambiar_estado_producto (activo) solicitud 2',
      reactivar(idB),
      '2.3',
      (a, b) => (gana(a) && pierde(b)) || (gana(b) && pierde(a)),
    );

    const rel = await paso(
      '2.4',
      'GET productos (A: 2 de carrera)',
      () => llamar('GET', 'productos?select=id,estado&negocio_id=eq.' + N + '&' + CARRERA),
      lista(2),
    );
    verificar('2.5', 'Comprobación local: 1 activo', rel.datos.filter((f) => f.estado === 'activo').length === 1);
    verificar('2.6', 'Comprobación local: 1 inactivo', rel.datos.filter((f) => f.estado === 'inactivo').length === 1);
    await paso('2.7', 'GET registros_precio (A: 3, sin cambios)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(3));
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
    if (escribio) {
      console.error('Ya se enviaron escrituras: no repitas este bloque ni ninguna escritura. Ejecuta la consulta SQL final y avisa.');
    }
  } finally {
    console.table(resultados);
  }
})();
```

Si el Bloque C2 termina sin error, la tabla tiene 12 filas, todas con `conforme` =
`sí` (la 2.3 es informativa). Anotar si los intervalos del cliente se solaparon,
sin interpretarlo como prueba de concurrencia en la base. No continuar si falta
alguna fila o alguna dice `no`.

## Bloque C3. Carrera de precios

Sesión: Administrador A. Dos `cambiar_precio_producto` simultáneas sobre
`ZZ Prueba Producto 1`: `'61.00'` con motivo `ZZ concurrencia 1` y `'62.00'` con
motivo `ZZ concurrencia 2`.

Antes de escribir, valida: `ZZ Prueba Producto 1` activo con precio `'50.00'`,
exactamente 1 registro de precio para ese producto, y 3 registros en A (el estado
que deja C1). Si no coincide, se detiene sin escribir. Si alguna de las dos
solicitudes queda sin respuesta: resultado incierto, no reintentar y verificar con
la SQL final. Mismo aviso sobre tiempos que en C2: el solapamiento del cliente no
demuestra solapamiento en PostgreSQL.

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1, 0.2 | Membresía y negocio | Igual que en C1 |
| 0.3 | `GET productos` con `nombre=eq.ZZ Prueba Producto 1` | 200, 1 fila, `activo`, `'50.00'` |
| 0.4 | `GET registros_precio` del producto | 200, 1 fila |
| 0.5 | `GET registros_precio` de A | 200, 3 filas |
| 3.1, 3.2 | `POST rpc/cambiar_precio_producto` (`'61.00'` y `'62.00'`), simultáneas | Ambas 200. La primera devuelve `precio_vigente` 61 y la segunda 62 |
| 3.3 | Solapamiento de intervalos del cliente | Informativo (`conforme` `sí`) |
| 3.4 | `POST rpc/historial_precios_producto` | 200, exactamente 3 filas |
| 3.5 | Comprobación local | `secuencia` estrictamente descendente en el orden devuelto |
| 3.6 | Comprobación local | La fila más antigua (la última): `precio_anterior` nulo y `precio_nuevo` `'50.00'` |
| 3.7 | Comprobación local | Cadena: `precio_anterior` de cada fila = `precio_nuevo` de la anterior en el tiempo |
| 3.8 | Comprobación local | Los dos precios nuevos son `{'61.00', '62.00'}`, cada uno con su motivo |
| 3.9 | `GET productos` (precio vigente como texto) | 200, `activo`, `precio_vigente::text` = `precio_nuevo` de la secuencia máxima |
| 3.10 | `GET registros_precio` de A | 200, 5 filas |

```js
(async () => {
  const ACTOR = 'Administrador A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';
  let t0 = performance.now();
  let escribio = false;

  const fallo = (mensaje) => {
    const e = new Error(mensaje);
    e.propio = true;
    return e;
  };

  const claims = (jwt) => {
    try {
      const parte = String(jwt).split('.')[1];
      const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    } catch {
      throw fallo('No se pudo leer un JWT (formato inválido).');
    }
  };

  const iniciar = () => {
    const claves = Object.keys(localStorage).filter(
      (k) => k.startsWith('sb-') && k.endsWith('-auth-token'),
    );
    if (claves.length !== 1) {
      throw fallo('Se esperaba 1 sesión de la app en localStorage y hay ' + claves.length + '.');
    }
    // supabase-js guarda la sesión en sb-<ref>-auth-token, con <ref> = primer
    // segmento del host de la URL del proyecto (sin storageKey personalizado).
    ref = claves[0].slice(3, -'-auth-token'.length);
    if (!/^[a-z0-9]{20}$/.test(ref)) {
      throw fallo('La clave de sesión no contiene un identificador de proyecto válido.');
    }
    try {
      const sesion = JSON.parse(localStorage.getItem(claves[0]));
      token = String(sesion?.access_token ?? sesion?.currentSession?.access_token ?? '');
    } catch {
      throw fallo('La sesión guardada no se pudo leer.');
    }
    const c = claims(token);
    if (c.role !== 'authenticated') throw fallo('El JWT no tiene role authenticated.');
    if (!UUID_RE.test(String(c.sub))) throw fallo('El JWT no tiene sub con formato UUID.');
    if (!(Number(c.exp) * 1000 > Date.now() + 60000)) {
      throw fallo('El JWT venció o vence en menos de 1 minuto: recarga la app e inicia sesión de nuevo.');
    }
    url = String(prompt('URL del proyecto (https://<ref>.supabase.co):') || '')
      .trim()
      .replace(/\/+$/, '');
    anon = String(prompt('Clave pública anon (nunca service_role):') || '').trim();
    if (url !== 'https://' + ref + '.supabase.co') {
      throw fallo('La URL escrita no corresponde al proyecto de la sesión de esta pestaña. No se envió nada.');
    }
    if (!anon || anon.startsWith('sb_secret_')) throw fallo('Clave anon ausente o secreta.');
    if (anon.split('.').length === 3) {
      const ca = claims(anon);
      if (ca.role !== 'anon') throw fallo('La clave escrita no es la clave anon.');
      if (ca.ref !== undefined && ca.ref !== ref) {
        throw fallo('La clave anon no corresponde al proyecto de la sesión de esta pestaña.');
      }
    }
  };

  const llamar = async (metodo, ruta, cuerpo, representacion, tiempos) => {
    const cabeceras = { apikey: anon, Authorization: 'Bearer ' + token };
    const init = { method: metodo, headers: cabeceras, redirect: 'error', credentials: 'omit' };
    if (cuerpo !== undefined) {
      cabeceras['Content-Type'] = 'application/json';
      init.body = JSON.stringify(cuerpo);
    }
    if (representacion) cabeceras.Prefer = 'return=representation';
    const destino = url + '/rest/v1/' + ruta;
    if (new URL(destino).origin !== 'https://' + ref + '.supabase.co') {
      throw fallo('El destino de la solicitud no corresponde al proyecto de la sesión. No se envió nada.');
    }
    const sinRespuesta = () => {
      const e = fallo(
        metodo !== 'GET'
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque C3 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    if (metodo !== 'GET') escribio = true;
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
    if (tiempos) tiempos.inicio = performance.now() - t0;
    let resp;
    let texto;
    try {
      try {
        resp = await fetch(destino, init);
      } catch {
        throw sinRespuesta();
      }
      try {
        texto = await resp.text();
      } catch {
        throw sinRespuesta();
      }
    } finally {
      clearTimeout(temporizador);
      if (tiempos) tiempos.fin = performance.now() - t0;
    }
    let datos = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = null;
    }
    const objeto = datos !== null && typeof datos === 'object' && !Array.isArray(datos);
    return {
      http: resp.status,
      code: objeto && typeof datos.code === 'string' ? datos.code : null,
      message: objeto ? (datos.message ?? null) : null,
      details: objeto ? (datos.details ?? null) : null,
      hint: objeto ? (datos.hint ?? null) : null,
      fecha: resp.headers.get('Date'),
      filas: Array.isArray(datos) ? datos.length : resp.ok && objeto ? 1 : null,
      datos,
    };
  };

  const paso = async (caso, llamada, hacer, validar) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: 'no' };
    resultados.push(fila);
    let res;
    try {
      res = await hacer();
    } catch (e) {
      if (e && e.sinRespuesta) fila.http = 'sin respuesta';
      else if (!(e && e.propio)) fila.http = 'error de red';
      throw e;
    }
    fila.http = res.http;
    fila.code = res.code ?? 'n/a';
    fila.filas = res.filas ?? '-';
    if (!validar(res)) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
    fila.conforme = 'sí';
    return res;
  };

  const verificar = (caso, llamada, condicion) => {
    const fila = { caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-', conforme: condicion ? 'sí' : 'no' };
    resultados.push(fila);
    if (!condicion) throw fallo('Resultado inesperado en el caso ' + caso + '. Detener la prueba.');
  };

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const uno = (d) => (Array.isArray(d) ? d[0] : d);

  // Única excepción a las solicitudes secuenciales: dos solicitudes simultáneas.
  // Ambas promesas se crean en el mismo tick (sin await intermedio) y esperan la
  // misma barrera; al soltarla, los dos fetch se lanzan de inmediato, seguidos.
  const concurrente = async (caso1, llamada1, hacer1, caso2, llamada2, hacer2, casoSolape, parValido) => {
    const nueva = (caso, llamada) => ({
      caso, actor: ACTOR, llamada, http: '-', code: 'n/a', filas: '-',
      inicio_ms: '-', fin_ms: '-', fecha_servidor: '-', conforme: 'no',
    });
    const f1 = nueva(caso1, llamada1);
    const f2 = nueva(caso2, llamada2);
    resultados.push(f1, f2);
    const t1 = {};
    const t2 = {};
    let soltar;
    const barrera = new Promise((resolver) => {
      soltar = resolver;
    });
    const captura = (p) => p.then((r) => ({ r }), (e) => ({ e }));
    t0 = performance.now();
    const p1 = captura(barrera.then(() => hacer1(t1)));
    const p2 = captura(barrera.then(() => hacer2(t2)));
    soltar();
    const [s1, s2] = await Promise.all([p1, p2]);

    const redondear = (n) => Math.round(n * 10) / 10;
    const rellenar = (fila, t, s) => {
      if (typeof t.inicio === 'number') fila.inicio_ms = redondear(t.inicio);
      if (typeof t.fin === 'number') fila.fin_ms = redondear(t.fin);
      if (s.e) {
        fila.http = s.e.sinRespuesta ? 'sin respuesta' : s.e.propio ? '-' : 'error de red';
        return;
      }
      fila.http = s.r.http;
      fila.code = s.r.code ?? 'n/a';
      fila.filas = s.r.filas ?? '-';
      fila.fecha_servidor = s.r.fecha ?? 'no expuesta';
    };
    rellenar(f1, t1, s1);
    rellenar(f2, t2, s2);
    if (s1.e || s2.e) {
      throw fallo('Al menos una de las dos solicitudes no obtuvo respuesta: el resultado es INCIERTO. No reintentes: ejecuta la consulta SQL final y avisa.');
    }

    const solapan = t1.inicio < t2.fin && t2.inicio < t1.fin;
    resultados.push({
      caso: casoSolape, actor: ACTOR,
      llamada: 'Intervalos del cliente solapados: ' + (solapan ? 'sí' : 'no') + ' (no demuestra solapamiento de transacciones en PostgreSQL)',
      http: '-', code: 'n/a', filas: '-', inicio_ms: '-', fin_ms: '-', fecha_servidor: '-', conforme: 'sí',
    });

    if (!parValido(s1.r, s2.r)) {
      throw fallo('Resultado inesperado en la carrera (casos ' + caso1 + ' y ' + caso2 + '). Detener la prueba y ejecutar la consulta SQL final.');
    }
    f1.conforme = 'sí';
    f2.conforme = 'sí';
    return [s1.r, s2.r];
  };

  try {
    iniciar();

    // Antes de cualquier escritura: el negocio debe ser el de prueba.
    const esperado = String(
      prompt('UUID del negocio ZZ Prueba A, obtenido en la Parte 3.b de 4_5_crear_datos_prueba.sql:') || '',
    )
      .trim()
      .toLowerCase();
    if (!UUID_RE.test(esperado)) throw fallo('El UUID del negocio de prueba no tiene formato UUID.');

    const miembro = await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) =>
        lista(1)(r) &&
        String(r.datos[0].negocio_id).toLowerCase() === esperado &&
        r.datos[0].rol === 'administrador',
    );
    const N = miembro.datos[0].negocio_id;

    await paso(
      '0.2',
      'GET negocios (nombre ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba A',
    );

    const prod = await paso(
      '0.3',
      'GET productos (ZZ Prueba Producto 1: activo, 50.00)',
      () =>
        llamar(
          'GET',
          'productos?select=id,estado,precio:precio_vigente::text&negocio_id=eq.' + N +
            '&nombre=eq.' + encodeURIComponent('ZZ Prueba Producto 1'),
        ),
      (r) => lista(1)(r) && r.datos[0].estado === 'activo' && r.datos[0].precio === '50.00',
    );
    const P = prod.datos[0].id;

    await paso(
      '0.4',
      'GET registros_precio (del producto: 1)',
      () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N + '&producto_id=eq.' + P),
      lista(1),
    );
    await paso('0.5', 'GET registros_precio (A: 3)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(3));

    const cambiar = (precio, motivo) => (t) =>
      llamar('POST', 'rpc/cambiar_precio_producto', { p_producto_id: P, p_precio_nuevo: precio, p_motivo: motivo }, false, t);

    await concurrente(
      '3.1',
      'POST rpc/cambiar_precio_producto (61.00)',
      cambiar('61.00', 'ZZ concurrencia 1'),
      '3.2',
      'POST rpc/cambiar_precio_producto (62.00)',
      cambiar('62.00', 'ZZ concurrencia 2'),
      '3.3',
      (a, b) =>
        a.http === 200 && b.http === 200 &&
        Number(uno(a.datos)?.precio_vigente) === 61 &&
        Number(uno(b.datos)?.precio_vigente) === 62,
    );

    const hist = await paso(
      '3.4',
      'POST rpc/historial_precios_producto (3 filas)',
      () => llamar('POST', 'rpc/historial_precios_producto', { p_producto_id: P }),
      lista(3),
    );
    const h = hist.datos;

    verificar(
      '3.5',
      'Comprobación local: secuencia estrictamente descendente',
      Number(h[0].secuencia) > Number(h[1].secuencia) && Number(h[1].secuencia) > Number(h[2].secuencia),
    );
    verificar(
      '3.6',
      'Comprobación local: la más antigua tiene precio_anterior nulo y 50.00',
      h[2].precio_anterior === null && h[2].precio_nuevo === '50.00',
    );
    verificar(
      '3.7',
      'Comprobación local: cadena precio_anterior = precio_nuevo previo',
      h[1].precio_anterior === h[2].precio_nuevo && h[0].precio_anterior === h[1].precio_nuevo,
    );
    const motivoOk = (f) =>
      (f.precio_nuevo === '61.00' && f.motivo === 'ZZ concurrencia 1') ||
      (f.precio_nuevo === '62.00' && f.motivo === 'ZZ concurrencia 2');
    verificar(
      '3.8',
      'Comprobación local: precios nuevos {61.00, 62.00} con su motivo',
      [h[0].precio_nuevo, h[1].precio_nuevo].sort().join('|') === '61.00|62.00' && motivoOk(h[0]) && motivoOk(h[1]),
    );

    await paso(
      '3.9',
      'GET productos (precio vigente = último registro)',
      () => llamar('GET', 'productos?select=estado,precio:precio_vigente::text&negocio_id=eq.' + N + '&id=eq.' + P),
      (r) => lista(1)(r) && r.datos[0].estado === 'activo' && r.datos[0].precio === h[0].precio_nuevo,
    );
    await paso('3.10', 'GET registros_precio (A: 5)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(5));
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
    if (escribio) {
      console.error('Ya se enviaron escrituras: no repitas este bloque ni ninguna escritura. Ejecuta la consulta SQL final y avisa.');
    }
  } finally {
    console.table(resultados);
  }
})();
```

Si el Bloque C3 termina sin error, la tabla tiene 15 filas, todas con `conforme` =
`sí` (la 3.3 es informativa). No continuar si falta alguna fila o alguna dice `no`.
Al terminar, copiar cualquier texto inocuo, cerrar la pestaña y no guardar nada.

## Escrituras inciertas y resultados inesperados

En todos los casos: detener, **no repetir** el bloque ni ninguna escritura, ejecutar
la consulta SQL final y avisar antes de cualquier acción. No se corrige nada con SQL
sin autorización de la usuaria.

| Situación | Dónde | Interpretación y acción |
|---|---|---|
| Timeout, desconexión o `sin respuesta` en una escritura | C1, C2, C3 | Resultado **incierto**: la escritura pudo confirmarse. SQL final para ver qué quedó. En C1, si quedó un `ZZ Carrera` activo, revisarlo con la SQL y avisar. No es fallo grave por sí solo |
| Una de las dos solicitudes de la carrera sin respuesta | C2, C3 | Incierto. No reintentar: la otra pudo haberse aplicado. SQL final |
| Dos respuestas 200 | C2 | **Fallo grave**: dos productos activos con el mismo nombre normalizado, lo que el índice único parcial debía impedir. No continuar con C3. SQL final (filas de productos de carrera) y avisar de inmediato |
| Dos respuestas 400 `CF107` (ninguna 200) | C2 | No esperado: el ganador no puede fallar con `CF107`. Revisar con SQL final que ambos sigan inactivos y avisar. No es corrupción de datos |
| HTTP 409 con `23505`, otro `code`, 5xx o un 400 distinto | C2, C3 | Resultado inesperado. Un `23505` crudo indica que la función no tradujo la violación de unicidad (contrato de 006 incumplido), aunque el índice sigue protegiendo los datos. Verificar con SQL que hay como máximo un activo, y avisar. En C3, cualquier código distinto de 200 (`CF115`, `CF117`, `CF103`, `CF102`...) es resultado inesperado: verificar con SQL el número de registros |
| Cadena de precios rota (dos filas con el mismo `precio_anterior`, o `precio_anterior` distinto del `precio_nuevo` previo) | C3 | **Fallo grave**: actualización perdida o bloqueo ineficaz. Avisar de inmediato |
| Precio vigente distinto del `precio_nuevo` de la secuencia máxima | C3 | **Fallo grave**: el producto y su historial no coinciden. Avisar de inmediato |
| Número de registros del producto distinto de 3 tras C3 | C3 | Con 2: un cambio no se registró (**grave**). Con 4 o más: hubo escrituras no previstas. Avisar |
| Estado inicial distinto del esperado | C1, C2, C3 | El bloque se detiene **antes de escribir**. No es grave por sí mismo: suele indicar un bloque anterior incompleto o repetido. Ejecutar la SQL final, no forzar el bloque y avisar |
| URL, clave, JWT o UUID del negocio rechazados | C1, C2, C3 | El bloque se detiene antes de cualquier solicitud. Corregir el dato de entrada y volver a pegar el bloque (no hubo escrituras) |

## Consulta SQL final (solo lectura)

Ejecutar en el SQL Editor de Supabase, como propietario, después de C3 (o antes,
para verificar tras un bloque detenido: las filas que dependen de bloques no
ejecutados mostrarán `ok = false`, lo que ayuda a ver hasta dónde se llegó). Solo
hace `SELECT`; no modifica nada. Identifica el negocio de prueba por su nombre
`ZZ Prueba A`, sin UUID literales. Tras el procedimiento completo todas las filas
deben mostrar `ok = true`.

```sql
WITH pp AS (
  SELECT p.id, p.estado, p.precio_vigente
    FROM public.productos p
    JOIN public.negocios n ON n.id = p.negocio_id
   WHERE n.nombre = 'ZZ Prueba A'
     AND p.nombre = 'ZZ Prueba Producto 1'
)
SELECT x.orden,
       x.comprobacion,
       x.esperado,
       x.obtenido,
       (x.esperado IS NOT DISTINCT FROM x.obtenido) AS ok
  FROM (
    SELECT 1 AS orden, 'negocios' AS comprobacion, '2' AS esperado,
           (SELECT count(*)::text FROM public.negocios) AS obtenido
    UNION ALL
    SELECT 2, 'negocios llamados ZZ Prueba A', '1',
           (SELECT count(*)::text FROM public.negocios n WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 3, 'membresías', '3',
           (SELECT count(*)::text FROM public.empleados_negocios)
    UNION ALL
    SELECT 4, 'administradores', '2',
           (SELECT count(*)::text FROM public.empleados_negocios en WHERE en.rol = 'administrador')
    UNION ALL
    SELECT 5, 'empleados', '1',
           (SELECT count(*)::text FROM public.empleados_negocios en WHERE en.rol = 'empleado')
    UNION ALL
    SELECT 6, 'productos (total)', '3',
           (SELECT count(*)::text FROM public.productos)
    UNION ALL
    SELECT 7, 'productos en ZZ Prueba A', '3',
           (SELECT count(*)::text
              FROM public.productos p
              JOIN public.negocios n ON n.id = p.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 8, 'categorías (total)', '1',
           (SELECT count(*)::text FROM public.categorias)
    UNION ALL
    SELECT 9, 'categorías en ZZ Prueba A', '1',
           (SELECT count(*)::text
              FROM public.categorias c
              JOIN public.negocios n ON n.id = c.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 10, 'registros_precio (total)', '5',
           (SELECT count(*)::text FROM public.registros_precio)
    UNION ALL
    SELECT 11, 'registros_precio en ZZ Prueba A', '5',
           (SELECT count(*)::text
              FROM public.registros_precio r
              JOIN public.negocios n ON n.id = r.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 12, 'productos de carrera en ZZ Prueba A', '2',
           (SELECT count(*)::text
              FROM public.productos p
              JOIN public.negocios n ON n.id = p.negocio_id
             WHERE n.nombre = 'ZZ Prueba A'
               AND p.nombre_normalizado = public.normalizar_texto_catalogo('ZZ Carrera'))
    UNION ALL
    SELECT 13, 'productos de carrera activos', '1',
           (SELECT count(*)::text
              FROM public.productos p
              JOIN public.negocios n ON n.id = p.negocio_id
             WHERE n.nombre = 'ZZ Prueba A'
               AND p.nombre_normalizado = public.normalizar_texto_catalogo('ZZ Carrera')
               AND p.estado = 'activo')
    UNION ALL
    SELECT 14, 'productos de carrera inactivos', '1',
           (SELECT count(*)::text
              FROM public.productos p
              JOIN public.negocios n ON n.id = p.negocio_id
             WHERE n.nombre = 'ZZ Prueba A'
               AND p.nombre_normalizado = public.normalizar_texto_catalogo('ZZ Carrera')
               AND p.estado = 'inactivo')
    UNION ALL
    SELECT 15, 'ZZ Prueba Producto 1: estado', 'activo',
           (SELECT string_agg(pp.estado, ',') FROM pp)
    UNION ALL
    SELECT 16, 'ZZ Prueba Producto 1: registros de precio', '3',
           (SELECT count(*)::text
              FROM public.registros_precio r
             WHERE r.producto_id IN (SELECT pp.id FROM pp))
    UNION ALL
    SELECT 17, 'ZZ Prueba Producto 1: eslabones rotos de la cadena', '0',
           (SELECT count(*)::text
              FROM (
                SELECT r.precio_anterior,
                       lag(r.precio_nuevo) OVER (ORDER BY r.secuencia) AS previo
                  FROM public.registros_precio r
                 WHERE r.producto_id IN (SELECT pp.id FROM pp)
              ) c
             WHERE c.precio_anterior IS DISTINCT FROM c.previo)
    UNION ALL
    SELECT 18, 'ZZ Prueba Producto 1: precio_vigente = precio_nuevo de la secuencia máxima', 'true',
           (SELECT (pp.precio_vigente::text =
                    (SELECT r.precio_nuevo::text
                       FROM public.registros_precio r
                      WHERE r.producto_id = pp.id
                      ORDER BY r.secuencia DESC
                      LIMIT 1))::text
              FROM pp)
    UNION ALL
    SELECT 19, 'ZZ Prueba Producto 1: precio vigente en (61.00, 62.00)', 'true',
           (SELECT (pp.precio_vigente::text IN ('61.00', '62.00'))::text FROM pp)
    UNION ALL
    SELECT 20, 'productos fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.productos p
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = p.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 21, 'categorías fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.categorias c
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = c.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 22, 'registros_precio fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.registros_precio r
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = r.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 23, 'pedidos', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 24, 'pedidos: hash', 'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x
 ORDER BY x.orden;
```

Si alguna fila muestra `ok = false` tras el procedimiento completo, avisar y no dar
la tarea por cumplida. La SQL no es la prueba de concurrencia: confirma el estado
final y que no se tocó nada fuera de "ZZ Prueba A".

## Registro de resultados (sin datos personales)

Registrar en `tasks.md` / `design.md` solo esta tabla, con la fecha de ejecución,
copiada de las tablas `console.table` de cada bloque y de la consulta SQL final.
No incluir correos, UUID, tokens, claves, cuerpos de respuesta ni la cabecera
`Date` completa si identifica la sesión.

| Bloque | Caso | Actor | Llamada | HTTP | Código | Filas | inicio_ms | fin_ms | Conforme |
|---|---|---|---|---|---|---|---|---|---|
| C1 | 1.1 | Administrador A | POST rpc/crear_producto | 200 | n/a | 1 | - | - | sí/no |
| C2 | 2.1 | Administrador A | POST rpc/cambiar_estado_producto (activo) | 200 o 400 | n/a o CF107 | 1 o - | ... | ... | sí/no |
| C2 | 2.2 | Administrador A | POST rpc/cambiar_estado_producto (activo) | 400 o 200 | CF107 o n/a | - o 1 | ... | ... | sí/no |
| C2 | 2.3 | Administrador A | Intervalos del cliente solapados (sí/no) | - | n/a | - | - | - | sí |
| C3 | 3.1 | Administrador A | POST rpc/cambiar_precio_producto (61.00) | 200 | n/a | 1 | ... | ... | sí/no |
| SQL | 1 a 24 | Propietario | Consulta SQL final | - | - | - | - | - | ok true/false |
| ... | ... | ... | ... | ... | ... | ... | ... | ... | ... |

Fecha de ejecución: `AAAA-MM-DD`. Registrar también cualquier desviación (por
ejemplo, un código distinto del esperado) y la decisión de la usuaria sobre el
punto (b) de "Qué prueba y qué no".
