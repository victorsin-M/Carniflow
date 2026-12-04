# Implementation Plan: Catálogo de Productos y Precios

## Overview

Implementación del módulo **Catálogo de Productos y Precios** de CarniFlow en cuatro bloques: (1) base de datos, migraciones, roles, RLS y seguridad; (2) servicios, lógica de negocio y pruebas automatizadas; (3) interfaz, navegación y accesibilidad; (4) integración, regresiones y validación manual. La arquitectura es la de `gestion-de-pedidos` (presentación → hooks → servicios → Supabase). El Rol (`administrador` / `empleado`) vive en la Membresía; toda escritura pasa por funciones SQL `SECURITY DEFINER` y el precio se maneja siempre como texto validado, nunca como `float`.

**Regla transversal de autorización:** ninguna tarea de este plan ejecuta SQL en Supabase, crea usuarios de prueba, asigna Administradores ni aplica migraciones sin autorización expresa de la usuaria. Las tareas 1.x solo crean archivos de texto en el repositorio. La ejecución real ocurre únicamente en el bloque 4, tarea por tarea y con autorización. Este plan no modifica `pedidos`, sus funciones, sus pruebas ni las dependencias del proyecto.

## Tasks

- [x] 1. Base de datos, migraciones, roles, RLS y seguridad
  - [x] 1.1 Crear los diagnósticos previos de solo lectura
    - Crear `supabase/diagnosticos/006_diagnosticos_previos.sql` con consultas únicamente `SELECT`: P1 (no existe la columna `rol` en `empleados_negocios`), P2 (no existen `categorias`, `productos`, `registros_precio`), P3 (conteo de membresías), P4 (disponibilidad de `gen_random_uuid()`), P5 (propietario de `crear_pedido`/`editar_pedido`, que debe tener `BYPASSRLS`)
    - Incluir D1 (propietario, `prosecdef` y `proconfig` de cada función de Pedidos y del Catálogo), D2 (`has_function_privilege` de `anon`, `authenticated` y `service_role` por función) y D3 (`relrowsecurity` y `relforcerowsecurity` por tabla)
    - Incluir la captura "antes" de Pedidos: `SELECT count(*)` y el hash `md5(string_agg(id::text || folio::text || estado || coalesce(importe::text,''), '' ORDER BY id))` sobre `pedidos`
    - Encabezado del archivo: "NO EJECUTAR sin autorización expresa de la usuaria"; el archivo no contiene `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `CREATE` ni `DROP`
    - _Requisitos: 13.4, 16.1, 18.7_

  - [x] 1.2 Crear `supabase/migrations/006_catalogo.sql`, parte de esquema y seguridad
    - Envolver en `BEGIN; ... COMMIT;`, idempotente (`IF NOT EXISTS`, `DROP POLICY IF EXISTS` seguido de `CREATE POLICY`)
    - Añadir `rol` a `empleados_negocios` (`TEXT NOT NULL DEFAULT 'empleado'`, `CHECK (rol IN ('administrador','empleado'))`); las membresías existentes quedan como `empleado` y ninguna se promueve
    - Crear `public.normalizar_texto_catalogo(TEXT)` (`IMMUTABLE`, `SET search_path = ''`, `translate` de vocales acentuadas y diéresis, la `ñ` se conserva distinta de `n`, colapso de espacios)
    - Crear `categorias`, `productos` (`NUMERIC(10,2)`, `CHECK (estado = 'inactivo' OR precio_vigente > 0)`, rango 0 a 9999999.99, `nombre_normalizado` y `sku_normalizado` como columnas generadas `STORED`, `UNIQUE (negocio_id, id)`, FK compuesta `(negocio_id, categoria_id)`) y `registros_precio` (FK compuesta `(negocio_id, producto_id)`, `secuencia` `GENERATED ALWAYS AS IDENTITY`)
    - Resolver el marcador de posición `CHECK (nombre_normalizado = ARRAY_LENGTH(...))` del borrador de `design.md`: no incluirlo; la columna generada basta
    - Índices: `idx_productos_negocio`, único parcial de nombre normalizado `WHERE estado = 'activo'`, único parcial de SKU normalizado `WHERE sku IS NOT NULL` (activos e inactivos), único de nombre de categoría normalizado y `idx_registros_precio_producto_secuencia (producto_id, secuencia DESC)` (reemplaza al antiguo `idx_registros_precio_producto_fecha`)
    - `ENABLE` y `FORCE ROW LEVEL SECURITY` en las tres tablas; políticas `lee_categorias_de_su_negocio`, `empleado_lee_productos_activos` (activos, o cualquier estado si `es_administrador()`) y `administrador_lee_historial_de_su_negocio`
    - `REVOKE INSERT, UPDATE, DELETE` a `PUBLIC`, `anon` y `authenticated` sobre las tres tablas; `GRANT SELECT` solo a `authenticated`
    - Crear antes de las políticas `membresia_actual()` y `es_administrador()` (`STABLE`, `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()`, `REVOKE ALL` a `PUBLIC`, `anon` y `service_role`, `EXECUTE` solo a `authenticated`), porque las políticas las usan
    - _Requisitos: 1.1, 1.2, 1.4, 2.1, 2.2, 2.7, 3.8, 4.4, 4.10, 6.1, 7.1, 8.1, 8.2, 8.10, 9.10, 10.6, 12.10, 16.1, 16.2, 16.3, 16.6, 16.7, 16.11, 17.1, 17.4, 19.5_

  - [x] 1.3 Completar `006_catalogo.sql` con funciones, trigger y bloque de verificación
    - Crear `crear_producto`, `editar_producto`, `cambiar_precio_producto`, `cambiar_estado_producto`, `crear_categoria`, `renombrar_categoria` e `historial_precios_producto`, todas `SECURITY DEFINER`, `SET search_path = ''`, objetos calificados por esquema, y con el Negocio y el Rol obtenidos solo de la Membresía con `auth.uid()` (nunca de parámetros)
    - Validar el precio como `TEXT` con la expresión `^[0-9]{1,8}(\.[0-9]{1,2})?$` sobre `btrim(...)` antes de cualquier `::numeric`, para rechazar `10.005` sin redondeo; precio mayor que 0 y no mayor que 9999999.99
    - `cambiar_precio_producto`: `SELECT ... FOR UPDATE`, precio anterior leído de la fila bloqueada, CF115 si el precio no cambia, CF117 si el producto está inactivo, un único `UPDATE` más un único `INSERT` en `registros_precio`
    - `cambiar_estado_producto`: idempotente sin tocar `actualizado_en`; CF114 al reactivar con precio 0.00; la violación del índice único parcial se traduce a CF107
    - `crear_producto` y `editar_producto`: la violación de unicidad se traduce a CF106 (nombre) o CF109 (SKU); `editar_producto` no toca unidad, precio ni estado y no inserta `registros_precio`; como su firma no recibe la unidad, la unidad es inmodificable por construcción (CF112 queda definido y traducido en el cliente, 7.9)
    - Asignar `actualizado_en = clock_timestamp()` (y `cambiado_en` del registro, tras el bloqueo `FOR UPDATE`) dentro de cada `UPDATE` de las funciones (sin trigger genérico, como decide el diseño)
    - Códigos CF101 a CF118 con la causa de la tabla del diseño; un producto o categoría de otro Negocio responde igual que uno inexistente (CF103 / CF104)
    - Crear `rechazar_modificacion_registro_precio()` y los triggers `trg_registros_precio_inmutable` (`BEFORE UPDATE OR DELETE`, por fila) y `trg_registros_precio_sin_truncate` (`BEFORE TRUNCATE`, por sentencia); un propietario administrativo aún puede deshabilitarlos con DDL autorizado
    - `REVOKE ALL ... FROM PUBLIC, anon, service_role` y `GRANT EXECUTE ... TO authenticated` por función
    - Bloque `DO $guard$` final: propietario de cada función nueva no es `anon`, `authenticated`, `authenticator` ni `service_role`; el propietario tiene `BYPASSRLS` o es superusuario (necesario por `FORCE`); `EXECUTE` efectivo solo para `authenticated`; RLS activo y forzado; ningún privilegio de escritura de cliente sobre las tres tablas ni sobre `empleados_negocios`; un fallo hace `RAISE EXCEPTION` con el nombre del objeto y revierte toda la migración
    - Terminar con `NOTIFY pgrst, 'reload schema';`
    - No modificar `pedidos`, `negocios`, `crear_pedido`, `editar_pedido` ni `marcar_pedido_preparado`
    - _Requisitos: 1.3, 1.5, 1.6, 1.7, 1.8, 1.9, 2.4, 2.5, 2.6, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 6.4, 6.5, 6.6, 6.7, 6.11, 7.5, 7.9, 8.3, 8.4, 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.17, 10.2, 10.7, 11.3, 11.4, 11.7, 11.12, 11.13, 12.1, 12.2, 12.5, 12.9, 12.13, 12.14, 13.1, 13.2, 13.3, 16.4, 16.5, 16.8, 17.2, 17.3, 19.1, 19.2, 19.3, 19.4, 19.6, 19.7, 19.8, 19.11_

  - [x] 1.4 Crear `supabase/migrations/007_endurecer_negocio_del_empleado.sql`
    - `CREATE OR REPLACE FUNCTION public.negocio_del_empleado()` con `SET search_path = ''`, `public.empleados_negocios` y `auth.uid()` calificados; misma firma, mismo resultado, mismo propietario y `EXECUTE` solo para `authenticated`
    - Bloque `DO` de verificación: (A) firma sin cambios, (B) propietario igual al previo (comparado con el valor capturado en un diagnóstico de la tarea 1.1), (C) `EXECUTE` efectivo solo para `authenticated`, (D) `proconfig` contiene `search_path=""`; un fallo revierte la migración
    - Documentar en el encabezado las pruebas de regresión manuales posteriores (Pedidos de un empleado de prueba: lectura, `crear_pedido`, `editar_pedido`, `marcar_pedido_preparado`)
    - Transacción `BEGIN`/`COMMIT`, independiente de `006` para poder autorizarla y revertirla por separado
    - _Requisitos: 13.3, 13.4, 18.1, 18.6_

  - [x] 1.5 Crear el script de verificación SQL posterior a la migración
    - Crear `supabase/verificacion/006_007_verificacion.sql` con solo lecturas, más el bloque de intentos de escalamiento que se ejecuta dentro de una transacción con `ROLLBACK` final
    - Pedidos: `count(*)` y hash de `pedidos` para comparar con la captura "antes" de la tarea 1.1; las dos salidas deben coincidir
    - Privilegios efectivos: `has_table_privilege` y `has_function_privilege` por rol (`anon`, `authenticated`, `service_role`) sobre las tres tablas y las nueve funciones; confirmar solo `SELECT` en tablas y `EXECUTE` solo para `authenticated`
    - Estructura: columnas, restricciones, índices únicos parciales, RLS y FORCE, políticas, propietario y `BYPASSRLS`, `proconfig` de cada función
    - Casos compartidos de normalización: consultar `public.normalizar_texto_catalogo()` con la misma lista que `src/utils/casosNormalizacionCatalogo.js` (tarea 2.5) y mostrar el resultado esperado junto al obtenido
    - Intentos de escalamiento (con `SET LOCAL ROLE authenticated` y reclamos de un usuario de prueba): `UPDATE empleados_negocios SET rol = 'administrador'`, `INSERT` directo en `productos`, `UPDATE` y `DELETE` en `registros_precio`; todos deben fallar
    - Idempotencia: instrucción para reejecutar `006` y comprobar que no duplica objetos ni cambia datos
    - Encabezado: "NO EJECUTAR sin autorización expresa de la usuaria"
    - _Requisitos: 1.4, 1.9, 9.10, 12.10, 13.4, 16.2, 16.3, 16.6, 16.7, 18.6_

  - [x] 1.6 Documentar el procedimiento para asignar el primer Administrador
    - Crear `supabase/admin/asignar_primer_administrador.sql` con la sentencia `UPDATE public.empleados_negocios SET rol = 'administrador'` usando marcadores `<correo_autorizado>` y `<negocio_id_autorizado>` (sin valores reales) y la consulta de verificación posterior
    - Añadir una consulta de solo lectura que liste los Negocios con membresías y ningún Administrador (condición de despliegue 18.4)
    - Encabezado: ejecución solo fuera del navegador, con privilegios de propietario y con autorización expresa de la usuaria; ningún código del frontend lo invoca
    - _Requisitos: 1.2, 1.3, 18.4, 18.5_

- [x] 2. Servicios, lógica de negocio y pruebas automatizadas
  - [x] 2.1 Implementar `src/utils/precio.js`
    - `PATRON_PRECIO = /^[0-9]{1,8}(\.[0-9]{1,2})?$/`, `validarPrecioTexto(texto, { permitirCero })` que devuelve `{ ok, mensaje? }` con mensajes en español (vacío, no numérico, negativo, más de 2 decimales, mayor que el máximo), validando solo sobre el texto y sin `parseFloat`
    - `normalizarPrecioTexto(texto)` (devuelve texto con 2 decimales, por ejemplo `"189.50"`) y `formatearPrecio(precio, unidadVenta)` (`$1,250.00 / pieza`, `$189.50 / kg`, `$320.00 / paquete`; sin unidad si no se indica), con aritmética de enteros/cadenas, sin `float`
    - Pruebas de ejemplo en `src/utils/precio.test.js`: `0.01`, `9999999.99`, `0.00` (solo con `permitirCero`), rechazo de `10.005`, `-1`, `NaN`, `Infinity`, `1,000.00`, `1e3` y vacío
    - _Requisitos: 3.6, 3.7, 4.2, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.9_

  - [x] 2.2 Escribir la prueba de propiedad de validación de precio
    - **Property 1: Validación de precio coincide con las reglas del Requisito 8**
    - Archivo `src/utils/precio.property.test.js`, `fast-check`, mínimo 100 casos; generar textos arbitrarios y textos cercanos al formato (con signo, separador de miles, notación exponencial, tres decimales, espacios, `NaN`, `Infinity`), y comparar con un oráculo independiente basado en enteros
    - Incluir el rechazo explícito de más de 2 decimales sin redondeo (por ejemplo `10.005`)
    - Etiqueta `// Feature: catalogo-de-productos, Property 1`
    - **Valida: Requisitos 3.6, 3.7, 8.2, 8.3, 8.4, 8.9**

  - [x] 2.3 Escribir la prueba de propiedad de ida y vuelta del precio
    - **Property 2: Formato de precio es el inverso de la validación (round-trip)**
    - En `src/utils/precio.property.test.js`; para todo precio válido (0.00 a 9,999,999.99, hasta 2 decimales) comprobar que `normalizarPrecioTexto` seguido de `formatearPrecio` y de quitar `$`, comas y sufijo da el mismo valor numérico que el capturado; mínimo 100 casos
    - Etiqueta `// Feature: catalogo-de-productos, Property 2`
    - **Valida: Requisitos 4.2, 8.7, 8.8**

  - [x] 2.4 Implementar `src/utils/filtrosCatalogo.js`
    - Reexportar `normalizarTexto` desde `./filtrosPedido.js` (sin duplicarla ni modificar `filtrosPedido.js`)
    - `coincideBusquedaProducto` (cada palabra normalizada contenida en nombre o SKU, en cualquier orden), `filtrarPorCategoria` (`''` = todas, `'sin-categoria'`), `filtrarPorEstadoProducto` y `filtrarCatalogo` (intersección de las tres condiciones; el filtro de estado solo aplica a Administrador), `ordenarProductos` por nombre con `localeCompare('es', { sensitivity: 'base' })`
    - `PATRON_SKU = /^[A-Za-z0-9_-]{1,40}$/`, `validarSku` (vacío o solo espacios es "sin SKU", válido) y `normalizarSku` (`lower(trim)`)
    - Pruebas de ejemplo en `src/utils/filtrosCatalogo.test.js`: palabras en cualquier orden, `ñ` distinta de `n`, tildes, SKU en la búsqueda, `Sin categoría`
    - _Requisitos: 4.3, 5.2, 5.3, 5.4, 5.5, 5.7, 19.2, 19.3, 19.10_

  - [x] 2.5 Escribir la prueba de propiedad de normalización JS = SQL
    - **Property 3: Normalización de texto JS coincide con la normalización SQL en los casos del dominio**
    - Crear `src/utils/casosNormalizacionCatalogo.js` con la lista compartida de casos (vocales acentuadas, `ü`, `ñ` compuesta y descompuesta, mayúsculas, espacios redundantes) que también usa el script SQL de la tarea 1.5
    - En `src/utils/filtrosCatalogo.property.test.js`: reimplementar en JS `normalizar_texto_catalogo` a partir de la misma tabla de `translate`, y comprobar igualdad carácter por carácter con `normalizarTexto` para los casos compartidos y para combinaciones generadas con `fast-check` (mínimo 100 casos); documentar en el archivo que la equivalencia no es Unicode universal
    - Etiqueta `// Feature: catalogo-de-productos, Property 3`
    - **Valida: Requisitos 3.8, 5.3, 6.6, 16.11**

  - [ ]* 2.6 Escribir la prueba de propiedad de filtrado combinado
    - **Property 4: El filtrado combinado del Catálogo es la intersección exacta de sus condiciones**
    - En `src/utils/filtrosCatalogo.property.test.js`; generar listas de productos y filtros; un producto aparece si y solo si cumple búsqueda (nombre o SKU), categoría y estado a la vez; mínimo 100 casos
    - **Valida: Requisitos 5.2, 5.3, 5.5, 5.7, 19.10**

  - [ ]* 2.7 Escribir la prueba de propiedad de formato de SKU
    - **Property 5: Formato y validación de SKU**
    - En `src/utils/filtrosCatalogo.property.test.js`; `validarSku` acepta si y solo si, tras `trim`, el texto tiene 1 a 40 caracteres ASCII permitidos, o es vacío; mínimo 100 casos
    - **Valida: Requisitos 19.2, 19.3**

  - [x] 2.8 Implementar el modelo puro `src/utils/catalogoModelo.js`
    - Funciones puras en memoria que documentan las reglas del SQL: `puedeActivarNombre(productos, candidato, idPropio)` (unicidad solo contra activos), `aplicarCambioEstado(producto, estado)` (idempotente, rechaza precio 0.00 al activar), `aplicarCambioPrecio(historial, producto, precioNuevo)` y `ordenarHistorial(registros)` (`secuencia` descendente, criterio definitivo)
    - El modelo no es usado por la interfaz para decidir permisos; sirve de referencia ejecutable para las propiedades 6 a 8
    - Pruebas de ejemplo en `src/utils/catalogoModelo.test.js`
    - _Requisitos: 3.8, 9.3, 9.5, 10.2, 11.13, 12.9, 12.13, 12.14, 17.3_

  - [ ]* 2.9 Escribir la prueba de propiedad de unicidad y reactivación
    - **Property 6: Unicidad de nombre normalizado solo contra Productos activos (modelo en memoria)**
    - En `src/utils/catalogoModelo.property.test.js`; el alta o reactivación se rechaza si y solo si existe otro producto activo distinto con el mismo nombre normalizado; los inactivos nunca bloquean; mínimo 100 casos
    - **Valida: Requisitos 3.8, 11.4, 11.13, 12.13**

  - [ ]* 2.10 Escribir la prueba de propiedad de idempotencia del cambio de estado
    - **Property 7: Cambiar el estado de un Producto es idempotente**
    - En `src/utils/catalogoModelo.property.test.js`; aplicar el mismo cambio dos veces da el mismo producto (`precioVigente` y `actualizadoEn` iguales); mínimo 100 casos
    - **Valida: Requisitos 12.9**

  - [x] 2.11 Escribir la prueba de propiedad de la cadena del historial de precios
    - **Property 8: El historial de precios preserva la cadena de precio anterior/nuevo**
    - En `src/utils/catalogoModelo.property.test.js`; para toda secuencia de cambios válidos, ordenado del más reciente al más antiguo, el `precioNuevo` de cada registro es el `precioAnterior` del siguiente más reciente, el alta tiene `precioAnterior = null`, y el orden es estable con fechas iguales; mínimo 100 casos
    - **Valida: Requisitos 9.3, 9.5, 10.2, 10.4, 17.3**

  - [x] 2.12 Implementar `src/services/catalogoService.js`
    - Lecturas con columnas explícitas: `getProductos` (con `precio_vigente::text AS precio_vigente`) y `getCategorias`; mapeo a camelCase; sin filtro de Negocio en el cliente como mecanismo de seguridad
    - Funciones RPC `crearProducto`, `editarProducto`, `cambiarPrecioProducto` (el precio viaja como texto), `cambiarEstadoProducto`, `crearCategoria`, `renombrarCategoria` y `getHistorialPrecios` (`NULL` de usuario se muestra como "Usuario no disponible"); ninguna lanza excepciones y todas devuelven `{ data, error, incierto? }`
    - `clasificarErrorCatalogo`: CF101 a CF118 a su mensaje en español de la tabla del diseño, `incierto: true` ante fallas de red, mensaje genérico para cualquier otro código, sin exponer texto de PostgreSQL ni nombres de tablas; CF103 y CF104 con el mismo mensaje para recurso ajeno e inexistente
    - Pruebas en `src/services/catalogoService.test.js` y `catalogoService.errores.test.js`: un caso por código CF, mapeo de filas, el precio se envía como texto, `incierto`
    - Verificar que el código del frontend solo usa la clave pública (anon key)
    - _Requisitos: 2.9, 4.4, 4.10, 8.6, 9.15, 10.3, 14.10, 14.12, 16.8, 16.9, 16.10, 16.12, 16.13, 17.7_

  - [x] 2.13 Implementar `src/hooks/useRol.js` y `src/hooks/useCatalogo.js`
    - `useRol`: una consulta de solo lectura de `membresia_actual` al establecerse la Sesión; devuelve `{ rol, cargandoRol, errorRol }`; ante fallo o sin Membresía, `rol = null` y los controles de gestión se ocultan; se reinicia al cambiar de Sesión; nunca decide permisos de escritura
    - `useCatalogo`: estado `productos` (ya filtrados y ordenados), `categorias`, búsqueda y filtros conservados durante las recargas de la misma Sesión y reiniciados al cambiar de Sesión, `cargando`, `errorCarga`, `sinNegocio`, `recargar` con tiempo máximo de 15 s (se conserva la lista previa si falla) y acciones de producto y categoría
    - Candados por producto (`operacionesEnCurso`: `editar`, `precio`, `estado`) que impiden operaciones simultáneas sobre el mismo producto; recarga completa tras cada operación propia (sin actualización optimista); tiempo máximo de 10 s en el cambio de estado; resultado `incierto` provoca recarga y mensaje sin afirmar el cambio; si la categoría filtrada deja de existir vuelve a `Todas las categorías`
    - Generación de sesión como en `usePedidos`: se descartan las respuestas de la Sesión anterior; si no hay Membresía no se consulta el Catálogo
    - Pruebas en `src/hooks/useRol.test.jsx` y `src/hooks/useCatalogo.*.test.jsx`: carga, error con lista previa, recarga manual, filtros por sesión, candados, resultado incierto, respuesta tardía de otra Sesión
    - _Requisitos: 1.10, 1.11, 4.7, 4.8, 4.9, 4.11, 5.12, 5.13, 9.13, 9.15, 9.16, 11.9, 12.12, 14.8, 14.9, 16.13_

- [x] 3. Interfaz, navegación y accesibilidad
  - [x] 3.1 Crear los componentes de búsqueda y filtros en `src/components/catalogo/`
    - `BusquedaCatalogo` (`maxLength=50`, acción "Limpiar búsqueda", Escape vacía la búsqueda y deja el foco en el campo), `FiltroCategoria` (`<select>` con `Todas las categorías`, cada categoría y `Sin categoría`) y `FiltroEstadoProducto` (`role="radiogroup"`, `Todos`/`Activos`/`Inactivos`, solo Administrador)
    - Región `aria-live` que anuncia el número de resultados 500 ms después del último cambio y omite el anuncio si el número no cambió
    - Mensajes "No hay productos registrados." y "Ningún producto coincide con la búsqueda o los filtros aplicados." (este último informativo, no error)
    - Pruebas de componentes: límite de 50 caracteres, Escape, anuncio con temporizadores simulados, filtro de estado oculto al Empleado
    - _Requisitos: 4.6, 5.1, 5.4, 5.6, 5.8, 5.9, 5.10, 5.11, 15.1_

  - [x] 3.2 Crear `ProductoFormPanel`
    - Panel `role="dialog"` con `aria-modal`, trampa de foco, Escape, devolución de foco y foco inicial en 300 ms como `PedidoFormPanel`; campos con `CampoTexto`, `CampoSelector` y `CampoTextarea` de `src/components/pedidos/campos/` (sin componentes de campo nuevos)
    - Alta: nombre, Unidad_Venta (selector "Kilogramo", "Pieza", "Paquete", sin opción seleccionada), precio, categoría, descripción y SKU opcional; edición: unidad y precio de solo lectura, sin enviarlos
    - Validación en cliente con `validarPrecioTexto` y `validarSku` (mensaje junto al campo, `aria-invalid`, `aria-describedby`, foco al primer campo inválido, envío bloqueado mientras persista el error); un solo envío a la vez con indicador de espera; en error de servidor permanece abierto con los datos y el mensaje del código CF
    - Pruebas de componente: alta válida, unidad obligatoria, precio inválido, SKU inválido, duplicado (CF106/CF109) con datos conservados, doble envío, edición sin cambiar el propio nombre
    - _Requisitos: 3.1, 3.10, 3.11, 3.12, 7.2, 7.3, 7.4, 7.8, 8.5, 11.2, 11.6, 11.8, 11.9, 11.11, 14.5, 15.3, 15.4, 15.5, 15.6, 15.7, 19.1, 19.3, 19.4_

  - [x] 3.3 Crear `PrecioFormPanel` y `HistorialPanel`
    - `PrecioFormPanel`: muestra Precio_Vigente (formato MXN) y unidad, campo de precio nuevo, motivo opcional de máximo 200 caracteres y confirmación explícita antes de enviar; validación con las mismas reglas del servidor; envío deshabilitado y sin otras ediciones del producto mientras la operación está en curso; conserva los valores ante error; al confirmar muestra el precio nuevo y mueve el foco al mensaje de confirmación con el nombre del producto
    - `HistorialPanel` (solo Administrador): lista del más reciente al más antiguo con `DD/MM/AAAA HH:mm` en la zona horaria del navegador, usuario o "Usuario no disponible", "Precio inicial" en el alta, precio nuevo, motivo o `—`; indicador de carga, error con "Reintentar" sin registros parciales; foco al abrir, Escape cierra y el foco vuelve a la acción que lo abrió
    - Pruebas de componente: validación y confirmación del precio, error con valores conservados, resultado incierto, historial con alta y cambios, usuario eliminado, reintento
    - _Requisitos: 8.5, 8.7, 9.11, 9.12, 9.13, 9.14, 9.15, 9.16, 10.2, 10.3, 10.4, 10.5, 10.8, 10.9, 10.10, 10.11, 15.4, 15.5, 15.6, 15.7_

  - [x] 3.4 Crear `GestorCategorias`
    - Lista de categorías del Negocio, acción "Renombrar" por categoría y campo para crear una nueva; validación de 1 a 50 caracteres y duplicado (CF106) con mensaje en español junto al campo
    - Sin eliminación de categorías; el panel sigue el mismo patrón de foco, Escape y devolución de foco; solo Administrador
    - Pruebas de componente: crear, renombrar, nombre inválido, duplicado, renombrar con solo cambio de mayúsculas
    - _Requisitos: 6.2, 6.3, 6.5, 6.6, 6.8, 6.10, 15.4, 15.5, 15.6, 15.7_

  - [x] 3.5 Crear `CatalogoPage`, `ProductosTable` y `ProductoRow` y conectar los paneles
    - `CatalogoPage` con encabezado, acción "Actualizar" (deshabilitada durante la consulta, conserva búsqueda y filtros), indicador de carga, error con "Reintentar" que conserva la lista previa, y remontaje con `key` al cambiar de Sesión
    - Tabla y fila: nombre, categoría o `Sin categoría`, unidad como texto, precio con `formatearPrecio` y unidad, SKU o `Sin SKU`, texto `Inactivo` solo para Administrador; orden por nombre en español
    - Controles solo para Administrador: "Registrar producto", "Gestionar categorías", y por fila Editar, Cambiar precio (oculto si está inactivo), Historial, Desactivar/Reactivar; el Empleado solo ve consulta, búsqueda y filtros; si el Rol no se puede determinar se ocultan los controles y se muestra el aviso
    - Desactivación con confirmación en la misma fila ("Confirmar" / "Cancelar" / Escape) sin invocar el servicio hasta confirmar; reactivación directa; errores CF107 y CF114 como mensajes; candado por producto reflejado en los botones
    - Abrir `ProductoFormPanel`, `PrecioFormPanel`, `HistorialPanel` y `GestorCategorias` con devolución de foco a la acción de origen, o al encabezado si ya no existe
    - Región `role="status"` para confirmaciones y `role="alert"` para errores
    - Pruebas de página: vista Empleado (sin controles de gestión), vista Administrador, alta, edición, cambio de precio, desactivar/reactivar, estados de carga, error y vacío, recarga manual
    - _Requisitos: 3.2, 3.11, 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 4.8, 4.11, 6.8, 9.13, 10.1, 11.1, 11.6, 12.3, 12.4, 12.6, 12.7, 12.8, 12.11, 12.12, 14.7, 14.9, 14.11, 15.8, 15.9, 15.10, 19.9_

  - [x] 3.6 Crear la navegación y conectarla en `App.jsx`
    - Crear `src/components/layout/Navegacion.jsx` con exactamente dos destinos, "Pedidos" y "Catálogo", con `aria-current="page"` e indicador visual distinto del color (subrayado o negrita)
    - Crear `ContenidoAutenticado` (estado `'pedidos' | 'catalogo'`, inicial `pedidos`) que mantiene `PedidosPage` y `CatalogoPage` montadas a la vez en dos contenedores hermanos y alterna `hidden`, sin librería de rutas; sin Membresía no se muestra la Navegación ni se invoca `useCatalogo`
    - Mínimo cambio en `App.jsx` y sin modificar ningún archivo de `src/components/pedidos/` ni de `src/hooks/usePedidos*`; el cambio de módulo toma como máximo 300 ms
    - Pruebas: dos destinos, destino inicial Pedidos, alternar sin remontar `PedidosPage`, cuenta sin Membresía, cambio de Sesión; verificar que `App.auth.test.jsx` sigue pasando sin cambios
    - _Requisitos: 13.5, 13.6, 14.1, 14.2, 14.3, 14.4, 14.8, 14.9, 17.6_

  - [x] 3.7 Revisar accesibilidad y completar las pruebas de la interfaz
    - Verificar con pruebas: Tab en orden visual, foco visible, etiquetas visibles y campos obligatorios marcados, foco inicial de paneles en 300 ms, trampa de foco, Escape, devolución de foco, `aria-describedby` y `aria-invalid`, `role="status"` y `role="alert"`, estado y unidad como texto
    - Revisar contraste (4.5:1 texto normal, 3:1 texto grande y foco) usando solo la paleta `#A82D32`, `#F7F3ED`, `#242424` y `#39775A` más blanco y los tonos de `src/index.css`; sin desplazamiento horizontal de la página entre 768 px y 1023 px
    - Aplicar `lang="es"` y `translate="no"` en el Catálogo con el mismo criterio que Pedidos; si ya se cubren desde `index.html`, no duplicar
    - Registrar como pendiente la verificación manual con NVDA y Safari (no se declara conformidad WCAG completa)
    - _Requisitos: 14.5, 14.6, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13_

- [ ] 4. Integración, regresiones y validación manual
  - [x] 4.1 Ejecutar la suite completa, lint y build
    - Ejecutar `npm test` (una sola ejecución), el lint y el build; la línea base de Pedidos es 1031/1031 pruebas en 43 archivos, sin modificar ni omitir ninguna prueba de Pedidos, y las pruebas nuevas del Catálogo con 0 fallidas
    - Corregir en el código del Catálogo cualquier fallo; no editar pruebas de Pedidos ni dependencias; si `PedidosPage.zona.test.jsx` falla de forma aislada, repetir y registrar el hallazgo
    - Confirmar que ningún archivo del frontend ni variable expuesta contiene la clave `service_role`
    - _Requisitos: 13.6, 16.12, 16.13, 16.14, 17.6_

  - [ ] 4.2 Aplicar las migraciones 006 y 007 en Supabase (solo con autorización expresa)
    - Solicitar a la usuaria autorización expresa y por escrito antes de cada paso; sin autorización no se ejecuta nada y la tarea queda pendiente
    - Orden obligatorio (pasos 1 a 5 del procedimiento de integración de `design.md`), cada paso individual y con autorización: (1) diagnósticos previos de solo lectura (1.1) y captura "antes" de `pedidos` (B1: conteo y hash de todas las columnas) con la copia de desarrollo o el proyecto indicado por la usuaria **[paso (1) ejecutado por la usuaria en Supabase, PostgreSQL 17: base sin `rol` ni tablas del Catálogo, 1 membresía y 1 negocio, propietario `postgres` (con `BYPASSRLS`) de `negocio_del_empleado` y demás funciones, línea base B1 de 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45`]**; (2) aplicación individual de `006` **[paso (2) aplicado por la usuaria]**; (3) verificación de solo lectura, Parte A del script de la tarea 1.5 (las comprobaciones que dependen de `007` muestran "pendiente hasta 007" en lugar de fallar) y reejecución de `006` para comprobar la idempotencia **[paso (3) verificado por la usuaria en PostgreSQL 17.11 (usuario postgres con BYPASSRLS, zona horaria UTC): V1 10 pedidos con hash intacto `eccb509162e2a886c6885b9c2467be45`; V2 tres tablas creadas, propietario postgres, RLS activo y forzado, columna `rol` text NOT NULL DEFAULT 'empleado', 1 membresía, 1 empleado, 0 administradores, 0 roles inválidos; V3 96/96 comprobaciones de privilegios por tabla, 0 privilegios por columna no autorizados, MAINTAIN revocado para anon y authenticated; V4 15 funciones de postgres con BYPASSRLS, 13 SECURITY DEFINER y 14 con search_path vacío (`negocio_del_empleado` conserva `public, pg_temp`, pendiente hasta 007); V5 60/60 comprobaciones de EXECUTE; V6 10 índices válidos y listos; V7 ambos triggers habilitados (tipos 27 y 34); V8 8 políticas RLS correctas con las 5 originales conservadas; V9 comprobación compacta independiente de 20 casos de normalización en PostgreSQL, 20/20, y el V9 completo de 36 casos sigue pendiente; la reejecución de `006` para idempotencia no consta en lo registrado]**; la tarea 4.1 se cerró con 1473/1473 pruebas, lint y build correctos; (4) aplicación individual de `007` (aborta con `REQUISITO_FALTANTE` si `006` no está aplicada) **[paso (4): 007 aplicada con éxito en Supabase, hecho registrado por la usuaria con autorización expresa]**; (5) verificación de solo lectura, Parte A otra vez, y comparación del conteo y el hash de `pedidos` con B1 **[paso (5) verificado por la usuaria (hecho registrado con autorización expresa): verificación agrupada posterior a 007 56/56; V9 completo 36/36 en PostgreSQL; 15/15 funciones con propietario postgres, BYPASSRLS y search_path vacío (incluida `negocio_del_empleado`); 13 SECURITY DEFINER ejecutables por authenticated; las 2 auxiliares (`normalizar_texto_catalogo` y la función del trigger) no son SECURITY DEFINER ni ejecutables por clientes; 0 funciones ejecutables por anon, PUBLIC o service_role; 8 políticas RLS con nombres, roles, operaciones, condiciones y restricciones conservados; 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` intacto; 1 membresía, 1 empleado, 0 administradores, 0 roles inválidos; 0 productos, categorías y registros de precio; ambos triggers de inmutabilidad habilitados. El riesgo heredado del search_path de `negocio_del_empleado` queda resuelto en la base, pendiente solo la regresión manual de Pedidos (tarea 4.7) para darlo por cerrado según 4.9]**. **Fechas:** `006` aplicada el 29/11/2026 (paso 2); `007` aplicada el 30/11/2026 (paso 4). **Criterio de 4.2 aún no satisfecho (por eso 4.2 sigue abierta):** solo la reejecución de `006` para comprobar la idempotencia (Requisito 16.3), que no consta; decisión de la usuaria: se hará después en un entorno aislado (no en producción), sin eliminar el Requisito 16.3
    - Si el bloque `DO` de verificación falla, no continuar: registrar el error y consultar a la usuaria
    - Registrar fecha, proyecto, resultado y salida de cada verificación
    - _Requisitos: 13.4, 16.1, 16.2, 16.3, 16.4, 18.6_

  - [x] 4.3 Asignar el primer Administrador de cada Negocio (solo con autorización expresa)
    - Paso (6) del procedimiento de integración, posterior a la verificación de `007` (paso 5): con la autorización de la usuaria y los datos reales confirmados por ella, ejecutar el procedimiento de la tarea 1.6 fuera del navegador **[paso (6) realizado el 30/11/2026 en Supabase con autorización expresa y verificación previa del SHA-256 del script. Se ejecutó una adaptación de la Parte 2 de `supabase/admin/asignar_primer_administrador.sql` con comprobaciones adicionales (UUID exacto de la membresía, correo confirmado y ausencia previa de administradores). Resultados, 11/11 comprobaciones posteriores conformes: membresías 1; administradores 1; empleados 0; roles inválidos 0; cuenta correcta true; negocios sin administrador 0 (condición de despliegue 18.4 satisfecha); pedidos 10 con hash `eccb509162e2a886c6885b9c2467be45` intacto; categorías 0; productos 0; registros de precio 0. La adaptación ejecutada no está versionada en el repositorio porque contiene datos reales]**
    - Confirmar con la consulta de verificación que todo Negocio con membresías tiene al menos un Administrador; si no, el despliegue no está permitido
    - _Requisitos: 1.2, 1.3, 18.4, 18.5_

  - [x] 4.4 Revisar las funciones existentes y nuevas contra la Base_Datos real
    - Revisión formal de solo lectura entre el paso (6) y el paso (7): D1, D2 y D3 ya se capturaron en los pasos (1) y (5); con autorización, ejecutarlos de nuevo tras asignar el primer Administrador (solo lectura) y revisar propietario, `search_path`, `EXECUTE` efectivo, uso de `auth.uid()` y comportamiento real de `negocio_del_empleado`, `crear_pedido`, `editar_pedido`, `marcar_pedido_preparado` y las nueve funciones del Catálogo
    - Registrar el resultado con la fecha de la revisión; sin esta revisión el despliegue no está permitido
    - **Evidencia que se reutiliza (no se repite D1 a D3):** verificación posterior a `007` (56/56), 15/15 funciones con propietario `postgres`, `BYPASSRLS` y `search_path` vacío, 13 `SECURITY DEFINER` ejecutables solo por `authenticated`, 0 funciones ejecutables por `anon`, `PUBLIC` o `service_role`, 8 políticas conservadas, RLS activo y forzado, triggers de tipos 27 y 34, V9 36/36 y pedidos 10 con hash `eccb509162e2a886c6885b9c2467be45`. Asignar el primer Administrador es un cambio de datos, no de DDL: no altera propietarios, `search_path`, ACL ni políticas, así que no hace falta repetir D1 a D3
    - **Qué añade la consulta nueva** (`supabase/diagnosticos/4_4_revision_funciones.sql`, una sola sentencia `SELECT` de solo lectura, sin datos personales, solo con autorización expresa): por cada una de las 13 funciones `SECURITY DEFINER`, si usa `auth.uid()`, si recibe parámetros de negocio o rol (solo `crear_pedido` debe recibirlo, `p_negocio_id`, y verifica la membresía), si deriva el negocio de la membresía, el `md5` de su definición (registra la versión revisada y detecta cambios futuros) y `ok`
    - **Comportamiento real:** no puede comprobarse con lectura; se verifica en la tarea 4.5 con la Parte B de `006_verificacion_posterior.sql` (aislamiento, CF102, CF103, CF104, escrituras directas rechazadas, atomicidad)
    - 4.4 se cierra cuando se registren, con fecha, el resultado de `4_4_revision_funciones.sql` (13 filas con `ok = true`) y el de la Parte B. **Registrado el 30/11/2026 (ejecutado por la usuaria en Supabase):** `4_4_revision_funciones.sql` dio 13/13 funciones con `ok = true`, 13/13 con `usa_auth_uid = true`, 13/13 con `deriva_negocio_de_membresia = true`; solo `crear_pedido` recibe el negocio como parámetro, como se esperaba; las 13 devolvieron su MD5 de definición (la usuaria los conserva fuera del repositorio, no se transcriben); 0 comprobaciones fallidas. 4.4 sigue abierta hasta registrar la Parte B (tarea 4.5)
    - **Parte B registrada el 01/12/2026 (ejecutada en Supabase con autorización expresa):** versión revisada de `supabase/diagnosticos/006_verificacion_posterior.sql` (1676 líneas, SHA-256 `FFC15C4D04DBA2E09D54D85B10BBDF90F448670B0CD171C0E06C200D60D9964A`). Primer intento: detenido correctamente por B0 (`FALLO PARAMETROS`) por marcadores UUID sin sustituir; sin efectos (transacción revertida). Segundo intento con los UUID correctos: `[{"resultado":"PARTE B APROBADA"}]`; B12 alcanzado y las 17 marcas comprobadas (b0b, b1, b2, b2a, b3, b4, b4b, b4c, b5, b6, b7, b7b, b8, b9, b10, b10b, b11); terminó con `ROLLBACK`. Los 115 `NOTICE` individuales no se contaron a mano: la aprobación se acredita por B12 y por la ausencia de errores. Parte C5: 9/9 aprobadas (2 negocios, 3 membresías, 2 administradores, 1 empleado, 0 productos, 0 categorías, 0 registros de precio, 10 pedidos, hash `eccb509162e2a886c6885b9c2467be45` intacto). **Conclusión: 4.4 queda verificada contra la base real y cumple su criterio de cierre** (resultado de `4_4_revision_funciones.sql` más el de la Parte B)
    - _Requisitos: 16.4, 16.5, 18.1, 18.7_

  - [x] 4.5 Verificar el aislamiento real entre Negocios con usuarios de prueba
    - Paso (7): solo con autorización expresa de la usuaria para crear dos Negocios de prueba (A y B), cada uno con un Administrador y un Empleado de prueba, sin datos reales (los Administradores de prueba reciben su rol con el procedimiento de la tarea 1.6, autorizado aparte)
    - **Subpaso de creación del negocio de prueba: HECHO (evidencia parcial del paso (7)).** Creación del negocio "ZZ Prueba A" y sus dos membresías (`supabase/pruebas/4_5_crear_datos_prueba.sql`, SHA-256 `6AE266AFDD72333F97003A3F70A80C6C90FCE56A6E5D152853925FEAAD7D4BE6`, verificado antes de ejecutar), ejecutada con autorización expresa en Supabase el 01/12/2026 a las 12:09 p. m., hora del centro de México. Parte 1 (verificación previa) aprobada: 1 negocio, 1 membresía, 1 administrador, 0 negocios "ZZ Prueba A"; las dos cuentas de prueba existen, con correo confirmado y 0 membresías. Parte 2 ejecutada correctamente (`BEGIN` … `COMMIT`). Verificación posterior: 13/13 comprobaciones aprobadas. Estado resultante: 2 negocios; 3 membresías; 2 administradores; 1 empleado; 1 negocio "ZZ Prueba A" con 2 membresías (Administrador A como administrador y Empleado A como empleado); el Administrador B (administrador real) conserva su membresía original; 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` intacto; 0 productos, 0 categorías y 0 registros de precio. Siguiente paso: Partes B y C de `supabase/diagnosticos/006_verificacion_posterior.sql` (pendientes de autorización). Nota: en la Parte C, C3 debe mostrar ahora administrador 2 y empleado 1 (no el estado anterior a la creación)
    - **Partes B y C de `006_verificacion_posterior.sql`: HECHAS el 01/12/2026 (evidencia parcial del paso (8)), ejecutadas en Supabase con autorización expresa.** Versión revisada de 1676 líneas, SHA-256 `FFC15C4D04DBA2E09D54D85B10BBDF90F448670B0CD171C0E06C200D60D9964A`. Revisión previa a la ejecución: B7b (visibilidad de inactivos por rol), B6 (exactamente 2 registros), B9 (conteos completos del negocio A), B10b (como `authenticated`, con `WITH ORDINALITY` y 4 registros), B11 (como propietario, con instantánea de B0b), comparaciones con `IS DISTINCT FROM`, B12 con 17 marcas y C5 con estado global. Parte B, primer intento: detenido correctamente por B0 (`FALLO PARAMETROS`) por marcadores UUID sin sustituir; sin efectos (transacción revertida). Parte B, segundo intento con los UUID correctos (Negocio A = "ZZ Prueba A" con Administrador A y Empleado A; Negocio B = negocio real con su administrador como Administrador B): `[{"resultado":"PARTE B APROBADA"}]`; B12 alcanzado y las 17 marcas comprobadas (b0b, b1, b2, b2a, b3, b4, b4b, b4c, b5, b6, b7, b7b, b8, b9, b10, b10b, b11); terminó con `ROLLBACK`. Los 115 `NOTICE` individuales no se contaron a mano: la aprobación se acredita por B12 y por la ausencia de errores. Parte C5: 9/9 aprobadas (2 negocios, 3 membresías, 2 administradores, 1 empleado, 0 productos, 0 categorías, 0 registros de precio, 10 pedidos, hash `eccb509162e2a886c6885b9c2467be45` intacto). **Pendiente para cerrar 4.5:** las pruebas REST (`supabase/pruebas/4_5_pruebas_rest.md`) y la limpieza. 4.2 sigue abierta: idempotencia de `006` y `007` pendiente en un entorno aislado
    - **Pruebas REST (`supabase/pruebas/4_5_pruebas_rest.md`): HECHAS el 02/12/2026 (evidencia parcial del paso (8)), ejecutadas manualmente en Supabase con autorización expresa.** Versión de 1491 líneas, SHA-256 `A07B8416A06D249BE290F0651D199AFE363EB951EC796733623D43322A57ED40`; bloques `fetch` desde DevTools, un perfil de navegador por actor. Bloque 1 (Administrador A, preparación y controles positivos): 12/12. Bloque 2 (Empleado A, casos 1, 2 y 3): 26/26. Bloque 3 (Administrador B, casos 4 y 5): 18/18. Bloque 4 (Administrador A, verificación posterior): 6/6. Consulta SQL final de solo lectura: 17/17. Total: 79/79 comprobaciones aprobadas. Estado final: 2 negocios; 3 membresías (2 administradores, 1 empleado); 1 producto, 1 categoría y 1 registro de precio, exclusivamente en "ZZ Prueba A"; precio vigente 50.00; 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto; 0 datos de catálogo en el negocio real. Incidencias superadas: problemas temporales de DNS y la recuperación de contraseña de una cuenta de prueba (el enlace redirigía a la app, que no tiene formulario de nueva contraseña); resueltas sin cambios en el código ni en la base de la app, conservando UUID y membresías. Pendiente como funcionalidad futura (fuera del alcance de esta spec): recuperación de contraseña desde la interfaz (manejar `PASSWORD_RECOVERY` de `onAuthStateChange` y llamar a `auth.updateUser`). Datos de prueba conservados para la tarea 4.6 (concurrencia). **4.5 sigue abierta hasta la limpieza** (`supabase/pruebas/4_5_limpieza.sql`), que se ejecutará después de 4.6 (y 4.8 si aplica)
    - Paso (8): ejecutar las pruebas de comportamiento (Parte B y Parte C de `006_verificacion_posterior.sql`, que exigen `006` y `007` aplicadas y los usuarios de prueba) y la matriz del diseño: (1) Empleado A lee `productos`, `categorias` y `registros_precio` de B por REST directo: 0 filas; (2) Administrador A lee `registros_precio` de B: 0 filas; (3) Empleado A llama `cambiar_precio_producto` con un id de B: CF103, indistinguible de un id inexistente; (4) Empleado A llama `crear_producto`: CF102; (5) Empleado A intenta `UPDATE` de su `rol`: rechazado; (6) Empleado A lee `registros_precio` de su propio Negocio: 0 filas o denegación; (8) Administrador A usa una categoría de B: CF104
    - Repetir con cada Administrador y Empleado de ambos Negocios sobre las tres entidades, lectura y escritura, por REST y por RPC
    - Registrar cada caso con fecha; al terminar, desactivar los productos de prueba (sin borrar `registros_precio`). Los productos, la categoría y el historial de prueba persisten en el negocio de prueba
    - **Propuesta de ejecución (preparada, pendiente de autorización):** Negocio A = negocio de prueba nuevo "ZZ Prueba A" con 2 cuentas de prueba nuevas (Administrador A y Empleado A); Negocio B = el negocio real, con su administrador real como "Administrador B". Es seguro porque participa solo en (a) la Parte B, cuyas escrituras se descartan con `ROLLBACK`, (b) lecturas que deben devolver 0 filas del negocio A y (c) intentos de escritura sobre recursos de A que deben fallar sin escribir nada; nunca se crean datos confirmados en el negocio real. Las secuencias (identidad `secuencia`) avanzan aunque haya `ROLLBACK` (huecos inocuos); la Parte B no llama a funciones de Pedidos, así que `ultimo_folio` y los pedidos no cambian, y la Parte C lo comprueba (10 pedidos y hash)
    - **Archivos preparados** (ninguno se ha ejecutado): `supabase/pruebas/4_5_crear_datos_prueba.sql` (plantilla: paso manual de cuentas, Parte 1 de solo lectura, Parte 2 transaccional que crea el negocio y las 2 membresías, Parte 3 de verificación); `supabase/diagnosticos/006_verificacion_posterior.sql` (Parte B ampliada con TRUNCATE, lectura aislada B4b y sentido inverso B4c; Parte C con comprobación de pedidos y de filas `ZZ Verif`); `supabase/pruebas/4_5_pruebas_rest.md` (casos por la API real con sesión de Empleado A y Administrador B); `supabase/pruebas/4_6_concurrencia.md` (procedimiento de la tarea 4.6); `supabase/pruebas/4_5_limpieza.sql` (plantilla con el marcador `<UUID_NEGOCIO_PRUEBA_A>` obligatorio en todas las partes, validado contra el negocio real: Parte 2 desactiva los productos de prueba y elimina las 2 membresías, tras comprobar que las 2 cuentas solo tenían membresía en el negocio de prueba y no son autoras en otros negocios; Parte 2-bis opcional que solo eliminaría el negocio si no tuviera productos, categorías ni historial; Parte 3.a antes de borrar las cuentas y Parte 3.b después. Las 2 cuentas se ELIMINAN a mano en Authentication, no se bloquean, y su `cambiado_por` queda como "Usuario no disponible")
    - **Limpieza (`supabase/pruebas/4_5_limpieza.sql`): HECHA el 04/12/2026, ejecutada manualmente en Supabase con autorización expresa.** 723 líneas, SHA-256 `EDB6677A81513997A954FC42D0787E88FAE7AAF93B42F863F531BAA8426EC16B`, archivo sin modificar (marcadores sustituidos solo en el SQL Editor). Validaciones previas: 16/16. Parte 2 (transaccional): ejecutada correctamente tras un primer intento con error de sintaxis por ejecución incompleta del bloque (sin efectos: la transacción se revirtió). Parte 3.a: no consta evidencia independiente registrada. Ambas cuentas de prueba eliminadas en Authentication. Verificación final ampliada: 13/13 con `ok = true`. Estado final: 2 negocios; 1 membresía (administradora del negocio original); 0 cuentas y 0 membresías de prueba; 0 productos activos de prueba; 3 productos de prueba inactivos; 1 categoría y 6 registros de precio conservados en "ZZ Prueba A" (historial inmutable, el negocio no se puede eliminar); 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto. **Conclusión: 4.5 cerrada** (REST 79/79, Partes B y C aprobadas, limpieza y verificación final ampliada satisfactorias), con la salvedad de que la Parte 3.a no tiene evidencia independiente
    - **Datos persistentes y alcance de la limpieza:** con la estrategia aprobada quedan en el negocio de prueba 3 productos (inactivos), 1 categoría y 5 registros de precio inmutables; la alternativa mínima conserva al menos 1 producto con historial. Como `registros_precio` es inmutable y su clave foránea no tiene cascada (y los triggers nunca se deshabilitan), el negocio de prueba NO se puede eliminar: se conserva sin membresías. El negocio de prueba sin miembros no cuenta para la condición 18.4. Antes y después de crear el negocio se exige el estado exacto (1 negocio, 1 membresía administradora, 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45`)
    - _Requisitos: 1.4, 1.7, 1.8, 2.3, 2.4, 2.6, 2.8, 2.10, 10.6, 18.2, 18.3_

  - [-] 4.6 Probar la concurrencia del cambio de precio con dos sesiones
    - Paso (8), concurrencia, tras la Parte B y la matriz de aislamiento: con los usuarios de prueba autorizados, dos sesiones de Administrador del mismo Negocio cambian el precio del mismo producto al mismo tiempo (caso 7 de la matriz)
    - Procedimiento preparado en `supabase/pruebas/4_6_concurrencia.md` (no ejecutado): dos cambios de precio simultáneos con `cambiar_precio_producto` (ambos registrados, `precio_anterior` de cada registro igual al `precio_nuevo` del anterior por `secuencia`, precio actual igual al del último registro)
    - Carrera de dos reactivaciones: preparar por las RPC reales dos productos inactivos con el mismo nombre normalizado (`ZZ Carrera` y `  zz   CARRERA `) y reactivarlos a la vez con `cambiar_estado_producto`; la primera tiene éxito, la segunda falla con CF107, y queda exactamente 1 activo con ese nombre normalizado
    - Datos persistentes resultantes en el negocio de prueba: 3 productos, 1 categoría y 5 registros de precio
    - Registrar el resultado con fecha
    - **Pruebas de concurrencia e integridad (`supabase/pruebas/4_6_concurrencia.md`): HECHAS el 04/12/2026 (evidencia parcial del paso (8)), ejecutadas manualmente en Supabase con autorización expresa.** Versión de 1338 líneas, SHA-256 `3B453982954AD4D77DE4EC39E3C98A062658E6962262741D69F6A5022F168A9B`; Administrador A, bloques `fetch` desde DevTools. C1 (preparación de dos productos "ZZ Carrera" inactivos con el mismo nombre normalizado): 14/14. C2 (carrera de reactivación): 12/12; una solicitud HTTP 200 y la otra HTTP 400 CF107, según la validación del script; 1 activo y 1 inactivo. C3 (carrera de precios 61.00/62.00): 15/15; ambas HTTP 200; historial consistente por secuencia; precio vigente igual al último registro. Consulta SQL final de solo lectura: 24/24 con `ok = true`. Total: 65/65 filas conformes, incluidas 2 filas informativas de solapamiento de intervalos del cliente. Estado final: 2 negocios; 3 membresías; 3 productos; 1 categoría; 5 registros de precio; 0 eslabones rotos; 0 registros del catálogo fuera de "ZZ Prueba A"; 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto. **Alcance y limitaciones:** se probaron dos solicitudes concurrentes del mismo usuario (mismo JWT) como dos transacciones de PostgREST; NO se probaron dos sesiones autenticadas independientes, y los tiempos del cliente no confirman directamente el solapamiento de transacciones en PostgreSQL. Por eso **4.6 queda PARCIALMENTE completada (sigue `[-]`)**; completar esos dos puntos queda aplazado para después del hackathon. Datos de prueba conservados hasta la limpieza de 4.5 (`supabase/pruebas/4_5_limpieza.sql`, pendiente de autorización)
    - _Requisitos: 9.2, 9.5, 12.13, 17.3_

  - [-] 4.7 Regresión manual de Pedidos tras la migración 007
    - Paso (9): con un empleado de prueba autorizado: la lista muestra solo los pedidos de su Negocio; `crear_pedido`, `editar_pedido` y `marcar_pedido_preparado` funcionan una vez cada uno; el Rol `administrador` no cambia ninguna capacidad de Pedidos
    - Confirmar que el conteo y el hash de `pedidos` no cambiaron y que la navegación Pedidos/Catálogo no reinicia la búsqueda ni los filtros de Pedidos
    - Registrar el resultado con fecha
    - **Lista mínima de regresión de Pedidos: HECHA el 04/12/2026 (paso (9)), ejecutada manualmente con el administrador real, en solo lectura y antes de la limpieza de 4.5.** Forma parte de las 19/19 comprobaciones manuales aprobadas en total (junto con 4.8). **NO se ejecutó** el resto del alcance completo de 4.7 (p. ej. creación de pedidos tras la limpieza); no se declaran aprobadas pruebas no realizadas
    - _Requisitos: 13.1, 13.2, 13.4, 13.7, 14.4, 18.6_

  - [-] 4.8 Pruebas manuales de interfaz como Administrador y como Empleado
    - Paso (10), tras la regresión de Pedidos: al volver de Pedidos a Catálogo se vuelve a consultar el Catálogo sin perder la búsqueda ni los filtros (Decisión S10)
    - Administrador: alta, edición (incluido SKU), cambio de precio con confirmación, desactivar con confirmación en la fila, reactivar (incluidos los rechazos CF107 y CF114), categorías, historial, búsqueda por nombre y SKU, recarga manual
    - Empleado: solo productos activos, sin controles de gestión, búsqueda y filtros, y rechazo de llamadas directas con CF102
    - Teclado completo y lector de pantalla en la medida disponible; registrar lo no verificado (NVDA, Safari, dispositivos físicos)
    - **Lista mínima acordada: HECHA el 04/12/2026 (paso (10)), ejecutada manualmente como Administrador A y como Empleado A.** Forma parte de las 19/19 comprobaciones manuales aprobadas en total (junto con 4.7). El registro de precio adicional (de 5 a 6) procede del cambio de precio hecho desde la interfaz. **NO se ejecutó** el resto del alcance completo de 4.8 (p. ej. NVDA, Safari, pruebas exhaustivas de interfaz); no se declaran aprobadas pruebas no realizadas
    - _Requisitos: 3.11, 4.5, 4.6, 5.2, 9.13, 12.3, 12.6, 14.7, 14.11, 15.1, 19.6, 19.9, 19.10_

  - [x] 4.9 Documentar los resultados y los riesgos
    - **Cierre funcional registrado el 04/12/2026:** resumen de evidencias, estado final de la base y pendientes aplazados para después del hackathon en la sección "Cierre funcional (04/12/2026)" de `design.md` (no se marca como completa esta tarea aquí; los estados los actualiza la usuaria)
    - Registrar en este archivo (sección "Notes" o un apéndice de cierre) y en la sección de riesgos de `design.md` los resultados, fechas y limitaciones de las tareas 4.1 a 4.8
    - Actualizar el estado de cada riesgo heredado: solo `search_path` de `negocio_del_empleado` pasa a `resuelto`, y únicamente si 4.2 y 4.7 pasaron; los demás se conservan como `pendiente`
    - Indicar explícitamente si se cumplen las condiciones previas al despliegue (aislamiento real, revisión de funciones, un Administrador por Negocio)
    - _Requisitos: 15.13, 18.1, 18.2, 18.3, 18.4, 18.7_

## Notes

- Las tareas marcadas con `*` son opcionales (2.6, 2.7, 2.9 y 2.10: propiedades de filtrado combinado, formato de SKU, unicidad con reactivación e idempotencia del estado). Son obligatorias las propiedades de precio (1 y 2), de normalización (3) y de la cadena del historial de precios (8), y todas las pruebas de ejemplo de servicios, hooks y componentes.
- Las pruebas usan Vitest en una sola ejecución (`npm test`); las propiedades usan `fast-check` con al menos 100 casos. No se añaden dependencias nuevas.
- **Autorización:** ninguna tarea ejecuta SQL en Supabase, crea usuarios de prueba ni asigna Administradores sin autorización expresa de la usuaria. Las tareas 1.1 a 1.6 solo crean archivos de texto en el repositorio. Las únicas tareas con acciones reales son 4.2 a 4.8, y cada una requiere la autorización antes de ejecutarse.
- **Riesgos heredados de `gestion-de-pedidos` (estado `pendiente`):** ausencia de versionado de pedidos; verificación de que el repositorio reproduce los privilegios reales de la Base_Datos (requisito 9.7 de ese módulo); endurecimiento de `crear_pedido` más allá del `search_path` de `negocio_del_empleado`; verificación manual con NVDA y compatibilidad con Safari, que se extiende al Catálogo. El `search_path` de `negocio_del_empleado` solo pasa a `resuelto` cuando `007` se ejecuta y su verificación pasa.
- **Riesgos propios del módulo:** la normalización SQL (`translate`) y la de JavaScript (`NFD`) son implementaciones distintas, y la Propiedad 3 cubre solo los casos del dominio; `FORCE ROW LEVEL SECURITY` depende de que el propietario de las funciones conserve `BYPASSRLS`; sin Realtime (Decisión S10) dos Administradores pueden ver datos desfasados hasta recargar.
- **Condiciones previas al despliegue (todas obligatorias):** (1) aislamiento real verificado con dos Negocios de prueba (tarea 4.5); (2) revisión de las funciones existentes y nuevas registrada con fecha (tarea 4.4); (3) al menos un Administrador por cada Negocio con membresías (tarea 4.3). Si alguna falta, el despliegue no está permitido.
- Cada tarea referencia los criterios de aceptación de `requirements.md` para trazabilidad; las tareas de la interfaz no modifican archivos de Pedidos y la línea base de 1031 pruebas debe conservarse.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.4", "2.8"] },
    { "id": 1, "tasks": ["1.2", "2.2", "2.5", "2.9"] },
    { "id": 2, "tasks": ["1.3", "2.3", "2.6", "2.10"] },
    { "id": 3, "tasks": ["1.4", "2.7", "2.11", "2.12"] },
    { "id": 4, "tasks": ["1.5", "1.6", "2.13"] },
    { "id": 5, "tasks": ["3.1", "3.2", "3.3", "3.4"] },
    { "id": 6, "tasks": ["3.5"] },
    { "id": 7, "tasks": ["3.6"] },
    { "id": 8, "tasks": ["3.7"] },
    { "id": 9, "tasks": ["4.1"] },
    { "id": 10, "tasks": ["4.2"] },
    { "id": 11, "tasks": ["4.3"] },
    { "id": 12, "tasks": ["4.4"] },
    { "id": 13, "tasks": ["4.5"] },
    { "id": 14, "tasks": ["4.6"] },
    { "id": 15, "tasks": ["4.7"] },
    { "id": 16, "tasks": ["4.8"] },
    { "id": 17, "tasks": ["4.9"] }
  ]
}
```
