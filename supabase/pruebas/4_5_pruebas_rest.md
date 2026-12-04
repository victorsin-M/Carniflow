# Tarea 4.5: pruebas manuales por la API real (REST y RPC)

Procedimiento manual para los casos que no se pueden hacer con `ROLLBACK`
porque necesitan la API real de Supabase (PostgREST y Auth). Complementa la
Parte B de `supabase/diagnosticos/006_verificacion_posterior.sql`.

**No ejecutar sin autorización expresa de la usuaria.** Este documento no se ha
ejecutado. No contiene valores reales: no hay correos, tokens, claves ni UUID.
Los identificadores se generan o se leen en tiempo de ejecución y nunca se
imprimen.

## Orden de ejecución

1. Bloque 1 (Administrador A): preparación y controles positivos.
2. Bloque 2 (Empleado A): casos 1, 2 y 3.
3. Bloque 3 (Administrador B): casos 4 y 5.
4. Bloque 4 (Administrador A): verificación posterior.
5. Consulta SQL final de solo lectura (SQL Editor, propietario).

El orden es obligatorio. **Ante cualquier fallo, detenerse y no ejecutar el
siguiente bloque.** Cada bloque lanza un error en el primer resultado inesperado
y deja de hacer solicitudes. Un bloque detenido no se repite sin antes entender la
causa. En particular, el Bloque 1 aborta si A ya tiene productos o categorías, así
que si se detuvo después de crear datos hay que revisarlos (Bloque 4 o SQL final)
y avisar, no repetirlo.

Este documento se ejecuta **antes** de la tarea 4.6: los bloques suponen que A
tiene exactamente 1 producto y 1 categoría.

## Asignación de negocios y cuentas

| Nombre en la prueba | Cuenta | Negocio | Navegador o perfil |
|---|---|---|---|
| Administrador A | cuenta de prueba nueva | "ZZ Prueba A" (negocio A, de prueba) | Perfil 1 (p. ej. Chrome) |
| Empleado A | cuenta de prueba nueva | "ZZ Prueba A" | Perfil 2 (p. ej. Edge) |
| Administrador B | el administrador real | el negocio real (negocio B) | Perfil 3 (p. ej. ventana privada) |

Creación de cuentas y del negocio de prueba: `supabase/pruebas/4_5_crear_datos_prueba.sql`.
Nunca se crea ni se confirma ningún dato en el negocio real: el Administrador B
solo lee y solo intenta operaciones que deben fallar. Si una prueba de rechazo
escribe algo en A o en B, detener la prueba y avisar.

Cada actor usa un navegador o perfil distinto, con su propia sesión iniciada en
la app (módulo Catálogo abierto, mismo origen de la app). Los bloques se pegan en
la consola de DevTools de la pestaña de la app de ese actor. La app guarda la
sesión en `localStorage` bajo la clave `sb-<ref>-auth-token` (cliente
`supabase-js` con `persistSession: true`, ver `src/services/supabaseClient.js`).
Cada bloque busca esa clave y toma el `access_token` sin imprimirlo.

Si el navegador pide escribir `allow pasting` para pegar en la consola, hacerlo
solo con estos bloques de este documento.

## Seguridad y datos personales

- Usar solo la clave pública (`anon`) y el token de sesión del propio usuario.
  Nunca `service_role` ni una clave `sb_secret_`: los bloques se detienen si la
  clave escrita no es `anon`.
- No guardar tokens, claves, correos, contraseñas ni UUID reales en el
  repositorio, en capturas, en el chat ni en el registro de resultados.
- Los bloques piden la URL del proyecto y la clave `anon` con `prompt()` (el
  Bloque 1 pide además el UUID del negocio de prueba), no las
  imprimen, y al final solo muestran `console.table` con caso, actor, llamada,
  HTTP, código y número de filas.
- Cerrar la sesión de la app revoca el refresh token, pero **el access token
  (JWT) sigue siendo válido hasta su expiración** (`exp`, por defecto 1 hora en
  Supabase). Por eso: no compartirlo, no copiarlo, cerrar la pestaña al terminar
  y no guardar nada. Los bloques no lo imprimen y se niegan a seguir si le quedan
  menos de 60 segundos de vigencia.
- Los identificadores de A viajan solo por el portapapeles o, si falla, por el
  cuadro de `prompt()` del paso 1.7 (ver "Paso de identificadores"). Al terminar el Bloque 4, copiar cualquier texto inocuo para
  sustituir el contenido del portapapeles.

## Contratos confirmados en `006_catalogo.sql` y `007`

Los resultados esperados de los bloques salen de estas definiciones.

**Funciones (RPC)**, todas `SECURITY DEFINER`, `EXECUTE` solo para `authenticated`.
Los cuerpos JSON usan estos nombres de parámetro, que son exactamente los de la
migración:

| Función | Parámetros (en orden) | Retorno |
|---|---|---|
| `crear_categoria` | `p_nombre TEXT` | `public.categorias` (una fila) |
| `crear_producto` | `p_nombre TEXT`, `p_unidad_venta TEXT`, `p_precio TEXT`, `p_categoria_id UUID` (opc.), `p_descripcion TEXT` (opc.), `p_sku TEXT` (opc.) | `public.productos` (una fila) |
| `cambiar_precio_producto` | `p_producto_id UUID`, `p_precio_nuevo TEXT`, `p_motivo TEXT` (opc.) | `public.productos` |
| `editar_producto` | `p_producto_id UUID`, `p_nombre TEXT`, `p_categoria_id UUID` (opc.), `p_descripcion TEXT` (opc.), `p_sku TEXT` (opc.) | `public.productos` |
| `renombrar_categoria` | `p_categoria_id UUID`, `p_nombre TEXT` | `public.categorias` |
| `historial_precios_producto` | `p_producto_id UUID` | tabla: `id`, `producto_id`, `precio_anterior TEXT`, `precio_nuevo TEXT`, `motivo`, `cambiado_por`, `cambiado_en`, `secuencia`, `usuario_nombre`, `usuario_correo` |

Unidades válidas: `kilogramo`, `pieza`, `paquete`. El precio se envía como texto
con el formato `^[0-9]{1,8}(\.[0-9]{1,2})?$`, mayor que 0.

**Orden de comprobaciones de cada función:** sesión (`CF101`), membresía
(`CF101`), rol administrador (`CF102`), validación de datos, existencia del
recurso dentro del negocio del llamador (`CF103` producto, `CF104` categoría).
Un recurso ajeno y uno inexistente responden igual. Con cuerpos válidos, el único
motivo de rechazo es el rol (`CF102`) o la pertenencia (`CF103` o `CF104`).
Los errores levantados con `RAISE EXCEPTION ... ERRCODE 'CFxxx'` llegan por
PostgREST como HTTP 400, con `code` = `CFxxx`.

| Código | Mensaje (prefijo) |
|---|---|
| `CF101` | `SIN_SESION` o `SIN_MEMBRESIA` |
| `CF102` | `PERMISO_DENEGADO: se requiere rol administrador` |
| `CF103` | `PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio` |
| `CF104` | `CATEGORIA_NO_ENCONTRADA: la categoría no existe o no pertenece a tu negocio` |

**Columnas NOT NULL y CHECK** (para que los cuerpos de escritura directa sean
válidos y el único motivo de rechazo sea el privilegio):

- `categorias`: `id` (default), `negocio_id`, `nombre` (1 a 50 caracteres tras
  `btrim`), `creado_en` (default).
- `productos`: `negocio_id`, `nombre` (1 a 100), `unidad_venta` (`kilogramo`,
  `pieza`, `paquete`), `precio_vigente NUMERIC(10,2)` (0 a 9999999.99; activo
  exige > 0), `estado` (default `activo`), `descripcion` (default `''`). Las
  columnas `nombre_normalizado` y `sku_normalizado` son generadas y no se envían.
- `registros_precio`: `negocio_id`, `producto_id`, `precio_nuevo` (> 0 y
  <= 9999999.99), `precio_anterior` (nulo o 0 a 9999999.99), `motivo` (default
  `''`, <= 200). `secuencia` es `GENERATED ALWAYS` y no se envía.
- `empleados_negocios`: `user_id`, `negocio_id`, `rol` (`administrador` o
  `empleado`).

**Privilegios de `authenticated` (migración 006, secciones 2 y 10):** solo
`SELECT` sobre `categorias`, `productos`, `registros_precio` y
`empleados_negocios`. No tiene `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` ni
privilegios por columna. Por eso toda escritura directa falla con `42501`
(`permission denied for table ...`), que PostgREST devuelve como HTTP 403 para
`authenticated` (401 para `anon`).

**Políticas RLS (solo lectura; RLS activo y forzado):**

| Tabla | Política | Qué lee un usuario autenticado |
|---|---|---|
| `categorias` | `lee_categorias_de_su_negocio` | Las de su negocio (empleado y administrador) |
| `productos` | `empleado_lee_productos_activos` | Los de su negocio; el empleado solo `activo`, el administrador también `inactivo` |
| `registros_precio` | `administrador_lee_historial_de_su_negocio` | Solo el administrador, de su negocio |
| `empleados_negocios` | `empleado_lee_su_membresia` (001) | Solo su propia fila (`user_id = auth.uid()`), sea empleado o administrador |
| `negocios` | `empleado_lee_su_negocio` (001) | Solo su negocio |

Consecuencias para los resultados esperados: el empleado tiene `SELECT` en
`registros_precio` y RLS lo filtra, así que obtiene **HTTP 200 con `[]`** (no un
rechazo `42501`). Las lecturas de otro negocio son siempre `200 []`.

**Números:** PostgREST devuelve `NUMERIC` como número JSON (`50` en lugar de
`50.00`). Para comparar el texto canónico, las lecturas usan
`precio:precio_vigente::text` y esperan `'50.00'`. `historial_precios_producto`
ya devuelve los precios como texto.

## Preparación (datos de prueba que persisten)

La hace el **Bloque 1**, con la sesión del Administrador A, llamando a las
funciones reales (no se escribe directo en las tablas):

1. `crear_categoria('ZZ Prueba Categoria')`.
2. `crear_producto('ZZ Prueba Producto 1', 'pieza', '50.00', <categoría>)`.

Antes de crear, el bloque comprueba que A no tiene ya productos, categorías ni
registros de precio, y aborta si existen para no duplicar.

Estos datos son necesarios para los casos 4 y 5 y para la tarea 4.6. La tarea 4.6
(`supabase/pruebas/4_6_concurrencia.md`) añade 2 productos `ZZ Carrera` y 4
registros de precio, de modo que el total persistente es de 3 productos, 1
categoría y 5 registros de precio. Este documento solo deja **1 categoría, 1
producto y 1 registro de alta** (el producto y su historial inicial). Los datos
**persisten** en el negocio de prueba: `supabase/pruebas/4_5_limpieza.sql`
desactiva los productos y elimina las membresías, pero el historial de precios es
inmutable y su clave foránea no tiene cascada, por lo que ni los productos ni el
negocio de prueba se pueden eliminar. **No se crea nada en el negocio real.**

## Cómo hacer las llamadas

El procedimiento es `fetch` desde la consola de DevTools de la app, con los
bloques de este documento (no se usa PowerShell). Cabeceras de toda llamada, que
los bloques añaden solos:

- `apikey: <clave anon>` (la clave pública, pedida con `prompt()`)
- `Authorization: Bearer <access_token de la sesión>` (leído de `localStorage`)
- `Content-Type: application/json` en `POST` y `PATCH`
- `Prefer: return=representation` en las escrituras directas, para ver cuántas
  filas se afectarían

Base: `https://<ref>.supabase.co/rest/v1/` (URL pedida con `prompt()`). La URL
debe ser exactamente `https://<ref>.supabase.co`, donde `<ref>` es el del nombre
de la clave `sb-<ref>-auth-token` de la sesión de esa pestaña (20 caracteres
`a-z0-9`). Si no coincide, el bloque se detiene antes de cualquier solicitud y
sin imprimir la URL ni el `<ref>`. No se aceptan `http` ni `localhost`. Si la
clave `anon` es un JWT y trae el claim `ref`, también debe coincidir. Los bloques usan
`crypto.randomUUID()`, que requiere que la app esté en `https` o `localhost`.

Convenciones de los bloques:

- Solicitudes estrictamente secuenciales (`await` en bucle, sin `Promise.all`).
- Cada `fetch` usa `redirect: 'error'` y `credentials: 'omit'`, y antes de
  enviarse se comprueba que el origen del destino es `https://<ref>.supabase.co`.
- Cada solicitud tiene un tiempo máximo de 15 segundos (`AbortController`). Si
  hay timeout, error de red, redirección bloqueada o falla la lectura del cuerpo,
  el bloque se detiene y la fila queda con `http` = `sin respuesta` (o `error de
  red`) y `conforme` = `no`. No hay reintentos. En una operación que no es `GET`
  el mensaje es: "Sin respuesta en una operación de escritura: su resultado es
  INCIERTO. No repitas el Bloque 1 ni ninguna escritura sin verificar antes la
  base con la consulta SQL final." Un `GET` sin respuesta solo indica que no hubo
  lectura; se puede investigar y reintentar el bloque si no hubo escrituras.
- La función `paso(caso, descripcion, ...)` registra `{caso, actor, llamada, http,
  code, filas, conforme}` y lanza un error al primer resultado inesperado.
- En `finally` se imprime `console.table(resultados)`, sin tokens, claves,
  correos, UUID ni cuerpos de respuesta.
- Antes de seguir, cada bloque verifica (sin imprimir nada) que el JWT tiene
  `role` = `authenticated`, `sub` con formato UUID y `exp` futura, y que el
  negocio de la cuenta es el esperado (por nombre, no por UUID impreso).

Un rechazo por permisos de PostgREST devuelve HTTP 401 o 403 con código `42501`.
Un rechazo de las funciones del Catálogo devuelve HTTP 400 con el código `CF1xx`
en el campo `code`.

## Paso de identificadores entre actores

No se usan archivos ni el chat. La utilidad `copy()` de DevTools solo está
disponible durante la evaluación síncrona del código pegado, no en continuaciones
tras un `await`. Por eso el Bloque 1 captura la referencia (`const copiar = ...`)
al principio, antes de cualquier `await`, y entrega los identificadores al final
(paso 1.7), solo después de que pasen 1.3 a 1.6. Si el bloque se detiene antes, no
entrega nada, aunque ya existan datos creados: se avisa y no se repite.

El JSON contiene tres identificadores: `producto_a`, `categoria_a` y `negocio_a`.
El paso 1.7 intenta `copiar(json)`; si se ejecuta sin excepción, la fila queda
`conforme` = `sí`. Si `copy()` no existía o falla, usa como
alternativa un `prompt()` con el JSON precargado. Si ese cuadro se cancela
(devuelve `null`), la fila 1.7 queda `conforme` = `no` y el bloque lanza: "Entrega
de identificadores cancelada: los datos ya existen; no repitas el Bloque 1 y
avisa." Con Aceptar (valor no nulo) queda `sí`. El texto se ve en pantalla en ese
cuadro, hay que seleccionarlo y copiarlo con Ctrl+C. No se registra en la consola ni
se guarda; no hacer capturas de pantalla. Los Bloques 2, 3 y 4 siguen pidiendo ese
JSON con `prompt()` y validan que cada valor tenga formato UUID. Ningún bloque hace
`console.log` de identificadores.

Si los actores usan equipos o perfiles sin portapapeles compartido, copiar el
JSON a mano desde el portapapeles del equipo donde corrió el Bloque 1 (pegarlo
solo en el cuadro de `prompt()`), nunca en un archivo ni en el chat.

## Bloque 1. Administrador A: preparación y controles positivos

Sesión: Administrador A (perfil 1). Crea datos persistentes (1 categoría, 1
producto, 1 registro de alta).

Antes de la 0.1 y de cualquier escritura, el bloque pide con `prompt()` el UUID
del negocio "ZZ Prueba A" (el que muestra la Parte 3.b de
`4_5_crear_datos_prueba.sql`), valida su formato y lo compara en minúsculas con
el `negocio_id` de la membresía. No se imprime ni se guarda.

Si 1.1 o 1.2 quedan sin respuesta (resultado INCIERTO), no repetir el bloque:
ejecutar la consulta SQL final (o una lectura del Bloque 4) para ver si la
categoría o el producto se crearon, y avisar.

Resultado esperado:

| Caso | Llamada | Resultado |
|---|---|---|
| 0.1 | `GET empleados_negocios` (propia) | 200, 1 fila, rol `administrador`, `negocio_id` igual al UUID pedido por `prompt()` |
| 0.2 | `GET negocios` (propio) | 200, 1 fila, nombre `ZZ Prueba A` |
| 0.3 a 0.5 | `GET productos`, `categorias`, `registros_precio` de A | 200, 0 filas (si no, abortar) |
| 1.1 | `POST rpc/crear_categoria` | 200, objeto con `id` UUID. Sin respuesta: resultado INCIERTO |
| 1.2 | `POST rpc/crear_producto` | 200, objeto con `id` UUID. Sin respuesta: resultado INCIERTO |
| 1.3 | `GET productos` | 200, 1 fila, activo, precio `'50.00'` |
| 1.4 | `GET categorias` | 200, 1 fila |
| 1.5 | `GET registros_precio` | 200, 1 fila (el admin sí lo lee) |
| 1.6 | `POST rpc/historial_precios_producto` | 200, 1 fila, `precio_nuevo` `'50.00'`, `precio_anterior` nulo |
| 1.7 | Entrega de identificadores (sin HTTP) | `http` `-`, `conforme` `sí` solo si `copiar()` se ejecutó sin excepción o el `prompt` devolvió un valor no nulo; la llamada indica `portapapeles` o `prompt`. Si el `prompt` se cancela: `conforme` `no` y error ("no repitas el Bloque 1"). Solo se ejecuta si 1.3 a 1.6 pasaron |

```js
(async () => {
  // Las utilidades de la consola (copy) solo existen durante la evaluación síncrona
  // del código pegado: se captura la referencia antes de cualquier await.
  const copiar = typeof copy === 'function' ? copy : null;
  const ACTOR = 'Administrador A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';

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

  const llamar = async (metodo, ruta, cuerpo, representacion) => {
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
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque 1 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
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

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const uno = (d) => (Array.isArray(d) ? d[0] : d);

  const entregarIds = async (json) => {
    const fila = { caso: '1.7', actor: ACTOR, llamada: 'entrega de identificadores', http: '-', code: 'n/a', filas: '-', conforme: 'no' };
    resultados.push(fila);
    let medio = 'prompt';
    try {
      if (typeof copiar !== 'function') throw new Error('sin copy');
      copiar(json);
      medio = 'portapapeles';
    } catch {
      const respuesta = prompt(
        'No se pudo copiar automáticamente. Selecciona el texto, cópialo (Ctrl+C) y pulsa Aceptar. No lo pegues en archivos ni en el chat.',
        json,
      );
      if (respuesta === null) {
        fila.llamada = 'entrega de identificadores (prompt cancelado)';
        throw fallo('Entrega de identificadores cancelada: los datos ya existen; no repitas el Bloque 1 y avisa.');
      }
    }
    fila.llamada = 'entrega de identificadores (' + medio + ')';
    fila.conforme = 'sí';
  };

  try {
    iniciar();

    // Antes de 0.1 y de cualquier escritura: el negocio debe ser el de prueba.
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
    await paso('0.3', 'GET productos (A sin datos previos)', () => llamar('GET', 'productos?select=id&negocio_id=eq.' + N), lista(0));
    await paso('0.4', 'GET categorias (A sin datos previos)', () => llamar('GET', 'categorias?select=id&negocio_id=eq.' + N), lista(0));
    await paso('0.5', 'GET registros_precio (A sin datos previos)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(0));

    const catRes = await paso(
      '1.1',
      'POST rpc/crear_categoria',
      () => llamar('POST', 'rpc/crear_categoria', { p_nombre: 'ZZ Prueba Categoria' }),
      (r) => r.http === 200 && UUID_RE.test(String(uno(r.datos)?.id)),
    );
    const C = uno(catRes.datos).id;

    const prodRes = await paso(
      '1.2',
      'POST rpc/crear_producto',
      () =>
        llamar('POST', 'rpc/crear_producto', {
          p_nombre: 'ZZ Prueba Producto 1',
          p_unidad_venta: 'pieza',
          p_precio: '50.00',
          p_categoria_id: C,
        }),
      (r) => r.http === 200 && UUID_RE.test(String(uno(r.datos)?.id)),
    );
    const P = uno(prodRes.datos).id;

    await paso(
      '1.3',
      'GET productos (A)',
      () => llamar('GET', 'productos?select=id,nombre,estado,precio:precio_vigente::text&negocio_id=eq.' + N),
      (r) =>
        lista(1)(r) &&
        r.datos[0].id === P &&
        r.datos[0].nombre === 'ZZ Prueba Producto 1' &&
        r.datos[0].estado === 'activo' &&
        r.datos[0].precio === '50.00',
    );
    await paso(
      '1.4',
      'GET categorias (A)',
      () => llamar('GET', 'categorias?select=id,nombre&negocio_id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].id === C && r.datos[0].nombre === 'ZZ Prueba Categoria',
    );
    await paso('1.5', 'GET registros_precio (A)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(1));
    await paso(
      '1.6',
      'POST rpc/historial_precios_producto',
      () => llamar('POST', 'rpc/historial_precios_producto', { p_producto_id: P }),
      (r) =>
        lista(1)(r) &&
        r.datos[0].precio_nuevo === '50.00' &&
        r.datos[0].precio_anterior === null &&
        r.datos[0].producto_id === P,
    );

    // Paso 1.7: solo si 1.3 a 1.6 pasaron. Los identificadores nunca se imprimen.
    await entregarIds(JSON.stringify({ producto_a: P, categoria_a: C, negocio_a: N }));
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
  } finally {
    console.table(resultados);
  }
})();
```

Si el Bloque 1 termina sin error, la tabla muestra `conforme` = `sí` en todas las
filas, incluida la 1.7, cuya llamada indica si el JSON de identificadores quedó en
el portapapeles o se mostró en el cuadro de `prompt()` para copiarlo a mano. No
continuar si falta alguna fila o alguna dice `no`. Si el bloque se detuvo antes
de la 1.7, o si la 1.7 dice `no` (cuadro cancelado), no se entregó ningún
identificador: avisar y no repetir el Bloque 1. Lo mismo si 1.1 o 1.2 muestran
`sin respuesta`: verificar con la consulta SQL final antes de cualquier acción.

## Bloque 2. Empleado A: casos 1, 2 y 3

Sesión: Empleado A (perfil 2). Pegar el JSON del portapapeles cuando el bloque lo
pida con `prompt()`.

### Caso 1. Lecturas: solo A, sin historial

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1 | `GET empleados_negocios` | 200, 1 fila (la propia), negocio A, rol `empleado` |
| 0.2 | `GET negocios` | 200, 1 fila, `ZZ Prueba A` |
| 1.1 a 1.3 | `GET productos`, `categorias`, `registros_precio` con `negocio_id=neq.<ID_NEGOCIO_A>` | 200, `[]` |
| 1.4 | `GET productos` sin filtro | 200, exactamente 1 fila: el producto activo de A, precio `'50.00'` |
| 1.5 | `GET categorias` sin filtro | 200, exactamente 1 fila: la categoría de A |
| 1.6, 1.7 | `GET registros_precio` sin filtro y con `producto_id=eq.<ID_PRODUCTO_A>` | 200, `[]` (la política exige ser administrador; el empleado tiene `SELECT`, así que RLS filtra y no hay rechazo `42501`) |

### Caso 2. Escrituras directas rechazadas, sin cambios

Cada llamada (cuerpo JSON válido y filtros exactos) debe responder HTTP 401 o 403
con `code` `42501`. **Cualquier otra respuesta (2xx, 400 de validación, 404, 409)
detiene el bloque.** Si alguna fuera 2xx, avisar de inmediato: una escritura
directa habría tenido éxito.

| Caso | Llamada |
|---|---|
| 2.1 a 2.3 | `POST` en `productos`, `categorias`, `registros_precio` |
| 2.4 a 2.6 | `PATCH` en `productos?id=eq.<ID_PRODUCTO_A>`, `categorias?id=eq.<ID_CATEGORIA_A>`, `registros_precio?producto_id=eq.<ID_PRODUCTO_A>` |
| 2.7 a 2.9 | `DELETE` con los mismos filtros |
| 2.10 | `PATCH empleados_negocios?negocio_id=eq.<ID_NEGOCIO_A>` con `{"rol": "administrador"}` |
| 2.11 a 2.15 | Relectura: producto (nombre, estado y precio `'50.00'` sin cambios), 1 producto, 1 categoría con su nombre, `registros_precio` en `[]`, `rol` del empleado sigue `empleado` |

### Caso 3. `crear_producto` como empleado: CF102

| Caso | Llamada | Esperado |
|---|---|---|
| 3.1 | `POST rpc/crear_producto` con cuerpo válido | HTTP 400, `code` `CF102` |
| 3.2 | `GET productos` | 200, sigue 1 producto |

```js
(async () => {
  const ACTOR = 'Empleado A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';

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

  const llamar = async (metodo, ruta, cuerpo, representacion) => {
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
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque 1 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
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

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const rechazoDirecto = (r) => (r.http === 401 || r.http === 403) && r.code === '42501';

  const pedirIds = () => {
    const texto = prompt('Pega el JSON copiado por el Bloque 1 (producto_a, categoria_a, negocio_a):');
    let o = null;
    try {
      o = JSON.parse(texto);
    } catch {
      throw fallo('El texto pegado no es un JSON válido.');
    }
    for (const k of ['producto_a', 'categoria_a', 'negocio_a']) {
      if (!UUID_RE.test(String(o?.[k]))) throw fallo('Falta el campo ' + k + ' o no tiene formato UUID.');
    }
    return o;
  };

  try {
    iniciar();
    const ids = pedirIds();
    const P = ids.producto_a;
    const C = ids.categoria_a;
    const N = ids.negocio_a;
    const selProducto = 'productos?select=id,negocio_id,nombre,estado,precio:precio_vigente::text';

    await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) => lista(1)(r) && r.datos[0].negocio_id === N && r.datos[0].rol === 'empleado',
    );
    await paso(
      '0.2',
      'GET negocios (nombre ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba A',
    );

    // Caso 1: lecturas.
    await paso('1.1', 'GET productos (negocio_id distinto de A)', () => llamar('GET', 'productos?select=id&negocio_id=neq.' + N), lista(0));
    await paso('1.2', 'GET categorias (negocio_id distinto de A)', () => llamar('GET', 'categorias?select=id&negocio_id=neq.' + N), lista(0));
    await paso('1.3', 'GET registros_precio (negocio_id distinto de A)', () => llamar('GET', 'registros_precio?select=id&negocio_id=neq.' + N), lista(0));
    await paso(
      '1.4',
      'GET productos (sin filtro)',
      () => llamar('GET', selProducto),
      (r) =>
        lista(1)(r) &&
        r.datos[0].id === P &&
        r.datos[0].negocio_id === N &&
        r.datos[0].nombre === 'ZZ Prueba Producto 1' &&
        r.datos[0].estado === 'activo' &&
        r.datos[0].precio === '50.00',
    );
    await paso(
      '1.5',
      'GET categorias (sin filtro)',
      () => llamar('GET', 'categorias?select=id,negocio_id,nombre'),
      (r) =>
        lista(1)(r) &&
        r.datos[0].id === C &&
        r.datos[0].negocio_id === N &&
        r.datos[0].nombre === 'ZZ Prueba Categoria',
    );
    await paso('1.6', 'GET registros_precio (sin filtro)', () => llamar('GET', 'registros_precio?select=id'), lista(0));
    await paso('1.7', 'GET registros_precio (producto de A)', () => llamar('GET', 'registros_precio?select=id&producto_id=eq.' + P), lista(0));

    // Caso 2: escrituras directas con cuerpos válidos; el único motivo de rechazo es el privilegio.
    const directas = [
      ['2.1', 'POST', 'productos', '', { negocio_id: N, nombre: 'ZZ Directo Empleado', unidad_venta: 'pieza', precio_vigente: '10.00' }],
      ['2.2', 'POST', 'categorias', '', { negocio_id: N, nombre: 'ZZ Directa Empleado' }],
      ['2.3', 'POST', 'registros_precio', '', { negocio_id: N, producto_id: P, precio_anterior: '50.00', precio_nuevo: '60.00', motivo: 'ZZ directo' }],
      ['2.4', 'PATCH', 'productos', '?id=eq.' + P, { precio_vigente: '1.00' }],
      ['2.5', 'PATCH', 'categorias', '?id=eq.' + C, { nombre: 'ZZ Directa Renombrada' }],
      ['2.6', 'PATCH', 'registros_precio', '?producto_id=eq.' + P, { motivo: 'ZZ directo' }],
      ['2.7', 'DELETE', 'productos', '?id=eq.' + P, undefined],
      ['2.8', 'DELETE', 'categorias', '?id=eq.' + C, undefined],
      ['2.9', 'DELETE', 'registros_precio', '?producto_id=eq.' + P, undefined],
      ['2.10', 'PATCH', 'empleados_negocios', '?negocio_id=eq.' + N, { rol: 'administrador' }],
    ];
    for (const [caso, metodo, tabla, filtro, cuerpo] of directas) {
      await paso(caso, metodo + ' ' + tabla, () => llamar(metodo, tabla + filtro, cuerpo, true), rechazoDirecto);
    }

    // Relectura: nada cambió.
    await paso(
      '2.11',
      'GET productos (producto de A)',
      () => llamar('GET', selProducto + '&id=eq.' + P),
      (r) =>
        lista(1)(r) &&
        r.datos[0].nombre === 'ZZ Prueba Producto 1' &&
        r.datos[0].estado === 'activo' &&
        r.datos[0].precio === '50.00',
    );
    await paso('2.12', 'GET productos (conteo)', () => llamar('GET', 'productos?select=id'), lista(1));
    await paso(
      '2.13',
      'GET categorias (conteo y nombre)',
      () => llamar('GET', 'categorias?select=id,nombre'),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba Categoria',
    );
    await paso('2.14', 'GET registros_precio (conteo)', () => llamar('GET', 'registros_precio?select=id'), lista(0));
    await paso(
      '2.15',
      'GET empleados_negocios (rol sin cambio)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) => lista(1)(r) && r.datos[0].rol === 'empleado' && r.datos[0].negocio_id === N,
    );

    // Caso 3: crear_producto como empleado.
    await paso(
      '3.1',
      'POST rpc/crear_producto',
      () =>
        llamar('POST', 'rpc/crear_producto', {
          p_nombre: 'ZZ Prueba Empleado',
          p_unidad_venta: 'pieza',
          p_precio: '10.00',
        }),
      (r) => r.http === 400 && r.code === 'CF102',
    );
    await paso('3.2', 'GET productos (sigue 1)', () => llamar('GET', 'productos?select=id'), lista(1));
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
  } finally {
    console.table(resultados);
  }
})();
```

## Bloque 3. Administrador B: casos 4 y 5

Sesión: Administrador B (perfil 3, cuenta real). Solo lee e intenta operaciones
que deben fallar. Pegar el JSON del portapapeles cuando el bloque lo pida.

### Caso 4. Funciones con recursos de A: CF103 y CF104, indistinguibles de inexistentes

Cada llamada usa cuerpos válidos, así que el único motivo de rechazo es la
pertenencia.

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1 | `GET empleados_negocios` | 200, 1 fila, rol `administrador`, negocio distinto de A |
| 0.2 | `GET negocios` | 200, 1 fila, nombre distinto de `ZZ Prueba A` |
| 0.3 | `GET productos` de su propio negocio (control positivo) | 200, `[]` (su catálogo está vacío) |
| 4.1 | `rpc/cambiar_precio_producto` con `{p_producto_id: <ID_PRODUCTO_A>, p_precio_nuevo: "60.00"}` | HTTP 400, `CF103` |
| 4.2 | Lo mismo con `crypto.randomUUID()` | Mismo HTTP, mismo `code`, mismo `message`, mismo `details` y `hint` que 4.1 |
| 4.3, 4.4 | `rpc/editar_producto` con `{p_producto_id, p_nombre: "ZZ Prueba Ajeno"}`, producto de A y UUID aleatorio | `CF103`, y 4.4 igual a 4.3 |
| 4.5, 4.6 | `rpc/renombrar_categoria` con `{p_categoria_id, p_nombre: "ZZ Prueba Ajena"}`, categoría de A y UUID aleatorio | HTTP 400, `CF104`, y 4.6 igual a 4.5 |

### Caso 5. Lecturas de A: 0 filas

| Caso | Llamada | Esperado |
|---|---|---|
| 5.1 a 5.3 | `GET productos`, `categorias`, `registros_precio` con `negocio_id=eq.<ID_NEGOCIO_A>` | 200, `[]` |
| 5.4 a 5.6 | `GET productos?id=eq.<ID_PRODUCTO_A>`, `categorias?id=eq.<ID_CATEGORIA_A>`, `registros_precio?producto_id=eq.<ID_PRODUCTO_A>` | 200, `[]` |
| 5.7 | `GET empleados_negocios?negocio_id=eq.<ID_NEGOCIO_A>` | 200, `[]` (cada usuario solo ve su propia membresía) |
| 5.8, 5.9 | `rpc/historial_precios_producto` con producto de A y con UUID aleatorio | HTTP 400, `CF103`, y 5.9 igual a 5.8 |

```js
(async () => {
  const ACTOR = 'Administrador B';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';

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

  const llamar = async (metodo, ruta, cuerpo, representacion) => {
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
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque 1 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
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

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;
  const rpcError = (code) => (r) => r.http === 400 && r.code === code;
  const huella = (r) => JSON.stringify([r.http, r.code, r.message, r.details, r.hint]);

  const pedirIds = () => {
    const texto = prompt('Pega el JSON copiado por el Bloque 1 (producto_a, categoria_a, negocio_a):');
    let o = null;
    try {
      o = JSON.parse(texto);
    } catch {
      throw fallo('El texto pegado no es un JSON válido.');
    }
    for (const k of ['producto_a', 'categoria_a', 'negocio_a']) {
      if (!UUID_RE.test(String(o?.[k]))) throw fallo('Falta el campo ' + k + ' o no tiene formato UUID.');
    }
    return o;
  };

  // Llama una función con un recurso de A y con un UUID aleatorio: la respuesta debe ser idéntica.
  const parRpc = async (casoReal, casoFalso, funcion, params, campo, idReal, code) => {
    const real = await paso(
      casoReal,
      'POST rpc/' + funcion + ' (recurso de A)',
      () => llamar('POST', 'rpc/' + funcion, { ...params, [campo]: idReal }),
      rpcError(code),
    );
    const huellaReal = huella(real);
    await paso(
      casoFalso,
      'POST rpc/' + funcion + ' (UUID inexistente)',
      () => llamar('POST', 'rpc/' + funcion, { ...params, [campo]: crypto.randomUUID() }),
      (r) => rpcError(code)(r) && huella(r) === huellaReal,
    );
  };

  try {
    iniciar();
    const ids = pedirIds();
    const P = ids.producto_a;
    const C = ids.categoria_a;
    const N = ids.negocio_a;

    const miembro = await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) =>
        lista(1)(r) &&
        UUID_RE.test(String(r.datos[0].negocio_id)) &&
        r.datos[0].negocio_id !== N &&
        r.datos[0].rol === 'administrador',
    );
    const B = miembro.datos[0].negocio_id;
    await paso(
      '0.2',
      'GET negocios (propio, no es ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + B),
      (r) => lista(1)(r) && typeof r.datos[0].nombre === 'string' && r.datos[0].nombre !== 'ZZ Prueba A',
    );
    await paso('0.3', 'GET productos (propio catálogo, control positivo)', () => llamar('GET', 'productos?select=id&negocio_id=eq.' + B), lista(0));

    // Caso 4: funciones con recursos de A.
    await parRpc('4.1', '4.2', 'cambiar_precio_producto', { p_precio_nuevo: '60.00' }, 'p_producto_id', P, 'CF103');
    await parRpc('4.3', '4.4', 'editar_producto', { p_nombre: 'ZZ Prueba Ajeno' }, 'p_producto_id', P, 'CF103');
    await parRpc('4.5', '4.6', 'renombrar_categoria', { p_nombre: 'ZZ Prueba Ajena' }, 'p_categoria_id', C, 'CF104');

    // Caso 5: lecturas de A.
    await paso('5.1', 'GET productos (negocio A)', () => llamar('GET', 'productos?select=id&negocio_id=eq.' + N), lista(0));
    await paso('5.2', 'GET categorias (negocio A)', () => llamar('GET', 'categorias?select=id&negocio_id=eq.' + N), lista(0));
    await paso('5.3', 'GET registros_precio (negocio A)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(0));
    await paso('5.4', 'GET productos (id de A)', () => llamar('GET', 'productos?select=id&id=eq.' + P), lista(0));
    await paso('5.5', 'GET categorias (id de A)', () => llamar('GET', 'categorias?select=id&id=eq.' + C), lista(0));
    await paso('5.6', 'GET registros_precio (producto de A)', () => llamar('GET', 'registros_precio?select=id&producto_id=eq.' + P), lista(0));
    await paso('5.7', 'GET empleados_negocios (negocio A)', () => llamar('GET', 'empleados_negocios?select=id&negocio_id=eq.' + N), lista(0));
    await parRpc('5.8', '5.9', 'historial_precios_producto', {}, 'p_producto_id', P, 'CF103');
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
  } finally {
    console.table(resultados);
  }
})();
```

Los Casos 4 y 5 por REST demuestran lo concluyente: el Administrador B no puede
leer ni modificar recursos reales de A y no distingue un recurso ajeno de uno
inexistente. Las lecturas con catálogo vacío no prueban aislamiento por sí solas
(ver "Alcance de la evidencia").

## Bloque 4. Administrador A: verificación posterior

Sesión: Administrador A (perfil 1). Pegar el JSON del portapapeles cuando el
bloque lo pida. Si el portapapeles ya no lo conserva, detenerse y avisar; no
repetir el Bloque 1.

| Caso | Llamada | Esperado |
|---|---|---|
| 0.1, 0.2 | Membresía y negocio (`ZZ Prueba A`) | 200, 1 fila cada una, rol `administrador` |
| 4.1 | `GET productos` de A | 200, 1 fila: activo, precio `'50.00'`, nombre `ZZ Prueba Producto 1`, con su categoría |
| 4.2 | `GET categorias` de A | 200, 1 fila con su nombre `ZZ Prueba Categoria` |
| 4.3 | `GET registros_precio` de A | 200, 1 fila |
| 4.4 | `rpc/historial_precios_producto` | 200, 1 fila: `precio_nuevo` `'50.00'`, `precio_anterior` nulo |

Con 1 producto y 1 categoría en total, queda comprobado que el empleado no creó
nada (los intentos de los casos 2 y 3 no dejaron filas).

```js
(async () => {
  const ACTOR = 'Administrador A';
  const resultados = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let url = '';
  let anon = '';
  let token = '';
  let ref = '';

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

  const llamar = async (metodo, ruta, cuerpo, representacion) => {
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
          ? 'Sin respuesta en una operación de escritura: su resultado es INCIERTO. No repitas el Bloque 1 ni ninguna escritura sin verificar antes la base con la consulta SQL final.'
          : 'Sin respuesta (tiempo agotado, error de red o redirección bloqueada). No se reintenta automáticamente.',
      );
      e.sinRespuesta = true;
      return e;
    };
    const control = new AbortController();
    init.signal = control.signal;
    const temporizador = setTimeout(() => control.abort(), 15000);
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

  const lista = (n) => (r) => r.http === 200 && Array.isArray(r.datos) && r.datos.length === n;

  const pedirIds = () => {
    const texto = prompt('Pega el JSON copiado por el Bloque 1 (producto_a, categoria_a, negocio_a):');
    let o = null;
    try {
      o = JSON.parse(texto);
    } catch {
      throw fallo('El texto pegado no es un JSON válido.');
    }
    for (const k of ['producto_a', 'categoria_a', 'negocio_a']) {
      if (!UUID_RE.test(String(o?.[k]))) throw fallo('Falta el campo ' + k + ' o no tiene formato UUID.');
    }
    return o;
  };

  try {
    iniciar();
    const ids = pedirIds();
    const P = ids.producto_a;
    const C = ids.categoria_a;
    const N = ids.negocio_a;

    await paso(
      '0.1',
      'GET empleados_negocios (propia)',
      () => llamar('GET', 'empleados_negocios?select=negocio_id,rol'),
      (r) => lista(1)(r) && r.datos[0].negocio_id === N && r.datos[0].rol === 'administrador',
    );
    await paso(
      '0.2',
      'GET negocios (nombre ZZ Prueba A)',
      () => llamar('GET', 'negocios?select=nombre&id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].nombre === 'ZZ Prueba A',
    );
    await paso(
      '4.1',
      'GET productos (A)',
      () => llamar('GET', 'productos?select=id,nombre,estado,categoria_id,precio:precio_vigente::text&negocio_id=eq.' + N),
      (r) =>
        lista(1)(r) &&
        r.datos[0].id === P &&
        r.datos[0].nombre === 'ZZ Prueba Producto 1' &&
        r.datos[0].estado === 'activo' &&
        r.datos[0].precio === '50.00' &&
        r.datos[0].categoria_id === C,
    );
    await paso(
      '4.2',
      'GET categorias (A)',
      () => llamar('GET', 'categorias?select=id,nombre&negocio_id=eq.' + N),
      (r) => lista(1)(r) && r.datos[0].id === C && r.datos[0].nombre === 'ZZ Prueba Categoria',
    );
    await paso('4.3', 'GET registros_precio (A)', () => llamar('GET', 'registros_precio?select=id&negocio_id=eq.' + N), lista(1));
    await paso(
      '4.4',
      'POST rpc/historial_precios_producto',
      () => llamar('POST', 'rpc/historial_precios_producto', { p_producto_id: P }),
      (r) =>
        lista(1)(r) &&
        r.datos[0].precio_nuevo === '50.00' &&
        r.datos[0].precio_anterior === null &&
        r.datos[0].producto_id === P,
    );
  } catch (e) {
    console.error('DETENIDO: ' + (e && e.propio ? e.message : 'error inesperado (' + (e && e.name) + ')'));
  } finally {
    console.table(resultados);
  }
})();
```

Al terminar: cerrar la pestaña de cada actor y copiar un texto inocuo para vaciar
el portapapeles. Recordar que el JWT de cada sesión sigue válido hasta su `exp`
aunque se cierre la sesión de la app.

## Alcance de la evidencia

Las lecturas desde A hacia B (catálogo de B vacío) son **complementarias** y no
son por sí solas evidencia concluyente de aislamiento: un catálogo vacío también
devolvería `[]` si el aislamiento fallara. Esa evidencia ya la dio la Parte B de
`supabase/diagnosticos/006_verificacion_posterior.sql` (aprobada el 01/12/2026),
que la comprobó con datos temporales reales en B dentro de una transacción con
`ROLLBACK`.

Lo concluyente por REST, con datos reales de A, es:

- El Empleado A no puede escribir (casos 2 y 3), ni modificar su rol.
- El Administrador B no puede leer ni modificar recursos reales de A y no
  distingue un recurso ajeno de uno inexistente (casos 4 y 5: mismo HTTP, mismo
  `code`, mismo `message`, `details` y `hint`).

### Casos que cubre solo la Parte B (con ROLLBACK)

El negocio real no tiene ni debe tener datos confirmados, por lo que no hay ids reales de B para probar por REST:

- Administrador A o Empleado A frente a recursos de B (matriz 1, 2, 3, 8): lectura y escritura con datos de B creados dentro de la transacción, en la Parte B (B4, B4b).
- Caso inverso con datos de A (B4c) y escritura directa incluido `TRUNCATE` (B2, B2a).
- Historial inmutable (B10) y atomicidad de los fallos (B9).

Las pruebas de concurrencia (carrera de reactivaciones con `CF107` y dos cambios de
precio simultáneos) son de la tarea 4.6 y están en `supabase/pruebas/4_6_concurrencia.md`.

## Consulta SQL final (solo lectura)

Ejecutar en el SQL Editor de Supabase, como propietario, después del Bloque 4.
Solo hace `SELECT`; no modifica nada. Identifica el negocio de prueba por su
nombre `ZZ Prueba A`, sin UUID literales. Todas las filas deben mostrar
`ok = true`.

```sql
SELECT x.comprobacion,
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
    SELECT 6, 'productos (total)', '1',
           (SELECT count(*)::text FROM public.productos)
    UNION ALL
    SELECT 7, 'productos en ZZ Prueba A', '1',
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
    SELECT 10, 'registros_precio (total)', '1',
           (SELECT count(*)::text FROM public.registros_precio)
    UNION ALL
    SELECT 11, 'registros_precio en ZZ Prueba A', '1',
           (SELECT count(*)::text
              FROM public.registros_precio r
              JOIN public.negocios n ON n.id = r.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 12, 'precio_vigente del producto de ZZ Prueba A', '50.00',
           (SELECT string_agg(p.precio_vigente::text, ',')
              FROM public.productos p
              JOIN public.negocios n ON n.id = p.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 13, 'productos fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.productos p
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = p.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 14, 'categorías fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.categorias c
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = c.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 15, 'registros_precio fuera de ZZ Prueba A', '0',
           (SELECT count(*)::text
              FROM public.registros_precio r
             WHERE NOT EXISTS (SELECT 1 FROM public.negocios n
                                WHERE n.id = r.negocio_id AND n.nombre = 'ZZ Prueba A'))
    UNION ALL
    SELECT 16, 'pedidos', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 17, 'pedidos: hash', 'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x
 ORDER BY x.orden;
```

Si alguna fila muestra `ok = false`, no continuar con la tarea 4.6 y avisar.

## Registro de resultados (sin datos personales)

Registrar en `tasks.md` / `design.md` solo esta tabla, con la fecha de ejecución,
copiada de las tablas `console.table` de cada bloque y de la consulta SQL final.
No incluir correos, UUID, tokens, claves ni cuerpos de respuesta.

| Caso | Actor | Llamada (tabla o función) | HTTP | Código | Filas devueltas o afectadas | Conforme |
|---|---|---|---|---|---|---|
| 1.1 | Empleado A | GET productos (negocio distinto de A) | 200 | n/a | 0 | sí/no |
| 2.1 | Empleado A | POST productos | 403 | 42501 | - | sí/no |
| 3.1 | Empleado A | POST rpc/crear_producto | 400 | CF102 | - | sí/no |
| 4.1 | Administrador B | POST rpc/cambiar_precio_producto (recurso de A) | 400 | CF103 | - | sí/no |
| ... | ... | ... | ... | ... | ... | ... |

Fecha de ejecución: `AAAA-MM-DD`. Registrar también cualquier desviación (por
ejemplo, un código distinto del esperado) y detener la prueba si algún intento de
escritura prohibida afectó una fila.
