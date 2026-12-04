# Design Document

## Overview

El módulo **Catálogo de Productos y Precios** añade a CarniFlow la gestión de Productos, Categorías e Historial de Precios de cada Negocio, y con él la primera distinción de Roles (Administrador / Empleado) sobre la Membresía ya existente. El Administrador registra, edita, desactiva, reactiva y fija el precio de los Productos; el Empleado solo consulta los Productos activos. Ambos conservan exactamente las capacidades actuales del módulo `gestion-de-pedidos`: el Rol no las altera.

El diseño sigue la misma arquitectura en capas de `gestion-de-pedidos` (presentación → hooks → servicios → Supabase), reutiliza sus componentes de campo (`src/components/pedidos/campos/`), su función de normalización de texto (`normalizarTexto` de `src/utils/filtrosPedido.js`) y su patrón de escritura exclusivamente mediante funciones SQL `SECURITY DEFINER`. No crea tablas, funciones ni interfaces de inventario, ventas o WhatsApp, y no modifica ninguna tabla, política ni función de `pedidos` salvo el endurecimiento compatible de `negocio_del_empleado` (Requisito 18.6) y la nueva columna `rol` en `empleados_negocios` (Decisión S1).

Este documento es una propuesta de diseño. Ningún archivo SQL se crea ni se ejecuta como parte de esta tarea: el SQL de las secciones siguientes es texto para revisión y ejecución futura con autorización expresa.

### Paleta de colores (heredada, sin cambios)

| Rol | Valor |
|---|---|
| Rojo (acción primaria / marca) | `#A82D32` |
| Crema (fondo principal) | `#F7F3ED` |
| Carbón (texto, bordes) | `#242424` |
| Verde (estado activo / confirmado) | `#39775A` |

---

## Architecture

```mermaid
flowchart TD
    subgraph Presentación["Capa de Presentación (src/components/)"]
        NAV[Navegación Pedidos/Catálogo]
        CP[CatalogoPage]
        BC[BusquedaCatalogo]
        FC[FiltroCategoria]
        FEP[FiltroEstadoProducto]
        PT[ProductosTable / ProductoRow]
        PFP[ProductoFormPanel]
        PrFP[PrecioFormPanel]
        HP[HistorialPanel]
        GC[GestorCategorias]
        CF["campos/ (reutilizados de pedidos)"]
    end

    subgraph Lógica["Capa de Lógica (src/hooks/)"]
        UR[useRol]
        UC[useCatalogo]
    end

    subgraph Servicios["Capa de Servicios (src/services/)"]
        SC[supabaseClient.js — sin cambios]
        CS[catalogoService.js]
    end

    subgraph BD["Base de Datos (Supabase / PostgreSQL)"]
        DB[("productos, categorias,\nregistros_precio,\nempleados_negocios.rol")]
        FN["crear_producto, editar_producto,\ncambiar_precio_producto,\ncambiar_estado_producto,\ncrear_categoria, renombrar_categoria,\nhistorial_precios_producto,\nmembresia_actual, es_administrador"]
    end

    NAV --> CP
    CP --> BC
    CP --> FC
    CP --> FEP
    CP --> PT
    CP --> PFP
    CP --> PrFP
    CP --> HP
    CP --> GC
    PFP --> CF
    PrFP --> CF
    GC --> CF
    CP -- "estado, acciones" --- UC
    NAV -- "rol para mostrar/ocultar" --- UR
    UC -- "lecturas + RPC" --- CS
    UR -- "SELECT de solo lectura" --- CS
    CS -- "supabase.from / supabase.rpc" --- SC
    SC --> DB
    DB --> FN
```

### Principios de diseño

- **Misma separación que `gestion-de-pedidos`**: componentes solo leen estado y llaman acciones; `catalogoService.js` no conoce React; `useCatalogo` no conoce Supabase directamente.
- **Permisos en el backend, nunca solo en el cliente**: toda regla de Rol y de Negocio se aplica en RLS y en las funciones SQL. El Rol leído en el cliente (`useRol`) se usa únicamente para mostrar u ocultar controles (Requisito 1.10).
- **Sin sincronización en tiempo real (Decisión S10)**: a diferencia de `pedidos`, el Catálogo se carga la primera vez que se muestra, se recarga cada vez que el usuario vuelve a él desde Pedidos (con `CatalogoPage` siempre montada, la prop `activo` pasa a `true` y se invoca `actualizar()` conservando búsqueda y filtros, sin segunda consulta si ya hay una en curso), tras cada operación propia y con la acción manual "Actualizar". No se añade `productos`, `categorias` ni `registros_precio` a `supabase_realtime`.
- **Escritura solo mediante funciones SQL**: ninguna tabla del Catálogo concede `INSERT`/`UPDATE`/`DELETE` a `anon` ni `authenticated`.
- **Historial protegido contra modificación**: `registros_precio` rechaza `UPDATE`, `DELETE` y `TRUNCATE` para cualquier rol mediante triggers, además de la ausencia de privilegios de cliente. No es inmutabilidad absoluta: un propietario administrativo todavía puede alterar o deshabilitar los triggers con DDL autorizado (`ALTER TABLE ... DISABLE TRIGGER`, `DROP TRIGGER`).
- **Precio como texto validado, nunca float**: la validación ocurre sobre la representación en texto antes de cualquier `::numeric` que pudiera redondear (Decisión S4).
- **No se toca `pedidos`**: ninguna tabla, política, función ni componente de `gestion-de-pedidos` cambia, salvo la redefinición compatible de `negocio_del_empleado` (Requisito 18.6) y la columna `rol`.

### Estructura de archivos (propuesta)

```
src/
  components/
    catalogo/
      CatalogoPage.jsx           ← Página del módulo Catálogo
      BusquedaCatalogo.jsx       ← Campo de búsqueda (nombre + SKU)
      FiltroCategoria.jsx        ← Selector de categoría
      FiltroEstadoProducto.jsx   ← Radiogroup Todos/Activos/Inactivos (solo admin)
      ProductosTable.jsx         ← Lista de productos
      ProductoRow.jsx            ← Fila individual con acciones
      ProductoFormPanel.jsx      ← Alta y edición de producto
      PrecioFormPanel.jsx        ← Cambio de precio
      HistorialPanel.jsx         ← Historial de precios (solo admin)
      GestorCategorias.jsx       ← Crear y renombrar categorías (solo admin)
    layout/
      Navegacion.jsx             ← Conmutador Pedidos/Catálogo
  utils/
    precio.js                    ← Validación y formato de precio (texto, sin float)
    filtrosCatalogo.js            ← Normalización (reexporta normalizarTexto), filtrado combinado, SKU
  hooks/
    useRol.js                     ← Lectura de solo lectura del Rol propio
    useCatalogo.js                 ← Estado del Catálogo, filtros, candados, acciones
  services/
    catalogoService.js             ← Acceso a datos del Catálogo vía Supabase
supabase/
  migrations/
    006_catalogo.sql                ← Propuesta: rol, categorias, productos, registros_precio, RLS, funciones
    007_endurecer_negocio_del_empleado.sql ← Propuesta: redefinición compatible (Requisito 18.6)
```

---

## Components and Interfaces

### Navegación (Requisito 14)

Sustituye el renderizado fijo de `PedidosPage` en `App.jsx` por un contenedor `ContenidoAutenticado` que:

- Mantiene **ambos** módulos montados a la vez (`PedidosPage` y `CatalogoPage`) dentro de dos `<div>` hermanos, alternando `hidden` / visible según el destino activo, en lugar de montar y desmontar.
- **Supuesto de diseño**: esta decisión (mantener `PedidosPage` siempre montada) evita que cambiar a Catálogo y volver reinicie `usePedidos` (su `useEffect` de carga, su suscripción Realtime y sus candados) y por tanto evita cualquier riesgo de romper los 1031 tests existentes de Pedidos, que no esperan un remontaje al navegar. El costo es una lectura adicional de memoria para `useCatalogo`, aceptable para un catálogo de hasta 500 productos (Requisito 5.2).
- No usa librería de router: el destino activo es un `useState('pedidos' | 'catalogo')` en `ContenidoAutenticado`, cumpliendo "sin cerrar la Sesión y sin recargar la página completa" (Requisito 14.2).
- Si la cuenta no tiene Membresía, se comporta exactamente como hoy (mensaje de `gestion-de-pedidos`, Requisito 14.8): ni la Navegación ni `CatalogoPage` se renderizan, y `useCatalogo` no se invoca.

```jsx
// src/components/layout/Navegacion.jsx (boceto de interfaz, no implementación final)
<nav aria-label="Navegación principal">
  <button aria-current={destino === 'pedidos' ? 'page' : undefined}>Pedidos</button>
  <button aria-current={destino === 'catalogo' ? 'page' : undefined}>Catálogo</button>
</nav>
```

### useRol (Requisito 1.10–1.12)

```js
// src/hooks/useRol.js
function useRol(): { rol: 'administrador' | 'empleado' | null, cargandoRol: boolean, errorRol: string | null }
```

- Ejecuta una única consulta de solo lectura (`membresia_actual` vía RPC, o `SELECT rol FROM empleados_negocios` bajo RLS) al establecerse la Sesión.
- Si falla o no devuelve Membresía, `rol = null` y `errorRol` queda definido; `CatalogoPage` oculta todos los controles de gestión (Requisito 1.11).
- Nunca se usa para decidir si una escritura se permite; solo para la interfaz.

### CatalogoPage

Composición equivalente a `PedidosPage`: cabecera con "Actualizar", búsqueda, filtros, lista, acción "Registrar producto" (solo admin) y acceso al Gestor de Categorías (solo admin). Reutiliza el patrón de `ContenidoPedidos` (remonta con `key={empleado?.id}` al cambiar de Sesión, Requisito 14.9).

### BusquedaCatalogo / FiltroCategoria / FiltroEstadoProducto

Análogos a `BusquedaPedidos` y `FiltroEstado`: controlados, con `maxLength=50` en la búsqueda (Requisito 5.1), `role="radiogroup"` en el filtro de estado (solo visible para el Administrador, Requisito 5.6) y `<select>` nativo para categoría con las opciones `Todas las categorías`, cada Categoría y `Sin categoría` (Requisito 5.4).

### ProductosTable / ProductoRow

Muestra nombre, categoría o `Sin categoría`, unidad de venta, precio formateado, SKU o `Sin SKU`, y, solo para el Administrador, el texto `Inactivo` cuando corresponda (Requisito 4.1, 4.5, 19.9). Cada fila, solo para el Administrador, ofrece: Editar, Cambiar precio (oculto si inactivo, Requisito 12.11), Historial, Desactivar/Reactivar.

### ProductoFormPanel

Construido con `CampoTexto`, `CampoSelector` y `CampoTextarea` de `src/components/pedidos/campos/` (Requisito 14.5: sin componentes de campo nuevos). Campos: nombre, Unidad_Venta (deshabilitado en edición, Requisito 7.8/7.9), precio (solo en alta; en edición es de solo lectura, Requisito 11.2), categoría, descripción, SKU. Mismo patrón de `role="dialog"`, `aria-modal`, trampa de foco con Tab/Escape y devolución de foco que `PedidoFormPanel.jsx`.

### PrecioFormPanel

Muestra el Precio_Vigente actual y la Unidad_Venta, campo de precio nuevo, campo de motivo opcional (máximo 200 caracteres) y confirmación explícita antes de enviar (Requisito 9.11). Deshabilita su envío y bloquea cualquier otra edición de ese Producto mientras la operación está en curso (Requisito 9.16), con el mismo mecanismo de candado por id que `usePedidos` usa para editar/marcar preparado.

### HistorialPanel

Solo accesible al Administrador. Lista los `Registro_Precio` del más reciente al más antiguo, con fecha `DD/MM/AAAA HH:mm`, usuario (o "Usuario no disponible"), precio anterior ("Precio inicial" en el alta), precio nuevo y motivo (`—` si vacío). Mismo patrón de foco y `Escape` que los demás paneles (Requisito 10.10).

### GestorCategorias

Lista de categorías del Negocio con acción "Renombrar" por categoría y un campo para crear una nueva. Solo visible al Administrador (Requisito 6.8).

### Campos genéricos

Se reutilizan `CampoTexto`, `CampoSelector` y `CampoTextarea` sin cambios de API. No se crea ningún componente de campo nuevo.

### useCatalogo (hook central)

```js
// src/hooks/useCatalogo.js
function useCatalogo(): {
  productos: Producto[],            // ya filtrados por búsqueda + categoría + estado
  categorias: Categoria[],
  textoBusqueda: string, setTextoBusqueda: (v: string) => void,
  filtroCategoria: string, setFiltroCategoria: (v: string) => void,
  filtroEstado: string, setFiltroEstado: (v: string) => void,   // ignorado para empleado
  cargando: boolean, errorCarga: string | null, sinNegocio: boolean,
  recargar: () => void,
  crearProducto: (datos) => Promise<Resultado>,
  editarProducto: (id, datos) => Promise<Resultado>,
  cambiarPrecio: (id, precioNuevo, motivo) => Promise<Resultado>,
  cambiarEstado: (id, estado) => Promise<Resultado>,
  crearCategoria: (nombre) => Promise<Resultado>,
  renombrarCategoria: (id, nombre) => Promise<Resultado>,
  cargarHistorial: (productoId) => Promise<{ data, error }>,
  operacionesEnCurso: ReadonlySet<string>,   // ids de producto con una operación en curso
}
```

- Sigue el mismo patrón de **generación de sesión** que `usePedidos` (Requisito 14.9): un cambio de usuario incrementa una generación interna y descarta respuestas tardías de la sesión anterior.
- Mantiene un **candado por producto** (`Map<id, 'editar' | 'precio' | 'estado'>`) análogo al de `usePedidos`, para impedir operaciones simultáneas sobre el mismo Producto (Requisito 9.16).
- Tras cada operación propia exitosa, vuelve a consultar el Catálogo completo (Decisión S10); no aplica actualizaciones optimistas parciales para evitar divergencias con el servidor.
- Conserva búsqueda y filtros durante las recargas de la misma Sesión; si la categoría filtrada deja de existir tras recargar, vuelve a `Todas las categorías` (Requisito 5.12). Al cambiar de Sesión, reinicia todos los filtros (Requisito 5.13).

### catalogoService (servicio de acceso a datos)

Ninguna función lanza excepciones: todas devuelven `{ data, error, incierto? }`, igual que `pedidosService.js`.

```js
// src/services/catalogoService.js

// Lecturas con columnas explícitas; precio y fechas leídos como texto para no
// perder precisión decimal ni redondear en el cliente (ver nota "Precio como
// texto" en Data Models).
export async function getProductos(negocioId) { /* SELECT id, negocio_id, categoria_id,
  nombre, sku, descripcion, unidad_venta, precio_vigente::text AS precio_vigente,
  estado, creado_en, actualizado_en FROM productos */ }

export async function getCategorias(negocioId) { /* SELECT id, negocio_id, nombre */ }

export async function crearProducto(datos) { /* supabase.rpc('crear_producto', {...}) */ }
export async function editarProducto(id, datos) { /* supabase.rpc('editar_producto', {...}) */ }
export async function cambiarPrecioProducto(id, precioNuevoTexto, motivo) {
  /* supabase.rpc('cambiar_precio_producto', { p_producto_id: id, p_precio_nuevo: precioNuevoTexto, p_motivo: motivo }) */
}
export async function cambiarEstadoProducto(id, estado) { /* supabase.rpc('cambiar_estado_producto', ...) */ }
export async function crearCategoria(nombre) { /* supabase.rpc('crear_categoria', ...) */ }
export async function renombrarCategoria(id, nombre) { /* supabase.rpc('renombrar_categoria', ...) */ }
export async function getHistorialPrecios(productoId) {
  /* supabase.rpc('historial_precios_producto', { p_producto_id: productoId }) */
}

export function clasificarErrorCatalogo(error) { /* mapea Código_Error CF1xx → mensaje en español, igual patrón que pedidosService.clasificarErrorComun */ }
```

**Nota sobre el precio y PostgREST**: PostgREST permite castear una columna en el `select` (`columna::text`) sin perder precisión; es la forma recomendada de evitar que un `NUMERIC` de alta precisión llegue al cliente como `number` de JavaScript y pierda dígitos o se redondee ([PostgREST — Casting columns](https://postgrest.org/en/stable/api.html#casting-columns); confirmado también en la discusión de la comunidad sobre pérdida de precisión de tipos numéricos, [PostgREST/postgrest#2596](https://github.com/PostgREST/postgrest/discussions/2596)). `catalogoService.js` por tanto solicita `precio_vigente::text` y los parámetros de precio de los RPC se envían como `TEXT`, nunca como `number`.

---

## Data Models

### Producto (objeto JavaScript, camelCase)

```js
{
  id: string,                 // UUID, inmutable
  categoriaId: string | null,
  nombre: string,
  sku: string | null,
  descripcion: string,
  unidadVenta: 'kilogramo' | 'pieza' | 'paquete',
  precioVigente: string,      // texto decimal, p. ej. "189.50" — nunca float
  estado: 'activo' | 'inactivo',
  creadoEn: string,           // ISO 8601
  actualizadoEn: string,      // ISO 8601
}
```

### Categoria

```js
{ id: string, nombre: string }
```

### RegistroPrecio

```js
{
  id: string,
  productoId: string,
  precioAnterior: string | null,  // null solo en el alta
  precioNuevo: string,
  motivo: string,                 // '' si no se indicó
  cambiadoPor: string | null,     // nombre o correo; null si "Usuario no disponible"
  cambiadoEn: string,              // ISO 8601
}
```

### Esquema SQL propuesto

```sql
-- Rol en la Membresía (Decisión S1)
ALTER TABLE public.empleados_negocios
  ADD COLUMN rol TEXT NOT NULL DEFAULT 'empleado'
    CHECK (rol IN ('administrador', 'empleado'));
-- El DEFAULT 'empleado' satisface el criterio 1.2 para las filas existentes en
-- el propio ALTER; tras la migración se retira la utilidad del DEFAULT para
-- nuevas membresías administrativas (se asignan siempre de forma explícita).

CREATE TABLE public.categorias (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id  UUID        NOT NULL REFERENCES public.negocios(id) ON DELETE CASCADE,
  nombre      TEXT        NOT NULL,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (negocio_id, id)   -- soporte de la FK compuesta de productos
);

CREATE TABLE public.productos (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id       UUID        NOT NULL REFERENCES public.negocios(id) ON DELETE CASCADE,
  categoria_id     UUID,
  nombre           TEXT        NOT NULL,
  nombre_normalizado TEXT      NOT NULL,   -- generado, ver función de normalización
  sku              TEXT,
  sku_normalizado  TEXT,                   -- generado: lower(btrim(sku))
  descripcion      TEXT        NOT NULL DEFAULT '',
  unidad_venta     TEXT        NOT NULL CHECK (unidad_venta IN ('kilogramo', 'pieza', 'paquete')),
  precio_vigente   NUMERIC(10,2) NOT NULL CHECK (precio_vigente >= 0 AND precio_vigente <= 9999999.99),
  estado           TEXT        NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
  creado_por       UUID,
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (negocio_id, id),     -- soporte de la FK compuesta de registros_precio
  CHECK (estado = 'inactivo' OR precio_vigente > 0),
  CHECK (nombre_normalizado = ARRAY_LENGTH(STRING_TO_ARRAY(nombre, NULL), 1) >= 0), -- placeholder: ver nota
  FOREIGN KEY (negocio_id, categoria_id) REFERENCES public.categorias(negocio_id, id)
);

CREATE TABLE public.registros_precio (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id      UUID        NOT NULL,
  producto_id     UUID        NOT NULL,
  precio_anterior NUMERIC(10,2),          -- NULL solo en el alta
  precio_nuevo    NUMERIC(10,2) NOT NULL,
  motivo          TEXT        NOT NULL DEFAULT '',
  cambiado_por    UUID,
  cambiado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  secuencia       BIGINT      GENERATED ALWAYS AS IDENTITY,  -- criterio DEFINITIVO de orden de la cadena
  FOREIGN KEY (negocio_id, producto_id) REFERENCES public.productos(negocio_id, id)
);
```

**Nota sobre la restricción `CHECK (nombre_normalizado = ARRAY_LENGTH(...))`**: ese `CHECK` es un marcador de posición en este borrador; la restricción real no compara longitudes, sino que `nombre_normalizado` se calcula con una función inmutable propia (ver más abajo) y se valida con un trigger `BEFORE INSERT OR UPDATE`, no con un `CHECK` declarativo, porque PostgreSQL exige que las expresiones de `CHECK` sean deterministas pero no permite invocarlas como función generada sin `GENERATED ALWAYS AS (...) STORED` — la opción elegida y justificada a continuación.

#### Cálculo del nombre normalizado en SQL

**Decisión**: columna generada (`GENERATED ALWAYS AS (...) STORED`) que invoca una función SQL inmutable propia `public.normalizar_texto_catalogo(texto TEXT) RETURNS TEXT`, en lugar de la extensión `unaccent`.

```sql
CREATE OR REPLACE FUNCTION public.normalizar_texto_catalogo(p_texto TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT regexp_replace(
           trim(
             regexp_replace(
               translate(
                 lower(p_texto),
                 'áàäâãéèëêíìïîóòöôõúùüûçñ',
                 'aaaaaeeeeiiiiooooouuuuçn'   -- la ñ NO se traduce: se conserva distinta de n
               ),
               'ç', 'c'
             ),
             '  '
           ),
           '\s+', ' ', 'g'
         );
$$;

ALTER TABLE public.productos
  ALTER COLUMN nombre_normalizado
  SET GENERATED ALWAYS AS (public.normalizar_texto_catalogo(nombre)) STORED;
```

**Justificación de no depender de `unaccent`**: la extensión `unaccent` no está garantizada como preinstalada en todos los proyectos de Supabase y su activación requiere `CREATE EXTENSION`, un paso adicional con sus propios privilegios y que además marca `unaccent()` como `STABLE`, no `IMMUTABLE` (depende de un diccionario de configuración modificable), lo que PostgreSQL rechaza para una columna `GENERATED ALWAYS AS (...) STORED` o para un índice funcional fiable. Una función propia, `IMMUTABLE` y sin dependencias externas, es más simple de auditar, no requiere privilegios de superusuario para instalar extensiones y es coherente con el resto del módulo, que evita dependencias nuevas. **Supuesto de diseño**: `translate()` cubre el conjunto de vocales acentuadas y la diéresis relevantes para nombres de productos en español; cualquier otro carácter Unicode no listado queda tal cual (comportamiento aceptable para un catálogo de carnicería en México, sin sobreingeniería).

La implementación de referencia en JavaScript (`normalizarTexto`, ya existente en `src/utils/filtrosPedido.js`) usa `NFD` + eliminación de marcas combinantes, un método más general. La Propiedad de diseño "Normalización JS = SQL" (ver Correctness Properties) compara ambas con una lista de casos compartidos para detectar divergencias en los caracteres que sí importan al dominio (vocales acentuadas, ü, ñ, espacios), sin exigir equivalencia Unicode universal.

El SKU normalizado usa una expresión más simple, sin acentos involucrados: `lower(btrim(sku))`.

### Claves foráneas compuestas y UNIQUE de soporte

- `categorias`: `UNIQUE (negocio_id, id)` permite que `productos.categoria_id` se valide con `FOREIGN KEY (negocio_id, categoria_id) REFERENCES categorias(negocio_id, id)`, garantizando en el propio esquema que un Producto no referencia una Categoría de otro Negocio (Requisito 2.7), sin depender únicamente de la verificación en la función SQL.
- `productos`: `UNIQUE (negocio_id, id)` cumple el mismo papel para `registros_precio.producto_id`.

### Índices

```sql
CREATE INDEX idx_productos_negocio ON public.productos (negocio_id);

CREATE UNIQUE INDEX idx_productos_nombre_unico_activo
  ON public.productos (negocio_id, nombre_normalizado)
  WHERE estado = 'activo';

CREATE UNIQUE INDEX idx_productos_sku_unico
  ON public.productos (negocio_id, sku_normalizado)
  WHERE sku IS NOT NULL;   -- incluye activos e inactivos (Decisión S8)

CREATE UNIQUE INDEX idx_categorias_nombre_unico
  ON public.categorias (negocio_id, public.normalizar_texto_catalogo(nombre));

-- En una re-ejecución se retira el índice anterior (producto_id, cambiado_en DESC, id DESC).
DROP INDEX IF EXISTS public.idx_registros_precio_producto_fecha;
CREATE INDEX idx_registros_precio_producto_secuencia
  ON public.registros_precio (producto_id, secuencia DESC);
```

El índice único parcial `idx_productos_nombre_unico_activo` es también el mecanismo que serializa la carrera de dos reactivaciones simultáneas con el mismo nombre normalizado (Requisito 12.13): si dos transacciones intentan poner `estado = 'activo'` con el mismo `nombre_normalizado`, PostgreSQL bloquea la segunda hasta que la primera confirme o revierta, y si confirma, la segunda recibe una violación de unicidad que `cambiar_estado_producto` traduce al Código_Error de conflicto de nombre al reactivar.

---

## Roles y autorización

### `membresia_actual()`

```sql
CREATE OR REPLACE FUNCTION public.membresia_actual()
RETURNS TABLE (negocio_id UUID, rol TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT en.negocio_id, en.rol
    FROM public.empleados_negocios en
   WHERE en.user_id = auth.uid()
$$;

REVOKE ALL ON FUNCTION public.membresia_actual() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.membresia_actual() TO authenticated;
```

### `es_administrador()` (helper de RLS)

```sql
CREATE OR REPLACE FUNCTION public.es_administrador()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.empleados_negocios en
     WHERE en.user_id = auth.uid() AND en.rol = 'administrador'
  )
$$;

REVOKE ALL ON FUNCTION public.es_administrador() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.es_administrador() TO authenticated;
```

### Cómo se evita el escalamiento de privilegios

- `empleados_negocios` no tiene políticas `INSERT`/`UPDATE`/`DELETE` para `anon` ni `authenticated` (heredado de 001); la columna `rol` nueva queda bajo la misma ausencia de escritura de cliente, de modo que ningún Usuario puede otorgarse a sí mismo el Rol `administrador` (Requisito 1.4).
- Cada función SQL de escritura del Catálogo obtiene el Rol llamando a `membresia_actual()` (o la consulta equivalente) con `auth.uid()`, nunca a partir de un parámetro de entrada.
- El bloque `DO` de verificación de la migración (ver más abajo) comprueba que ningún rol de cliente tiene privilegios de escritura sobre `empleados_negocios`, igual que 001 ya garantiza.

### Asignación del primer Administrador (procedimiento documentado, no ejecutado)

```sql
-- Ejecutar manualmente, fuera del navegador, solo con autorización expresa de
-- la usuaria y tras confirmar el correo del empleado y el negocio destino:
UPDATE public.empleados_negocios
   SET rol = 'administrador'
 WHERE user_id = (SELECT id FROM auth.users WHERE email = '<correo_autorizado>')
   AND negocio_id = '<negocio_id_autorizado>';
-- Verificación posterior recomendada:
SELECT en.user_id, en.negocio_id, en.rol FROM public.empleados_negocios en
 WHERE en.negocio_id = '<negocio_id_autorizado>';
```

---

## Políticas RLS

```sql
ALTER TABLE public.categorias       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorias       FORCE ROW LEVEL SECURITY;
ALTER TABLE public.productos        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos        FORCE ROW LEVEL SECURITY;
ALTER TABLE public.registros_precio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registros_precio FORCE ROW LEVEL SECURITY;

CREATE POLICY "lee_categorias_de_su_negocio"
  ON public.categorias FOR SELECT
  USING (negocio_id = public.negocio_del_empleado());

CREATE POLICY "empleado_lee_productos_activos"
  ON public.productos FOR SELECT
  USING (
    negocio_id = public.negocio_del_empleado()
    AND (estado = 'activo' OR public.es_administrador())
  );

CREATE POLICY "administrador_lee_historial_de_su_negocio"
  ON public.registros_precio FOR SELECT
  USING (negocio_id = public.negocio_del_empleado() AND public.es_administrador());

REVOKE INSERT, UPDATE, DELETE ON public.categorias, public.productos, public.registros_precio
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.categorias, public.productos, public.registros_precio TO authenticated;
```

No se definen políticas `INSERT`/`UPDATE`/`DELETE`: toda escritura pasa por las funciones `SECURITY DEFINER` de la sección siguiente, siguiendo exactamente el patrón de `pedidos` en 001–003 (la política de `SELECT` es la única capa de RLS; las funciones son la capa de escritura).

### FORCE ROW LEVEL SECURITY y el propietario de las funciones

`FORCE ROW LEVEL SECURITY` aplica RLS incluso al propietario de la tabla (si no es superusuario ni tiene `BYPASSRLS`). Las migraciones 003 y 005 de `gestion-de-pedidos` resuelven el mismo problema para `pedidos` así: **no** usan `FORCE`, y el bloque `DO` exige que el propietario de la función sea superusuario, tenga `BYPASSRLS`, o sea el propio dueño de la tabla con la tabla sin `FORCE`.

**Decisión para este módulo**: se usa `FORCE ROW LEVEL SECURITY` en las tres tablas nuevas (a diferencia de `pedidos`, que no lo usa), porque aquí el riesgo a cubrir es distinto: con `categorias` y `productos` compartiendo políticas de lectura con lógica de Rol (`es_administrador()`), `FORCE` impide que un futuro cambio de propietario o un `GRANT` accidental exponga filas sin pasar por esa lógica. La condición para que esto no rompa las funciones `SECURITY DEFINER` es que su propietario tenga `BYPASSRLS` (verificado explícitamente en el bloque `DO`, igual que hacen 003/005 con `v_omite_rls`), en vez de depender de ser dueño de una tabla sin `FORCE`. **Justificación**: en Supabase, las funciones de `public` creadas por migraciones del SQL Editor o por la CLI del proyecto son propiedad del rol `postgres`, que ya tiene `BYPASSRLS`; exigirlo de forma explícita en el bloque `DO` (en vez de solo tolerar la ausencia de `FORCE`) documenta la dependencia y hace fallar la migración de forma temprana si algún día el propietario cambia a un rol sin ese atributo.

---

## Funciones SQL

Serie de Código_Error `CF1xx` (una causa por fila; el frontend traduce cada código a un mensaje en español, ver Error Handling):

| Código | Causa |
|---|---|
| CF101 | Sin sesión o sin membresía |
| CF102 | Permisos insuficientes (no administrador) |
| CF103 | Producto no encontrado (o de otro negocio) |
| CF104 | Categoría no encontrada (o de otro negocio) |
| CF105 | Nombre inválido (longitud) |
| CF106 | Nombre duplicado |
| CF107 | Conflicto de nombre al reactivar |
| CF108 | SKU inválido (formato) |
| CF109 | SKU duplicado |
| CF110 | Descripción inválida |
| CF111 | Unidad de venta inválida |
| CF112 | Unidad de venta inmodificable |
| CF113 | Precio inválido |
| CF114 | Precio inválido para producto activo (reactivación con 0.00) |
| CF115 | Precio sin cambios |
| CF116 | Motivo inválido |
| CF117 | Producto inactivo |
| CF118 | Estado de producto inválido |

### Validación de precio como parámetro `TEXT`

Todos los parámetros de precio de las funciones siguientes se declaran `TEXT`, no `NUMERIC`, y se validan con una expresión regular **antes** de cualquier `::numeric`:

```sql
-- Acepta: "0.01", "189.5", "189.50", "9999999.99". Rechaza: separador de miles,
-- notación científica, espacios, signo, más de 2 decimales, vacío.
-- La regex NO necesita excluir NaN/Infinity: esos literales no coinciden con
-- el patrón numérico y ya quedan fuera.
CONSTANT v_patron_precio TEXT := '^[0-9]{1,8}(\.[0-9]{1,2})?$';
```

**Justificación frente a recibir `NUMERIC` directamente**: si el parámetro fuera `NUMERIC`, PostgREST/el driver ya habría convertido el texto del cliente a `numeric` antes de que la función lo viera, y esa conversión **redondea** valores con más de 2 decimales en vez de rechazarlos (p. ej. un intento de enviar `"10.005"` llegaría como `10.01` o `10.00` sin que la función pueda distinguirlo de una entrada ya válida). Recibir `TEXT` y validar con regex permite rechazar exactamente lo que el Requisito 8.9 exige, sin redondeo implícito en ningún punto de la cadena.

### `cambiar_precio_producto` (plantilla completa de ejemplo)

```sql
CREATE OR REPLACE FUNCTION public.cambiar_precio_producto(
  p_producto_id UUID,
  p_precio_nuevo TEXT,
  p_motivo TEXT DEFAULT NULL
)
RETURNS public.productos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid       UUID := auth.uid();
  v_negocio   UUID;
  v_rol       TEXT;
  v_motivo    TEXT := btrim(coalesce(p_motivo, ''));
  v_precio    NUMERIC(10,2);
  v_actual    public.productos;
  v_resultado public.productos;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa' USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol INTO v_negocio, v_rol
    FROM public.empleados_negocios en WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado' USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador' USING ERRCODE = 'CF102';
  END IF;

  IF length(v_motivo) > 200 THEN
    RAISE EXCEPTION 'MOTIVO_INVALIDO: máximo 200 caracteres' USING ERRCODE = 'CF116';
  END IF;

  -- Validación de precio sobre el TEXTO, antes de cualquier cast que redondee.
  IF p_precio_nuevo IS NULL OR NOT (btrim(p_precio_nuevo) ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$') THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: formato no válido' USING ERRCODE = 'CF113';
  END IF;
  v_precio := btrim(p_precio_nuevo)::numeric(10,2);
  IF v_precio <= 0 OR v_precio > 9999999.99 THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: fuera de rango' USING ERRCODE = 'CF113';
  END IF;

  -- Bloquea la fila: el precio anterior se lee de la fila YA bloqueada.
  SELECT p.* INTO v_actual
    FROM public.productos p
   WHERE p.id = p_producto_id AND p.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio' USING ERRCODE = 'CF103';
  END IF;
  IF v_actual.estado <> 'activo' THEN
    RAISE EXCEPTION 'PRODUCTO_INACTIVO: no se puede cambiar el precio de un producto inactivo' USING ERRCODE = 'CF117';
  END IF;
  IF v_actual.precio_vigente = v_precio THEN
    RAISE EXCEPTION 'PRECIO_SIN_CAMBIOS: el precio nuevo es igual al vigente' USING ERRCODE = 'CF115';
  END IF;

  -- Reloj real tras el bloqueo FOR UPDATE (now() es el inicio de la transacción).
  v_ahora := clock_timestamp();

  UPDATE public.productos
     SET precio_vigente = v_precio, actualizado_en = v_ahora
   WHERE id = v_actual.id
  RETURNING * INTO v_resultado;
  -- El INSERT en registros_precio usa cambiado_en = v_ahora; la secuencia se
  -- asigna en ese INSERT, también tras el bloqueo.

  INSERT INTO public.registros_precio
    (negocio_id, producto_id, precio_anterior, precio_nuevo, motivo, cambiado_por)
  VALUES (v_negocio, v_actual.id, v_actual.precio_vigente, v_precio, v_motivo, v_uid);

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.cambiar_precio_producto(UUID, TEXT, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cambiar_precio_producto(UUID, TEXT, TEXT) TO authenticated;
```

### Resto de funciones (firma y pasos; mismo patrón de verificación que la anterior)

- **`crear_producto(p_nombre TEXT, p_unidad_venta TEXT, p_precio TEXT, p_categoria_id UUID, p_descripcion TEXT, p_sku TEXT) RETURNS public.productos`**
  1. Sesión + Membresía + Rol `administrador` (CF101/CF102).
  2. Validar nombre (1–100 tras `btrim`, CF105), descripción (0–500, CF110), unidad (enum, CF111), precio como texto (CF113, debe ser `> 0`), SKU si se envía (formato CF108, 1–40 ASCII/dígitos/guion/guion_bajo).
  3. Si `p_categoria_id` no es `NULL`, verificar que pertenece a `v_negocio` (CF104).
  4. Insertar en `productos` con `estado = 'activo'`, `creado_por = auth.uid()`; la unicidad de nombre activo y de SKU la aplican los índices únicos parciales (CF106/CF109 si violan, atrapado y traducido).
  5. Insertar el primer `registros_precio` con `precio_anterior = NULL`.
  6. Todo en una transacción implícita de la función (si cualquier paso falla, PostgreSQL revierte el `INSERT` completo).

- **`editar_producto(p_producto_id UUID, p_nombre TEXT, p_categoria_id UUID, p_descripcion TEXT, p_sku TEXT) RETURNS public.productos`**
  1. Sesión + Membresía + Rol `administrador` + pertenencia del Producto (CF101/CF102/CF103).
  2. Mismas validaciones de nombre/descripción/SKU/categoría que `crear_producto`, excluyendo el propio producto de la comprobación de duplicado.
  3. `UPDATE` solo de `nombre`, `categoria_id`, `descripcion`, `sku`, `actualizado_en`; no toca `unidad_venta`, `precio_vigente`, `estado` ni inserta `registros_precio`.

- **`cambiar_estado_producto(p_producto_id UUID, p_estado TEXT) RETURNS public.productos`**
  1. Sesión + Membresía + Rol `administrador` + pertenencia (CF101/CF102/CF103); `p_estado` debe ser `'activo'` o `'inactivo'` (CF118).
  2. `SELECT ... FOR UPDATE` de la fila.
  3. Si `p_estado = v_actual.estado`: retornar la fila sin modificar `actualizado_en` (idempotencia, Requisito 12.9).
  4. Si pasa a `'activo'`: verificar `precio_vigente > 0` (CF114) antes del `UPDATE`; el índice único parcial atrapa la colisión de nombre con otro activo y se traduce a CF107 (serializада por el bloqueo del índice entre dos reactivaciones concurrentes del mismo nombre).
  5. `UPDATE estado, actualizado_en`.

- **`crear_categoria(p_nombre TEXT) RETURNS public.categorias`** / **`renombrar_categoria(p_categoria_id UUID, p_nombre TEXT) RETURNS public.categorias`**
  1. Sesión + Membresía + Rol `administrador` (+ pertenencia de la categoría en el renombrado).
  2. Nombre 1–50 tras `btrim` (CF105); duplicado contra las demás categorías del negocio por `normalizar_texto_catalogo` (CF106, excluyendo la propia en el renombrado).
  3. `INSERT` / `UPDATE nombre, actualizado...` (categorías no tienen `actualizado_en` en este diseño; se puede añadir si se desea auditoría, pero no lo exige ningún requisito).

- **`historial_precios_producto(p_producto_id UUID) RETURNS TABLE (...)`**
  1. Sesión + Membresía + Rol `administrador` + pertenencia del producto (CF101/CF102/CF103).
  2. `SELECT rp.*, COALESCE(u.raw_user_meta_data->>'nombre', u.email) AS usuario FROM registros_precio rp LEFT JOIN auth.users u ON u.id = rp.cambiado_por WHERE rp.producto_id = p_producto_id ORDER BY rp.secuencia DESC`. La `secuencia` es el criterio definitivo de orden: se asigna al ejecutar el `INSERT`, después de bloquear la fila del producto, y el bloqueo serializa los cambios del mismo producto, así que crece en el orden real de la cadena. `cambiado_en` se muestra tal cual; se toma con `clock_timestamp()` tras el bloqueo (no con `now()`, que es el inicio de la transacción y podría quedar anterior al registro previo), por lo que es monótono por producto salvo ajustes del reloj del servidor.
  3. Si `u.id` es `NULL` (usuario eliminado), el frontend muestra "Usuario no disponible"; la función puede devolver `NULL` y dejar la traducción al cliente, o devolver directamente el texto — se deja como `NULL` por simplicidad y es el servicio JS quien aplica el texto, igual que hace `mapearDesdeSQL` con otros campos ausentes.

### Inmutabilidad de `registros_precio`

```sql
CREATE OR REPLACE FUNCTION public.rechazar_modificacion_registro_precio()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'REGISTRO_PRECIO_INMUTABLE: no se puede modificar, eliminar ni vaciar el historial de precios';
END;
$$;

DROP TRIGGER IF EXISTS trg_registros_precio_inmutable ON public.registros_precio;
CREATE TRIGGER trg_registros_precio_inmutable
  BEFORE UPDATE OR DELETE ON public.registros_precio
  FOR EACH ROW EXECUTE FUNCTION public.rechazar_modificacion_registro_precio();

DROP TRIGGER IF EXISTS trg_registros_precio_sin_truncate ON public.registros_precio;
CREATE TRIGGER trg_registros_precio_sin_truncate
  BEFORE TRUNCATE ON public.registros_precio
  FOR EACH STATEMENT EXECUTE FUNCTION public.rechazar_modificacion_registro_precio();
```

Los triggers rechazan `UPDATE`, `DELETE` y `TRUNCATE` para cualquier rol (también propietario, superusuario y `BYPASSRLS`). `registros_precio` no tiene claves foráneas entrantes, así que `TRUNCATE` no exige `CASCADE` y el trigger por sentencia se dispara. **Límite**: no se afirma inmutabilidad absoluta; un propietario administrativo todavía puede alterar o deshabilitar los triggers con DDL autorizado (`ALTER TABLE ... DISABLE TRIGGER`, `DROP TRIGGER`). No se cambian los privilegios de `service_role`. La verificación final de 006 comprueba ambos triggers (el de `TRUNCATE` con `tgtype = 34` = `BEFORE` 2 + `TRUNCATE` 32, por sentencia).

### `actualizado_en`

Se asigna explícitamente dentro de cada función de escritura (`SET actualizado_en = clock_timestamp()`, tomado después del bloqueo `FOR UPDATE`) en el mismo `UPDATE` que cambia los demás campos, igual que hace `editar_pedido`. No se usa un trigger genérico `BEFORE UPDATE` porque ninguna tabla del Catálogo admite `UPDATE` directo desde el cliente: todo `UPDATE` ya pasa por una función controlada, así que un trigger adicional no aporta una garantía nueva y añade una pieza más que mantener (evita sobreingeniería).

---

## Endurecimiento de `negocio_del_empleado` (Requisito 18.6)

```sql
-- supabase/migrations/007_endurecer_negocio_del_empleado.sql (propuesta)
CREATE OR REPLACE FUNCTION public.negocio_del_empleado()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''              -- antes: SET search_path = public, pg_temp
AS $$
  SELECT negocio_id
    FROM public.empleados_negocios   -- antes: empleados_negocios (sin calificar)
   WHERE user_id = auth.uid()
$$;
-- Firma, resultado, propietario y privilegios EXECUTE (solo authenticated) no cambian.
```

**Por qué separar esto en una migración `007` propia** (en vez de incluirlo en `006`): el endurecimiento de `negocio_del_empleado` no depende de ninguna tabla nueva del Catálogo y afecta a una función que ya usan `crear_pedido`, `editar_pedido` y `marcar_pedido_preparado` en producción. Mantenerlo separado permite aplicar y, si hiciera falta, revertir el endurecimiento de forma independiente del resto del Catálogo, y hace más fácil para la usuaria autorizar cada cambio por separado.

### Verificación y regresión de `007`

```sql
-- Dentro de un bloque DO, antes de aceptar la migración 007 como correcta:
--  A. Firma y resultado: regprocedure 'public.negocio_del_empleado()' sin cambios.
--  B. Propietario: el mismo que antes de 007 (no debe cambiar).
--  C. EXECUTE efectivo: solo authenticated (igual chequeo que 003/005).
--  D. search_path de la función ya es '' (pg_proc.proconfig contiene 'search_path=').
-- Pruebas manuales de regresión recomendadas tras aplicar 007 (con autorización):
--   1. Un empleado de prueba sigue viendo solo los pedidos de su negocio.
--   2. crear_pedido, editar_pedido y marcar_pedido_preparado siguen funcionando
--      para ese empleado (una ejecución de cada una basta).
```

### Revisión de funciones existentes contra la Base_Datos real (Requisito 18.7)

Consultas de solo lectura propuestas, a ejecutar con autorización antes del despliegue:

```sql
-- D1. Propietario, SECURITY DEFINER y search_path configurado de cada función propia.
SELECT p.proname, r.rolname AS propietario, p.prosecdef, p.proconfig
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('negocio_del_empleado','crear_pedido','editar_pedido',
                      'marcar_pedido_preparado','membresia_actual','es_administrador',
                      'crear_producto','editar_producto','cambiar_precio_producto',
                      'cambiar_estado_producto','crear_categoria','renombrar_categoria',
                      'historial_precios_producto');

-- D2. EXECUTE efectivo por rol, para cada función de la lista anterior.
SELECT has_function_privilege('anon', 'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)', 'EXECUTE');
-- (repetir con 'authenticated' y 'service_role', y para cada función)

-- D3. RLS activo y FORCE por tabla.
SELECT relname, relrowsecurity, relforcerowsecurity
  FROM pg_catalog.pg_class
 WHERE relname IN ('pedidos','empleados_negocios','negocios','productos','categorias','registros_precio');
```

El resultado de esta revisión se registra con la fecha de ejecución (Requisito 18.7); mientras no se ejecute, el despliegue se trata como no permitido.

---

## Migración propuesta `006_catalogo.sql`

Orden de pasos dentro de una única transacción (`BEGIN` / `COMMIT`), siguiendo el estilo de 001/003/005:

1. `ALTER TABLE empleados_negocios ADD COLUMN rol ...` (idempotente: comprobar con `information_schema.columns` antes, o usar `ADD COLUMN IF NOT EXISTS`).
2. `CREATE TABLE IF NOT EXISTS categorias`, `productos`, `registros_precio`, con sus `CHECK`, `UNIQUE` y `FOREIGN KEY`.
3. `CREATE FUNCTION public.normalizar_texto_catalogo`, luego la columna generada `nombre_normalizado` y `sku_normalizado` (o trigger equivalente si la columna ya existe sin ser generada, para soportar reejecución).
4. Índices (`CREATE INDEX IF NOT EXISTS` / `CREATE UNIQUE INDEX IF NOT EXISTS`).
5. `ENABLE`/`FORCE ROW LEVEL SECURITY`, políticas (`CREATE POLICY IF NOT EXISTS` no existe en PostgreSQL < 17; usar `DROP POLICY IF EXISTS` seguido de `CREATE POLICY` para idempotencia, igual criterio que estas migraciones ya aplican a funciones con `CREATE OR REPLACE`).
6. `REVOKE`/`GRANT` de privilegios de tabla.
7. `CREATE OR REPLACE FUNCTION` para cada función SQL (`membresia_actual`, `es_administrador`, `crear_producto`, `editar_producto`, `cambiar_precio_producto`, `cambiar_estado_producto`, `crear_categoria`, `renombrar_categoria`, `historial_precios_producto`), con sus `REVOKE`/`GRANT` de `EXECUTE`.
8. Triggers de protección de `registros_precio` (`UPDATE`/`DELETE` por fila y `TRUNCATE` por sentencia).
9. Bloque `DO $guard$` de verificación (propietario administrativo de cada función nueva, `EXECUTE` solo para `authenticated`, RLS activo, ausencia de privilegios de escritura de cliente sobre las tres tablas) — si algo falla, `RAISE EXCEPTION` revierte toda la transacción, igual que 003/005.
10. `NOTIFY pgrst, 'reload schema';`
11. `COMMIT;`

`007_endurecer_negocio_del_empleado.sql` queda como migración separada posterior, con su propio bloque `DO` de verificación (ver sección anterior). Antes de cualquier cambio, `006` comprueba los requisitos previos (migraciones 001 a 005, `auth.users` y los roles `anon`, `authenticated` y `service_role`) y `007` comprueba además que `006` ya está aplicada; si falta algo, abortan con `REQUISITO_FALTANTE` y un mensaje claro, sin cambiar nada. Aplicar `007` antes que `006` está, por tanto, rechazado: `007` depende de `006` porque su verificación final comprueba las políticas del Catálogo y la columna `rol`.

### Procedimiento de integración (orden obligatorio)

Cada paso requiere autorización expresa de la usuaria y se ejecuta de forma individual; los pasos 1 a 5 son los de `4.2`, el 6 es `4.3`, la revisión de solo lectura D1 a D3 es `4.4`, los pasos 7 y 8 son `4.5` y `4.6`, el 9 es `4.7` y el 10 es `4.8`.

1. Diagnósticos previos de solo lectura (`supabase/diagnosticos/006_diagnosticos_previos.sql`), incluida la captura "antes" de `pedidos` (B1). **Estado: ejecutado por la usuaria en Supabase (PostgreSQL 17).** Resultados: la columna `rol` y las tablas del Catálogo no existen (P1/P2); 1 membresía y 1 negocio (P3); `gen_random_uuid` disponible (P4); propietario `postgres` con `BYPASSRLS` (P5); sin objetos residuales (P6); existen `anon`, `authenticated`, `service_role` y `auth.users` (P7). Las cuatro funciones existentes (`negocio_del_empleado` y las de Pedidos) son `SECURITY DEFINER`, con propietario `postgres` y `EXECUTE` solo para `authenticated` entre los tres roles; `negocio_del_empleado` conserva `search_path=public, pg_temp` y las otras tres tienen `search_path` vacío (D1/D2). RLS activo en las tres tablas existentes (D3); `authenticated` solo con `SELECT` sobre membresías, sin escritura directa ni privilegios por columna (D4); restricciones y políticas coinciden con el diseño (D5/D6). Línea base B1: 10 pedidos, hash `eccb509162e2a886c6885b9c2467be45`. Observaciones: `anon` ya carecía de `EXECUTE` sobre `negocio_del_empleado` (`007` solo lo reafirma); `MAINTAIN` aparecía concedido a `anon`, `authenticated` y `service_role` sobre `empleados_negocios` (`006` lo revoca a PUBLIC, `anon` y `authenticated` con `REVOKE ALL`, y su bloque `DO` y la verificación V3 lo comprueban; requiere PostgreSQL 17 o superior); `service_role` conserva `TRUNCATE`, `REFERENCES` y `TRIGGER` (ver Riesgos).
2. Aplicación individual de `006_catalogo.sql`. **Estado: aplicado por la usuaria el 29/11/2026.**
3. Verificación de solo lectura: Parte A de `supabase/diagnosticos/006_verificacion_posterior.sql`. Las comprobaciones que dependen de `007` (por ejemplo el `search_path` y el `EXECUTE` de `negocio_del_empleado`) muestran "pendiente hasta 007" en este paso en lugar de fallar. **Estado: verificado por la usuaria** en PostgreSQL 17.11, usuario postgres con `BYPASSRLS`, `SELECT` sobre `auth.users` permitido, zona horaria UTC. Resultados: V1, 10 pedidos con hash intacto `eccb509162e2a886c6885b9c2467be45`. V2, tres tablas creadas, propietario postgres, RLS activo y forzado; columna `rol` text NOT NULL DEFAULT 'empleado'; 1 membresía, 1 empleado, 0 administradores, 0 roles inválidos. V3, 96/96 comprobaciones de privilegios por tabla correctas, 0 privilegios efectivos por columna no autorizados, `MAINTAIN` revocado para `anon` y `authenticated`. V4, 15 funciones de postgres con `BYPASSRLS`, 13 `SECURITY DEFINER` y 14 con `search_path` vacío; `negocio_del_empleado` conserva `public, pg_temp` (pendiente hasta 007). V5, 60/60 comprobaciones de `EXECUTE`. V6, 10 índices válidos y listos, incluido `idx_registros_precio_producto_secuencia`. V7, ambos triggers habilitados, tipos 27 y 34, función de rechazo correcta. V8, 8 políticas RLS correctas; las 5 originales conservadas. V9, comprobación compacta independiente de 20 casos de normalización en PostgreSQL, 20/20; **el V9 completo de 36 casos sigue pendiente**. La reejecución de `006` para idempotencia no consta en lo registrado. Los pasos 6 a 10 siguen pendientes.
4. Aplicación individual de `007_endurecer_negocio_del_empleado.sql`. **Estado: aplicada con éxito en Supabase el 30/11/2026, hecho registrado por la usuaria con autorización expresa.**
5. Verificación de solo lectura: Parte A otra vez (ahora `negocio_del_empleado` debe mostrar `ok`), más la revisión D1 a D3 de la tarea `4.4`, y comparación del conteo y el hash de `pedidos` con B1. **Estado: verificado por la usuaria (hecho registrado con autorización expresa).** Resultados: verificación agrupada posterior a `007`, 56/56; V9 completo, 36/36 en PostgreSQL; 15/15 funciones con propietario `postgres`, `BYPASSRLS` y `search_path` vacío (incluida `negocio_del_empleado`); 13 `SECURITY DEFINER` ejecutables por `authenticated`; las 2 auxiliares (`normalizar_texto_catalogo` y la función del trigger) no son `SECURITY DEFINER` ni ejecutables por clientes; 0 funciones ejecutables por `anon`, `PUBLIC` o `service_role`; 8 políticas RLS con nombres, roles, operaciones, condiciones y restricciones conservados; 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` intacto; 1 membresía, 1 empleado, 0 administradores, 0 roles inválidos; 0 productos, categorías y registros de precio; ambos triggers de inmutabilidad habilitados. El riesgo heredado del `search_path` de `negocio_del_empleado` queda resuelto en la base; solo falta la regresión manual de Pedidos (tarea `4.7`) para darlo por cerrado según `4.9`. Pendiente de `4.2` (por eso sigue abierta): solo la reejecución de `006` para comprobar la idempotencia (Requisito 16.3), que no consta. Decisión de la usuaria: se hará después en un entorno aislado (no en producción); el Requisito 16.3 no se elimina. Las fechas ya constan: `006` el 29/11/2026 y `007` el 30/11/2026. **Revisión de funciones de la tarea `4.4`: ejecutada por la usuaria en Supabase el 30/11/2026** (`supabase/diagnosticos/4_4_revision_funciones.sql`, solo lectura). Resultados: 13/13 funciones con `ok = true`; 13/13 con `usa_auth_uid = true`; 13/13 con `deriva_negocio_de_membresia = true`; solo `crear_pedido` recibe el negocio como parámetro, como se esperaba; las 13 devolvieron su MD5 de definición (la usuaria los conserva fuera del repositorio y no se transcriben); 0 comprobaciones fallidas. La tarea `4.4` sigue abierta hasta registrar la Parte B (pruebas de comportamiento de la tarea `4.5`), que verifica el comportamiento real.
6. Asignación autorizada del primer Administrador de cada Negocio (`supabase/admin/asignar_primer_administrador.sql`, tarea `4.3`). **Estado: realizada el 30/11/2026 en Supabase con autorización expresa y verificación previa del SHA-256 del script.** Se ejecutó una adaptación de la Parte 2 del script, con comprobaciones adicionales (UUID exacto de la membresía, correo confirmado y ausencia previa de administradores). Resultados: 11/11 comprobaciones posteriores conformes; 1 membresía; 1 administrador; 0 empleados; 0 roles inválidos; cuenta correcta (true); 0 negocios sin administrador (condición de despliegue 18.4 satisfecha); 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` intacto; 0 categorías, 0 productos y 0 registros de precio. La adaptación ejecutada no está versionada en el repositorio porque contiene datos reales.
7. Creación autorizada de usuarios y Negocios de prueba (A y B, con Administrador y Empleado; los Administradores de prueba reciben su rol con el mismo procedimiento del paso 6, autorizado aparte). **Estado (parcial): creación del negocio de prueba "ZZ Prueba A" y sus dos membresías realizada el 01/12/2026 a las 12:09 p. m., hora del centro de México, en Supabase y con autorización expresa** (`supabase/pruebas/4_5_crear_datos_prueba.sql`, SHA-256 `6AE266AFDD72333F97003A3F70A80C6C90FCE56A6E5D152853925FEAAD7D4BE6`, verificado antes de ejecutar). Parte 1 (verificación previa) aprobada: 1 negocio, 1 membresía, 1 administrador, 0 negocios "ZZ Prueba A"; las dos cuentas de prueba existen, con correo confirmado y 0 membresías. Parte 2 ejecutada correctamente (`BEGIN` … `COMMIT`). Verificación posterior: 13/13 comprobaciones aprobadas. Estado resultante: 2 negocios; 3 membresías; 2 administradores; 1 empleado; 1 negocio "ZZ Prueba A" con 2 membresías (Administrador A como administrador y Empleado A como empleado); el Administrador B (administrador real) conserva su membresía original; 10 pedidos con hash `eccb509162e2a886c6885b9c2467be45` intacto; 0 productos, 0 categorías y 0 registros de precio. Siguiente paso: Partes B y C de `supabase/diagnosticos/006_verificacion_posterior.sql` (pendientes de autorización). En la Parte C, C3 debe mostrar ahora administrador 2 y empleado 1 (no el estado anterior a la creación).
8. Pruebas de comportamiento (Parte B y Parte C de `006_verificacion_posterior.sql`), matriz de aislamiento y concurrencia con dos sesiones. **Estado (parcial): Partes B y C ejecutadas el 01/12/2026 en Supabase, con autorización expresa.** Versión revisada de `006_verificacion_posterior.sql`: 1676 líneas, SHA-256 `FFC15C4D04DBA2E09D54D85B10BBDF90F448670B0CD171C0E06C200D60D9964A`. Revisión previa a la ejecución: B7b (visibilidad de inactivos por rol), B6 (exactamente 2 registros), B9 (conteos completos del negocio A), B10b (como `authenticated`, con `WITH ORDINALITY` y 4 registros), B11 (como propietario, con la instantánea de B0b), comparaciones con `IS DISTINCT FROM`, B12 con 17 marcas y C5 con el estado global. Parte B, primer intento: detenido correctamente por B0 (`FALLO PARAMETROS`) porque los marcadores UUID no se habían sustituido; sin efectos (transacción revertida). Parte B, segundo intento con los UUID correctos (Negocio A = "ZZ Prueba A", con Administrador A y Empleado A; Negocio B = el negocio real, con su administrador como Administrador B): resultado `[{"resultado":"PARTE B APROBADA"}]`; B12 alcanzado y las 17 marcas comprobadas (b0b, b1, b2, b2a, b3, b4, b4b, b4c, b5, b6, b7, b7b, b8, b9, b10, b10b, b11); terminó con `ROLLBACK`. Los 115 `NOTICE` individuales no se contaron a mano: la aprobación se acredita por B12 y por la ausencia de errores. Parte C5: 9/9 comprobaciones aprobadas: 2 negocios, 3 membresías, 2 administradores, 1 empleado, 0 productos, 0 categorías, 0 registros de precio, 10 pedidos y hash `eccb509162e2a886c6885b9c2467be45` intacto. Conclusión: la tarea `4.4` queda verificada contra la base real (comportamiento real comprobado con la Parte B). La tarea `4.5` sigue abierta hasta completar las pruebas REST (`supabase/pruebas/4_5_pruebas_rest.md`) y la limpieza; la matriz de concurrencia (tarea `4.6`) sigue pendiente. La tarea `4.2` sigue abierta: la idempotencia de `006` y `007` está pendiente en un entorno aislado. **Pruebas REST de la tarea `4.5`: ejecutadas manualmente el 02/12/2026 en Supabase, con autorización expresa.** Archivo `supabase/pruebas/4_5_pruebas_rest.md`: versión de 1491 líneas, SHA-256 `A07B8416A06D249BE290F0651D199AFE363EB951EC796733623D43322A57ED40`; bloques `fetch` desde DevTools, un perfil de navegador por actor. Resultados: Bloque 1 (Administrador A, preparación y controles positivos) 12/12; Bloque 2 (Empleado A, casos 1, 2 y 3) 26/26; Bloque 3 (Administrador B, casos 4 y 5) 18/18; Bloque 4 (Administrador A, verificación posterior) 6/6; consulta SQL final de solo lectura 17/17. Total: 79/79 comprobaciones aprobadas. Estado final: 2 negocios; 3 membresías (2 administradores, 1 empleado); 1 producto, 1 categoría y 1 registro de precio, exclusivamente en "ZZ Prueba A"; precio vigente 50.00; 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto; 0 datos de catálogo en el negocio real. Incidencias superadas durante la ejecución: problemas temporales de DNS y la recuperación de contraseña de una cuenta de prueba (el enlace de recuperación redirigía a la app, que no tiene formulario de nueva contraseña); se resolvieron sin cambios en el código ni en la base de la app, conservando UUID y membresías. Pendiente como funcionalidad futura, fuera del alcance de esta spec: recuperación de contraseña desde la interfaz (manejar el evento `PASSWORD_RECOVERY` de `onAuthStateChange` y llamar a `auth.updateUser`); consta también en la sección Riesgos. Los datos de prueba se conservan para la tarea `4.6` (concurrencia). La tarea `4.5` sigue abierta hasta la limpieza (`supabase/pruebas/4_5_limpieza.sql`), que se ejecutará después de `4.6` (y de `4.8` si aplica). **Pruebas de concurrencia e integridad de la tarea `4.6`: ejecutadas manualmente el 04/12/2026 en Supabase, con autorización expresa.** Archivo `supabase/pruebas/4_6_concurrencia.md`: versión de 1338 líneas, SHA-256 `3B453982954AD4D77DE4EC39E3C98A062658E6962262741D69F6A5022F168A9B`; Administrador A, bloques `fetch` desde DevTools. Resultados: C1 (preparación de dos productos "ZZ Carrera" inactivos con el mismo nombre normalizado) 14/14; C2 (carrera de reactivación) 12/12, con una solicitud HTTP 200 y la otra HTTP 400 CF107 según la validación del script, y quedan 1 producto activo y 1 inactivo; C3 (carrera de precios 61.00/62.00) 15/15, ambas HTTP 200, historial consistente por secuencia y precio vigente igual al último registro; consulta SQL final de solo lectura 24/24 con `ok = true`. Total: 65/65 filas conformes, incluidas 2 filas informativas de solapamiento de intervalos del cliente. Estado final: 2 negocios; 3 membresías; 3 productos; 1 categoría; 5 registros de precio; 0 eslabones rotos; 0 registros del catálogo fuera de "ZZ Prueba A"; 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto. Alcance y limitaciones: se probaron dos solicitudes concurrentes del mismo usuario (mismo JWT) como dos transacciones de PostgREST; NO se probaron dos sesiones autenticadas independientes, y los tiempos del cliente no confirman directamente el solapamiento de transacciones en PostgreSQL. Por eso la tarea `4.6` queda PARCIALMENTE completada (sigue `[-]`); completar esos dos puntos queda aplazado para después del hackathon. Los datos de prueba se conservan hasta la limpieza de `4.5` (`supabase/pruebas/4_5_limpieza.sql`, pendiente de autorización). **Limpieza de la tarea `4.5`: ejecutada manualmente el 04/12/2026 en Supabase, con autorización expresa.** Archivo `supabase/pruebas/4_5_limpieza.sql`: 723 líneas, SHA-256 `EDB6677A81513997A954FC42D0787E88FAE7AAF93B42F863F531BAA8426EC16B`, archivo sin modificar (los marcadores se sustituyeron solo en el SQL Editor). Validaciones previas a la limpieza: 16/16. Parte 2 (transaccional): ejecutada correctamente tras un primer intento con error de sintaxis por ejecución incompleta del bloque, sin efectos (la transacción se revirtió). Parte 3.a: no consta evidencia independiente registrada. Ambas cuentas de prueba fueron eliminadas en Authentication. Verificación final ampliada: 13/13 con `ok = true`. Estado final: 2 negocios; 1 membresía (la administradora del negocio original); 0 cuentas y 0 membresías de prueba; 0 productos activos de prueba; 3 productos de prueba inactivos; 1 categoría y 6 registros de precio conservados en "ZZ Prueba A" (historial inmutable, el negocio no se puede eliminar); 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto. Conclusión: `4.5` cerrada (REST 79/79, Partes B y C aprobadas, limpieza y verificación final ampliada satisfactorias), con la salvedad de que la Parte 3.a no tiene evidencia independiente.
9. Regresión de Pedidos con un Empleado de prueba. **Estado (lista mínima): ejecutada manualmente el 04/12/2026 con el administrador real, en solo lectura y antes de la limpieza de `4.5`.** Forma parte de las 19/19 comprobaciones manuales aprobadas en total (junto con el paso 10). NO se ejecutó el resto del alcance completo de `4.7` (p. ej. creación de pedidos tras la limpieza).
10. Validación manual del Catálogo como Administrador y como Empleado. **Estado (lista mínima acordada): ejecutada manualmente el 04/12/2026 como Administrador A y como Empleado A.** Forma parte de las 19/19 comprobaciones manuales aprobadas en total. El registro de precio adicional (de 5 a 6) procede del cambio de precio hecho desde la interfaz en esta prueba. NO se ejecutó el resto del alcance completo de `4.8` (p. ej. NVDA, Safari, pruebas exhaustivas de interfaz); no se declaran aprobadas pruebas no realizadas.

La Parte A no necesita usuarios de prueba y puede ejecutarse tras `006` y tras `007`; la Parte B sí los necesita y por eso va después de los pasos 6 y 7. Reaplicar `006` con datos ya cargados es seguro: no modifica filas ni roles (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, restricciones con nombre dentro de `CREATE TABLE`, `CREATE INDEX IF NOT EXISTS`, `DROP POLICY IF EXISTS` más `CREATE POLICY`, `DROP TRIGGER IF EXISTS` más `CREATE TRIGGER`, `CREATE OR REPLACE FUNCTION` con el mismo tipo de retorno), y su bloque `DO` de verificación detecta cualquier restricción o índice que falte.

### Cierre funcional (04/12/2026)

**Evidencias:**

- Pruebas automatizadas 1473/1473 en 62 archivos, lint 0/0 y build correcto con aviso de chunk mayor de 500 kB (se reconfirman en la ejecución final del 04/12/2026).
- REST/SQL 79/79; concurrencia 65/65; pruebas manuales 19/19 (lista mínima de `4.7` y `4.8`); validaciones previas a la limpieza 16/16; verificación final de la limpieza 13/13.

**Estado final de la base:** 2 negocios; 1 membresía (administradora del negocio original); 0 cuentas y 0 membresías de prueba; 0 productos activos de prueba; 3 productos de prueba inactivos, 1 categoría y 6 registros de precio conservados en "ZZ Prueba A" (historial inmutable); 10 pedidos originales con hash `eccb509162e2a886c6885b9c2467be45` intacto.

**Pendientes aplazados para después del hackathon:**

- Idempotencia de `006` y `007` en un entorno aislado (`4.2`).
- Concurrencia con dos sesiones autenticadas independientes y comprobación directa del solapamiento de transacciones en PostgreSQL (`4.6`).
- Alcance completo de `4.7` y `4.8` no cubierto por la lista mínima.
- Recuperación de contraseña desde la interfaz.
- Verificación con NVDA y Safari.
- División del bundle.
- Endurecimiento de `service_role`.

### Diagnósticos previos de solo lectura (antes de aplicar `006`, análogos a D1–D9 de `gestion-de-pedidos`)

```sql
-- P1. Confirmar que empleados_negocios aún no tiene columna 'rol'.
-- P2. Confirmar que no existen ya las tablas categorias/productos/registros_precio.
-- P3. Conteo de membresías existentes (para comparar con el 100% que recibirá 'empleado').
SELECT count(*) FROM public.empleados_negocios;
-- P4. Confirmar que la extensión pgcrypto/gen_random_uuid() está disponible (ya la usa 001).
-- P5. Confirmar el propietario administrativo disponible para las nuevas funciones
--     (debe coincidir con el de crear_pedido/editar_pedido, ver D1 más arriba).
```

---

## Frontend

### `src/utils/precio.js`

```js
// Expresión equivalente a la de las funciones SQL: 1 a 8 dígitos enteros,
// punto decimal opcional con 1 o 2 decimales. Se aplica sobre btrim(texto).
export const PATRON_PRECIO = /^[0-9]{1,8}(\.[0-9]{1,2})?$/

/** Valida el texto de un precio para Producto activo (> 0) o permite 0.00 si se indica. */
export function validarPrecioTexto(texto, { permitirCero = false } = {}) { /* → { ok, mensaje? } */ }

/** Convierte un texto ya validado a un valor decimal exacto representado como string. */
export function normalizarPrecioTexto(texto) { /* → "189.50" */ }

/** Formatea un precio (string o number finito) a "$1,234.50" + sufijo de unidad opcional. */
export function formatearPrecio(precio, unidadVenta) { /* → "$189.50 / kg" */ }
```

No usa `parseFloat` para decidir validez (evita el redondeo de punto flotante); la validación es puramente de expresión regular sobre el texto, y la conversión a valor numérico para cálculos de presentación solo ocurre después de confirmar el formato.

### `src/utils/filtrosCatalogo.js`

```js
export { normalizarTexto } from './filtrosPedido.js'  // reutilizado, no duplicado

export function coincideBusquedaProducto(producto, consulta) { /* nombre + sku normalizados */ }
export function filtrarPorCategoria(productos, categoriaId) { /* '' = todas, 'sin-categoria' = sin asignar */ }
export function filtrarPorEstadoProducto(productos, filtro) { /* solo relevante para admin */ }
export function filtrarCatalogo(productos, { busqueda, categoriaId, estado }) { /* AND de las tres */ }

export const PATRON_SKU = /^[A-Za-z0-9_-]{1,40}$/
export function validarSku(texto) { /* → { ok, mensaje? }; vacío/solo espacios = sin SKU, válido */ }
export function normalizarSku(texto) { /* → lower(trim(texto)) para comparar unicidad en el cliente antes de enviar */ }
```

### `src/hooks/useRol.js` y `src/hooks/useCatalogo.js`

Ver "Components and Interfaces" más arriba.

### Componentes en `src/components/catalogo/`

Ver "Components and Interfaces". Reutilizan `src/components/pedidos/campos/` sin crear componentes de campo nuevos (Requisito 14.5).

---

## Compatibilidad con Pedidos

- **Qué no se toca**: tablas `negocios` y `pedidos`, sus índices, sus políticas RLS, sus privilegios, y las funciones `crear_pedido`, `editar_pedido`, `marcar_pedido_preparado`. La única excepción es la redefinición compatible de `negocio_del_empleado` (migración `007`), que conserva firma, resultado, propietario y privilegios.
- **Cómo se verifica**:
  1. Ejecutar la suite existente de `gestion-de-pedidos` (43 archivos, 1031 pruebas) sin modificar sus archivos de prueba; se espera 0 fallidas (Requisito 13.6).
  2. Antes y después de aplicar `006`/`007`, comparar el conteo y un hash de TODAS las columnas de `pedidos` con la misma consulta en los tres sitios (B1 de `006_diagnosticos_previos.sql`, V1 y C2 de `006_verificacion_posterior.sql`): `SELECT count(*) AS total, md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS hash FROM public.pedidos p;`. `to_jsonb(p)` incluye todas las columnas presentes y futuras, el orden por `id` es determinista y el resultado solo muestra un conteo y un hash (ningún dato personal). Limitaciones: una columna nueva añadida a `pedidos` entre el diagnóstico y la verificación cambiaría el hash (`006` y `007` no añaden columnas a `pedidos`), y los `timestamptz` se serializan en la zona horaria de la sesión, por lo que las ejecuciones deben usar el mismo cliente y configuración (UTC en el SQL Editor de Supabase).
  3. Confirmar manualmente (con autorización) que `crear_pedido`, `editar_pedido` y `marcar_pedido_preparado` siguen devolviendo resultados correctos para un empleado de prueba tras `007`.

---

## Integración futura (solo diseño, no se implementa)

- **Inventario**: una futura tabla `existencias` referenciaría `productos(id)` mediante la misma convención de clave foránea compuesta `(negocio_id, producto_id)` usada por `registros_precio`, para descontar o reponer existencias por Producto.
- **Pedidos y precio histórico**: una futura tabla `lineas_pedido` podría referenciar `productos.id` y congelar el precio unitario vigente en el momento del pedido copiando el valor de `productos.precio_vigente` (o el `registros_precio` vigente en esa fecha, mediante la propiedad de orden del Requisito 17.3: el precio en una fecha se reconstruye ordenando por `secuencia` y usando `cambiado_en` como fecha, monótona por producto gracias a `clock_timestamp()` tras el bloqueo salvo ajustes del reloj del servidor) a una columna propia de la línea, de modo que un cambio de precio posterior nunca altere pedidos ya creados — igual que hoy el campo libre `productos` de `pedidos` no se recalcula (Requisito 13.1).
- **Ventas y WhatsApp**: no se diseñan en este módulo; el identificador estable (`productos.id`, UUID inmutable) y el Historial_Precios inmutable son las dos piezas que cualquier integración futura necesitará para no quedar huérfana ni perder trazabilidad de precios.

Ninguna tabla, columna, función ni componente de estas integraciones se crea en este módulo (Requisito 17.5).

---

## Correctness Properties

*Una propiedad es una característica o comportamiento que debe mantenerse en todas las ejecuciones válidas de un sistema: en esencia, un enunciado formal de lo que el sistema debe hacer. Las propiedades son el puente entre especificaciones legibles por humanos y garantías verificables de forma automática.*

Las reglas puramente de infraestructura (RLS, privilegios SQL, aislamiento real entre Negocios, regresión de Pedidos) no son candidatas a PBT: se verifican con pruebas de integración y con la verificación manual de aislamiento (Requisito 18.2/18.3), descritas en Testing Strategy. Las propiedades siguientes cubren la lógica pura de JavaScript (validación y formato de precio, normalización, filtrado) y, para las reglas de negocio que viven en SQL pero tienen una invariante expresable sobre un modelo en memoria (unicidad de nombre al reactivar, idempotencia de cambio de estado, consistencia del historial), se modela esa invariante como función pura para poder probarla con PBT como documentación ejecutable de la regla, complementada siempre por la prueba de integración SQL real.

### Property 1: Validación de precio coincide con las reglas del Requisito 8

*Para todo* texto arbitrario, `validarPrecioTexto` acepta el texto si y solo si, tras eliminar espacios exteriores, es una secuencia de 1 a 8 dígitos con un punto decimal opcional seguido de 1 o 2 dígitos, el valor numérico resultante es mayor que 0 (o igual a 0 solo cuando `permitirCero` es verdadero) y menor o igual que 9,999,999.99; cualquier otro texto (vacío, con letras, con signo, con separador de miles, con notación exponencial, con más de 2 decimales, `NaN`, `Infinity`) se rechaza.

**Validates: Requirements 3.6, 3.7, 8.2, 8.3, 8.4, 8.9**

### Property 2: Formato de precio es el inverso de la validación (round-trip)

*Para todo* precio válido según la Propiedad 1 (0.00 a 9,999,999.99 con hasta 2 decimales), convertir el texto capturado a valor almacenado con `normalizarPrecioTexto` y volver a formatear ese valor con `formatearPrecio` produce una cadena que, al quitarle el símbolo `$`, las comas y el sufijo de unidad, representa el mismo valor numérico que el texto original.

**Validates: Requirements 4.2, 8.7, 8.8**

### Property 3: Normalización de texto JS coincide con la normalización SQL en los casos del dominio

*Para todo* nombre tomado de un conjunto de casos compartidos entre JavaScript y SQL (con vocales acentuadas, diéresis, ñ compuesta y descompuesta, mayúsculas y espacios redundantes), el resultado de `normalizarTexto` (JS, `src/utils/filtrosPedido.js`) y el resultado simulado de `normalizar_texto_catalogo` (SQL, reimplementado en JS para la prueba a partir de la misma tabla de traducción) son idénticos carácter por carácter.

**Validates: Requirements 3.8, 5.3, 6.6, 16.11**

### Property 4: El filtrado combinado del Catálogo es la intersección exacta de sus condiciones

*Para toda* lista de Productos y toda combinación de búsqueda, categoría y filtro de estado, un Producto aparece en `filtrarCatalogo(productos, filtros)` si y solo si cumple simultáneamente: su nombre o su SKU normalizados contienen cada palabra normalizada de la búsqueda, su categoría coincide con el filtro de categoría (o el filtro es "todas"), y su estado coincide con el filtro de estado (o el filtro es "todos" o el usuario no es administrador).

**Validates: Requirements 5.2, 5.3, 5.5, 5.7, 19.10**

### Property 5: Formato y validación de SKU

*Para todo* texto arbitrario, `validarSku` lo acepta si y solo si, tras eliminar espacios exteriores, tiene entre 1 y 40 caracteres compuestos únicamente de letras ASCII, dígitos, guion y guion bajo, o si el texto está vacío o compuesto solo de espacios (equivalente a "sin SKU"); cualquier otro texto (más de 40 caracteres, con espacios interiores, con otros símbolos) se rechaza.

**Validates: Requirements 19.2, 19.3**

### Property 6: Unicidad de nombre normalizado solo contra Productos activos (modelo en memoria)

*Para todo* conjunto de Productos de un mismo Negocio (cada uno con un nombre y un estado `activo` o `inactivo`) y todo nombre candidato para crear o para poner en estado `activo` (alta o reactivación), la operación se rechaza por nombre duplicado si y solo si existe en el conjunto otro Producto **activo**, distinto del propio, cuyo nombre normalizado coincide con el candidato; la existencia de Productos inactivos con el mismo nombre normalizado nunca bloquea la operación.

**Validates: Requirements 3.8, 11.4, 11.13, 12.13**

### Property 7: Cambiar el estado de un Producto es idempotente

*Para todo* Producto y todo estado destino (`activo` o `inactivo`), aplicar `cambiarEstado(producto, estado)` dos veces seguidas produce el mismo Producto resultante (mismo `precioVigente`, mismo `actualizadoEn`) que aplicarlo una sola vez, siempre que la primera aplicación haya tenido éxito.

**Validates: Requirements 12.9**

### Property 8: El historial de precios preserva la cadena de precio anterior/nuevo

*Para toda* secuencia de cambios de precio válidos aplicados en orden a un Producto recién creado, el Historial_Precios resultante, ordenado del más reciente al más antiguo por `secuencia` (criterio definitivo; la fecha es solo el dato mostrado), cumple que el `precioNuevo` de cada Registro_Precio coincide con el `precioAnterior` del Registro_Precio inmediatamente más reciente que le sigue en esa lista, y que el primer Registro_Precio (el más antiguo, el del alta) tiene `precioAnterior = null`.

**Validates: Requirements 9.3, 10.2, 10.4, 17.3**

---

## Error Handling

### Tabla de Código_Error (serie CF) → mensaje en español

| Código | Causa | Mensaje mostrado |
|---|---|---|
| CF101 | Sin sesión o sin Membresía | "Tu sesión ha expirado. Por favor inicia sesión de nuevo." |
| CF102 | Permisos insuficientes | "No tienes permiso para realizar esta acción." |
| CF103 | Producto no encontrado | "Este producto ya no está disponible. Actualiza el catálogo." |
| CF104 | Categoría no encontrada | "La categoría seleccionada ya no está disponible. Actualiza el catálogo." |
| CF105 | Nombre inválido (longitud) | "El nombre debe tener entre 1 y 100 caracteres." (50 para categoría) |
| CF106 | Nombre duplicado | "Ya existe un producto activo con ese nombre." / "Esa categoría ya existe." |
| CF107 | Conflicto de nombre al reactivar | "No se puede reactivar: ya hay un producto activo con ese nombre." |
| CF108 | SKU inválido | "El SKU debe tener entre 1 y 40 caracteres: letras, dígitos, guion y guion bajo." |
| CF109 | SKU duplicado | "Ya existe un producto con ese SKU en tu negocio." |
| CF110 | Descripción inválida | "La descripción no puede superar los 500 caracteres." |
| CF111 | Unidad de venta inválida | "Selecciona una unidad de venta válida." |
| CF112 | Unidad de venta inmodificable | "La unidad de venta no se puede cambiar. Desactiva este producto y crea uno nuevo." |
| CF113 | Precio inválido | "Ingresa un precio válido mayor que 0.00 y hasta 9,999,999.99, con máximo 2 decimales." |
| CF114 | Precio inválido para producto activo | "No se puede reactivar un producto con precio $0.00. Cambia el precio primero." |
| CF115 | Precio sin cambios | "El precio nuevo es igual al precio vigente." |
| CF116 | Motivo inválido | "El motivo no puede superar los 200 caracteres." |
| CF117 | Producto inactivo | "No se puede cambiar el precio de un producto inactivo." |
| CF118 | Estado de producto inválido | "No se pudo actualizar el estado del producto. Intenta de nuevo." |
| (sin traducción / sin código) | Fallo no clasificado | "La operación no se completó. Puedes intentarlo de nuevo." |
| (fallo de red / incierto) | Conexión perdida durante una escritura | "No se pudo confirmar la operación por un problema de conexión. Actualiza el catálogo antes de volver a intentarlo." |

`catalogoService.clasificarErrorCatalogo` sigue el mismo patrón que `pedidosService.clasificarErrorComun`: nunca expone el texto técnico de PostgreSQL ni nombres de tablas, distingue errores de red (`incierto: true`) de rechazos del servidor, y cualquier código no listado cae en el mensaje genérico (Requisito 16.10).

---

## Testing Strategy

### Unitarias y de propiedades (Vitest + fast-check, ≥100 casos)

- `src/utils/precio.test.js` — ejemplos: `$0.01`, `$9,999,999.99`, rechazo de `10.005`, rechazo de `-1`, rechazo de `Infinity` como texto.
- `src/utils/precio.property.test.js` — Propiedades 1 y 2 (fast-check, mínimo 100 casos cada una).
  Tag: `// Feature: catalogo-de-productos, Property 1: ...` / `Property 2: ...`.
- `src/utils/filtrosCatalogo.property.test.js` — Propiedades 3, 4 y 5.
- `src/utils/catalogoModelo.property.test.js` (modelo puro en memoria, sin Supabase) — Propiedades 6, 7 y 8.
- `src/hooks/useCatalogo.*.test.jsx`, `src/components/catalogo/*.test.jsx` — ejemplos de interacción (alta, edición, cambio de precio con confirmación, desactivar/reactivar, filtros, Gestor de Categorías, candados por producto, navegación Pedidos/Catálogo, accesibilidad de paneles), siguiendo el mismo estilo que los archivos `*.test.jsx` de `src/components/pedidos/`.
- `src/services/catalogoService.*.test.js` — clasificación de errores CF1xx, mapeo de filas SQL a camelCase, `incierto`.

**Balance de pruebas unitarias**: se limitan a ejemplos concretos (un caso por Código_Error, casos límite documentados en los requisitos como `0.01`/`9999999.99`/`10.005`, interacción de teclado) y a puntos de integración entre componentes; la cobertura amplia de entradas queda a cargo de las pruebas de propiedades.

### Pruebas SQL de la migración (scripts de verificación, ejecución futura con autorización)

- Seguir el orden de la sección "Procedimiento de integración" (diagnósticos, `006`, verificación Parte A, `007`, verificación Parte A, Administrador, usuarios de prueba, Parte B, regresión de Pedidos, validación manual), sobre una copia de desarrollo del proyecto de Supabase (nunca sobre producción sin autorización).
- Repetir la ejecución de `006` una segunda vez y confirmar que termina sin error ni duplica objetos (Requisito 16.3).
- Ejecutar los diagnósticos D1–D3 (sección "Revisión de funciones existentes") y registrar el resultado con fecha.
- Confirmar manualmente, con un Administrador de prueba: alta, edición, cambio de precio (incluida la concurrencia con dos sesiones sobre el mismo Producto), desactivación, reactivación (incluido el conflicto de nombre), gestión de Categorías y consulta de historial.
- Confirmar manualmente, con un Empleado de prueba: solo ve Productos activos, no ve ningún control de gestión, y toda llamada directa a las funciones de escritura se rechaza con CF102.

### Verificación real del aislamiento (obligatoria antes del despliegue, Requisito 18.2/18.3)

Con autorización expresa de la usuaria, crear dos Negocios de prueba (A y B), cada uno con un Administrador y un Empleado de prueba, y ejecutar la siguiente matriz:

| Caso | Actor | Acción | Resultado esperado |
|---|---|---|---|
| 1 | Empleado A | `SELECT` directo de `productos`/`categorias`/`registros_precio` filtrando por `negocio_id` de B | 0 filas |
| 2 | Administrador A | `SELECT` directo de `registros_precio` de B | 0 filas |
| 3 | Empleado A | `rpc('cambiar_precio_producto', { p_producto_id: <id de B> })` | Error (CF103, indistinguible de un id inexistente) |
| 4 | Empleado A | `rpc('crear_producto', ...)` (escalamiento: empleado intentando acción de administrador) | Error CF102 |
| 5 | Empleado A | `UPDATE` directo de `empleados_negocios.rol` propio a `administrador` | Rechazado (sin privilegio) |
| 6 | Empleado A | `SELECT` directo de `registros_precio` de su propio Negocio A | 0 filas o denegación (solo administrador lee historial) |
| 7 | Administrador A y B simultáneos | Dos sesiones cambian el precio del mismo Producto de A al mismo tiempo | Las operaciones se serializan; el segundo Registro_Precio tiene `precioAnterior` igual al `precioNuevo` del primero |
| 8 | Administrador A | `rpc` con el id de una Categoría de B al crear/editar un Producto | Error (CF104, indistinguible de un id inexistente) |

Cada caso se registra con fecha de ejecución. Al terminar, los datos de prueba se desactivan (`estado = 'inactivo'` en Productos, sin tocar Categorías) o se marcan de forma reconocible; no se eliminan filas de `registros_precio` (inmutabilidad) ni se usan datos de Negocios reales.

#### Propuesta de ejecución de la tarea 4.5 (preparada, pendiente de autorización expresa)

- **Asignación:** Negocio A = negocio de prueba nuevo "ZZ Prueba A", con dos cuentas de prueba nuevas (Administrador A y Empleado A). Negocio B = el negocio real, con el administrador real como "Administrador B".
- **Por qué es seguro reutilizar el negocio real:** solo participa en (a) la Parte B de `006_verificacion_posterior.sql`, cuyas escrituras se descartan con `ROLLBACK`, (b) lecturas que deben devolver 0 filas del negocio A, y (c) intentos de escritura sobre recursos de A que deben fallar sin escribir nada. Nunca se crean datos confirmados en el negocio real.
- **Advertencias:** las secuencias (identidad `secuencia` de `registros_precio`) avanzan aunque haya `ROLLBACK`; quedan huecos inocuos. La Parte B no llama a funciones de Pedidos, así que `ultimo_folio` y los pedidos no cambian; la Parte C y una consulta final comprueban el conteo (10) y el hash de `pedidos`.
- **Cobertura de la Parte B con esta asignación:** aislamiento entre negocios en escritura (B4, B4c) y en lectura (B4b); permisos de Empleado y Administrador (B3, CF102); escrituras directas prohibidas, incluidos `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` y `UPDATE` de `rol` (B2, B2a); historial inmutable, con `UPDATE`, `DELETE` y `TRUNCATE` rechazados (B10); y atomicidad, con fallos que no dejan producto ni registro (B9). Los datos del negocio B se crean dentro de la transacción, así que la Parte B no supone que B esté vacío ni exige datos previos.
- **Archivos (plantillas, sin valores reales, no ejecutados):** `supabase/pruebas/4_5_crear_datos_prueba.sql` (creación del negocio de prueba y sus 2 membresías; exige el estado inicial exacto de 1 negocio, 1 membresía administradora y 10 pedidos con su hash, antes y después de los `INSERT`, y muestra el id del negocio de prueba), `supabase/pruebas/4_5_pruebas_rest.md` (casos por la API real que no pueden hacerse con `ROLLBACK`: lecturas y escrituras directas del Empleado A, CF102, CF103 y CF104 desde el Administrador B), `supabase/pruebas/4_6_concurrencia.md` (carrera de reactivaciones y de cambios de precio) y `supabase/pruebas/4_5_limpieza.sql`.
- **Datos que persisten:** todo se crea por las funciones reales como Administrador A (`crear_producto`, `cambiar_estado_producto`, `cambiar_precio_producto`). Quedan en el negocio de prueba 3 productos (`ZZ Prueba Producto 1` y dos `ZZ Carrera` de la carrera de reactivaciones), 1 categoría y 5 registros de precio (3 altas y 2 cambios de la carrera de precios). La alternativa mínima, sin carrera de reactivaciones, conserva al menos 1 producto con su historial. Nada se crea en el negocio real.
- **Limpieza:** `registros_precio` es inmutable (triggers) y su clave foránea hacia `productos` no tiene cascada, así que los productos, las categorías y el historial del negocio de prueba no se pueden borrar sin DDL autorizado, y la limpieza nunca deshabilita triggers. Con la estrategia aprobada el negocio de prueba NO se puede eliminar: se conserva sin membresías, con los productos desactivados y su historial inmutable. La Parte 2-bis opcional de `4_5_limpieza.sql` solo eliminaría el negocio si no tuviera productos, categorías ni registros (por ejemplo, si solo se hubieran ejecutado las Partes B y C con `ROLLBACK`); en caso contrario aborta con un mensaje claro. Todas las partes de la limpieza exigen el marcador `<UUID_NEGOCIO_PRUEBA_A>` (formato UUID, existente con el nombre `ZZ Prueba A` y distinto del negocio real), y la Parte 2 comprueba que las 2 cuentas solo tienen membresía en el negocio de prueba y no son autoras de registros de otros negocios. La limpieza desactiva los productos, elimina las 2 membresías y verifica (Parte 3.a); después las 2 cuentas se ELIMINAN en Authentication (no se bloquean; su `cambiado_por` queda como "Usuario no disponible") y se verifica de nuevo (Parte 3.b: 0 cuentas, 10 pedidos con hash intacto, negocio real con 1 membresía administradora). El negocio de prueba sin membresías no cuenta para la condición 18.4, que solo mira negocios con membresías.
- **Concurrencia (tarea 4.6):** reactivar con la RPC `cambiar_estado_producto` dos productos inactivos con el mismo nombre normalizado (`ZZ Carrera` y `  zz   CARRERA `): una responde 200 y la otra CF107, y queda exactamente 1 activo. Cambiar el precio con `cambiar_precio_producto` dos veces a la vez: ambos registros existen y `precio_anterior` de cada uno es el `precio_nuevo` del anterior por `secuencia`.
- **Revisión 4.4:** `supabase/diagnosticos/4_4_revision_funciones.sql` (solo lectura) añade, por cada una de las 13 funciones `SECURITY DEFINER`, el uso de `auth.uid()`, si recibe negocio o rol, si deriva el negocio de la membresía y el `md5` de su definición. El comportamiento real se verifica con la Parte B de esta tarea.

---

## Riesgos

### Heredados de `gestion-de-pedidos` (estado `pendiente`, no resueltos por este módulo salvo lo indicado)

- Ausencia de versionado de pedidos (sin columna de versión en `pedidos`): pendiente.
- Verificación de que el repositorio reproduce exactamente los privilegios reales de la Base_Datos (Requisito 9.7 de `gestion-de-pedidos`): pendiente.
- `search_path` de `negocio_del_empleado`: este módulo lo resuelve con la migración `007`; pasa a `resuelto` solo cuando esa migración se ejecuta con éxito y su verificación pasa.
- Endurecimiento de `crear_pedido` (más allá del `search_path` de `negocio_del_empleado`): pendiente.
- Verificación manual de accesibilidad con NVDA y de compatibilidad con Safari: pendiente, y se extiende también al Catálogo.

### Pendientes futuros (fuera del alcance de esta spec)
- Recuperación de contraseña desde la interfaz: hoy el enlace de recuperación de Supabase redirige a la app, que no tiene formulario de nueva contraseña (detectado en las pruebas REST de `4.5`, 02/12/2026). Pendiente: manejar el evento `PASSWORD_RECOVERY` de `onAuthStateChange` y llamar a `auth.updateUser`.
### Obligatorios antes del despliegue de este módulo

- La verificación real de aislamiento entre Negocios (sección anterior) debe ejecutarse contra Supabase real antes de desplegar.
- Todo Negocio con al menos una Membresía debe tener al menos un Administrador asignado (Requisito 18.4); de lo contrario el despliegue no está permitido.
- La revisión de funciones existentes y nuevas contra la Base_Datos real (diagnósticos D1–D3) debe ejecutarse y registrarse antes de desplegar.

### Nuevos de este módulo

- **Normalización SQL vs JS**: `normalizar_texto_catalogo` (SQL, basada en `translate`) y `normalizarTexto` (JS, basada en `NFD`) son implementaciones distintas; la Propiedad 3 reduce el riesgo de divergencia para los casos del dominio, pero no garantiza equivalencia Unicode universal. Si en el futuro aparecen caracteres fuera de la tabla de `translate`, ambas implementaciones podrían discrepar.
- **`BYPASSRLS` del propietario de las funciones**: la seguridad de `FORCE ROW LEVEL SECURITY` en `productos`/`categorias`/`registros_precio` depende de que el propietario de las funciones `SECURITY DEFINER` conserve `BYPASSRLS`; un cambio futuro de propietario sin ese atributo rompería las escrituras. El bloque `DO` de verificación de `006` lo comprueba en el momento de la migración, pero no protege contra cambios posteriores fuera de una migración.
- **Rol leído en el cliente solo para UI**: si `useRol` devuelve un Rol incorrecto por una caché obsoleta del navegador, el peor caso es mostrar u ocultar un control de forma incorrecta; ninguna escritura depende de ese valor, pero conviene no cachear el Rol entre sesiones distintas (se reinicia en cada cambio de Sesión, igual que los filtros).
- **Privilegios por defecto de `service_role` sobre `empleados_negocios`**: `service_role` conserva `TRUNCATE`, `REFERENCES`, `TRIGGER` y `MAINTAIN` sobre `empleados_negocios` por los privilegios por defecto de Supabase, y omite RLS. `006` no lo modifica (es una credencial de servidor y quitarle privilegios podría romper herramientas de Supabase). Su protección es no exponer la clave: el frontend bloquea `sb_secret_` y `service_role`. Revocarlos queda como posible endurecimiento futuro, solo con autorización de la usuaria. La verificación V3 lo muestra como dato informativo, excluido de `ok`. Estado: pendiente.
- **Recarga sin Realtime (Decisión S10)**: dos Administradores del mismo Negocio pueden ver datos desincronizados hasta la siguiente recarga manual o hasta su propia próxima operación; es una limitación aceptada explícitamente por la usuaria, no un defecto a corregir en este módulo.

## Supuestos de diseño

- Mantener `PedidosPage` y `CatalogoPage` ambas montadas (alternando visibilidad) en vez de desmontar y remontar al navegar, para no alterar el ciclo de vida de `usePedidos` y proteger los 1031 tests existentes.
- La tabla de `translate()` para `normalizar_texto_catalogo` cubre vocales acentuadas, diéresis y cedilla relevantes para nombres de productos en español de México; no se extiende a otros alfabetos.
- `historial_precios_producto` devuelve `NULL` como nombre de usuario cuando el usuario ya no existe, y es el frontend quien muestra el texto "Usuario no disponible", igual que otros campos ausentes se traducen en la capa de servicio.
- Las categorías no llevan columna `actualizado_en`: ningún requisito pide auditar cuándo se renombró una categoría.
- `membresia_actual()` se expone como función de tabla (`RETURNS TABLE`) en vez de dos funciones separadas, para una sola consulta desde `useRol`; no afecta la seguridad porque sigue siendo `SECURITY DEFINER` con `auth.uid()`.
