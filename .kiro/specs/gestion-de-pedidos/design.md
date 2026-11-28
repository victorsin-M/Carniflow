# Design Document

## Overview

CarniFlow es una aplicación web desktop-first para gestionar pedidos y entregas en carnicerías pequeñas y medianas de México. El módulo **Gestión de Pedidos** es el núcleo funcional de la primera versión: permite a los Empleados autenticados registrar pedidos nuevos, consultarlos, buscarlos y filtrarlos, cambiar su estado y editar datos incorrectos. La persistencia se realiza en PostgreSQL a través de Supabase, lo que habilita el acceso compartido entre varios Empleados de la misma Carnicería desde cualquier navegador y garantiza que los datos sobrevivan recargas de página, cambios de dispositivo y cierres de sesión.

La aplicación distingue entre **Negocios** (carnicerías) de forma estricta: cada Empleado solo puede ver y modificar los pedidos de su propio Negocio, aplicado mediante políticas RLS directamente en PostgreSQL. La sincronización entre Empleados del mismo Negocio ocurre en tiempo real mediante Supabase Realtime.

### Paleta de colores

| Rol | Valor |
|---|---|
| Rojo (acción primaria / marca) | `#A82D32` |
| Crema (fondo principal) | `#F7F3ED` |
| Carbón (texto, bordes) | `#242424` |
| Verde (estado preparado / confirmado) | `#39775A` |

---

## Architecture

La arquitectura sigue el patrón de **cuatro capas con flujo de datos unidireccional**. Cada capa tiene una responsabilidad única y una interfaz bien definida, lo que permite reemplazar la implementación de cualquier capa (por ejemplo, cambiar el proveedor de autenticación) sin afectar las demás.

```mermaid
flowchart TD
    subgraph Presentación["Capa de Presentación (src/components/)"]
        LP[LoginPage]
        PP[PedidosPage]
        BP[BusquedaPedidos]
        FE[FiltroEstado]
        FZ[FiltroZona]
        PTB[PedidosTable]
        PR[PedidoRow]
        PF[PedidoFormPanel]
        CF["campos/ (CampoTexto, CampoSelector, CampoTextarea)"]
    end

    subgraph Lógica["Capa de Lógica de Negocio (src/hooks/ + src/contexts/)"]
        UA[useAuth + AuthContext]
        UP[usePedidos]
    end

    subgraph Servicios["Capa de Servicios (src/services/)"]
        SC[supabaseClient.js]
        PS[pedidosService.js]
    end

    subgraph BD["Base de Datos (Supabase / PostgreSQL)"]
        AUTH["Supabase Auth"]
        DB[("PostgreSQL\n(negocios, pedidos)")]
        RT["Supabase Realtime"]
    end

    LP --> UA
    PP --> BP
    PP --> FE
    PP --> FZ
    PP --> PTB
    PP --> PF
    PTB --> PR
    PF --> CF
    PP -- "acciones, estado filtrado" --- UP
    LP -- "login/logout" --- UA
    UA -- "session, empleado" --- SC
    UP -- "CRUD + suscripción" --- PS
    PS -- "supabase.from / supabase.channel" --- SC
    SC --> AUTH
    SC --> DB
    SC --> RT
```

### Principios de diseño

- **Flujo unidireccional**: los componentes solo leen estado y llaman acciones; nunca modifican datos directamente ni llaman a Supabase.
- **Separación estricta**: los componentes no conocen cómo se guardan los datos; el servicio no conoce qué estado de React existe.
- **Interfaz de servicio estable**: `pedidosService.js` expone funciones con la misma forma de resultado `{ data, error }` que maneja el hook; si en el futuro se cambia el proveedor, el hook no necesita cambiar.
- **Seguridad en la base de datos, no en el cliente**: la separación de datos entre Negocios se aplica mediante RLS en PostgreSQL, no mediante filtros en el frontend. El frontend filtra solo por comodidad de UI.
- **Autenticación como prerrequisito**: ningún módulo funcional se renderiza hasta que `AuthContext` confirma una sesión activa.
- **Folio atómico en el servidor**: el número de folio lo genera una función SQL, no el navegador, para evitar colisiones ante concurrencia.
- **Escritura solo mediante funciones SQL**: el navegador no tiene ningún permiso de INSERT, UPDATE ni DELETE sobre `pedidos`. Crear y editar se hacen con `crear_pedido` y `editar_pedido` (SECURITY DEFINER); el cambio de estado necesitará su propia función.
- **Realtime como mejora progresiva**: si la suscripción Realtime falla, la UI lo indica pero el módulo sigue funcionando con la última vista cargada.
- **Nunca la clave secreta en el frontend**: solo se usa `VITE_SUPABASE_ANON_KEY`; las políticas RLS son la barrera de seguridad real.

### Estructura de archivos

```
src/
  components/
    auth/
      LoginPage.jsx           ← Formulario de inicio de sesión
    pedidos/
      PedidosPage.jsx         ← Página principal que compone todo el módulo
      FiltroEstado.jsx        ← Filtro por estado (Todos / Pendientes / Preparados), radiogroup accesible
      FiltroZona.jsx          ← Selector nativo de zona de entrega
      BusquedaPedidos.jsx     ← Campo de búsqueda por nombre o folio (role="search")
      PedidosTable.jsx        ← Tabla/lista de pedidos
      PedidoRow.jsx           ← Fila individual con acciones
      PedidoFormPanel.jsx     ← Panel de formulario (nuevo pedido y edición)
      campos/
        CampoTexto.jsx        ← Input genérico con label + mensaje de error
        CampoSelector.jsx     ← Select genérico con label + mensaje de error
        CampoTextarea.jsx     ← Textarea genérico con label + mensaje de error
        estilos.js            ← Clases/estilos compartidos por los campos
        partes.jsx            ← Auxiliares de los campos (etiqueta, mensaje de error)
  utils/
    validacionPedido.js       ← Reglas del formulario e interpretación del importe
    formatoPedido.js          ← Folio "#0001", hora HH:MM, zona/"Tienda", etiqueta de estado
    filtrosPedido.js          ← Filtro de estado (filtrarPorEstado), búsqueda (normalizarTexto, filtrarPorBusqueda, limitarConsulta), zona (claveDeZona, zonasDisponibles, opcionesDeZona, filtrarPorZona) y filtrarPedidos; funciones puras
  contexts/
    AuthContext.jsx           ← Proveedor de sesión global + useAuth
  hooks/
    useAuth.js                ← Acceso al contexto de autenticación
    usePedidos.js             ← Hook central: estado, filtros, acciones CRUD + Realtime
  services/
    supabaseClient.js         ← Instancia única del cliente Supabase
    mensajesAuth.js           ← Traducción de errores de Supabase Auth a mensajes propios
    pedidosService.js         ← Implementación de acceso a datos vía Supabase
  App.jsx                     ← Renderiza AuthContext; enruta a LoginPage o PedidosPage
supabase/
  migrations/
    001_initial_schema.sql    ← Tablas negocios, empleados_negocios y pedidos, índices, RLS y privilegios SQL
    002_crear_pedido.sql       ← Función SQL crear_pedido(...) (folio + inserción atómicos)
    003_editar_pedido.sql      ← Función SQL editar_pedido(...) y retiro de toda escritura directa sobre pedidos (ejecutada)
    004_realtime.sql           ← Publicación de public.pedidos en supabase_realtime (ejecutada)
    005_marcar_preparado.sql   ← Función SQL marcar_pedido_preparado(p_pedido_id UUID) (ejecutada)
```

---

## Components and Interfaces

### Árbol de componentes

```mermaid
graph TD
    App["App.jsx"]
    App --> AC["AuthContext.jsx (proveedor)"]
    AC --> LP["LoginPage.jsx (si !sesionActiva)"]
    AC --> PP["PedidosPage.jsx (si sesionActiva)"]
    PP --> BP["BusquedaPedidos.jsx"]
    PP --> FE["FiltroEstado.jsx"]
    PP --> FZ["FiltroZona.jsx"]
    PP --> PTB["PedidosTable.jsx"]
    PP --> PF["PedidoFormPanel.jsx"]
    PTB --> PR["PedidoRow.jsx (×N)"]
    PF --> CT["CampoTexto.jsx"]
    PF --> CS["CampoSelector.jsx"]
    PF --> CTA["CampoTextarea.jsx"]
```

---

### LoginPage

Formulario de autenticación. Visible únicamente cuando `AuthContext` no tiene sesión activa. Una vez que `useAuth` confirma la sesión, `App` desmonta `LoginPage` y monta `PedidosPage`.

**Props:** ninguna.

**Estado local:**
- `correo: string` — valor del campo de correo electrónico.
- `contrasena: string` — valor del campo de contraseña (nunca se persiste).
- `cargando: boolean` — `true` mientras se espera la respuesta de Supabase Auth.
- `error: string | null` — mensaje de error mostrado bajo el formulario.

**Comportamiento:**
- Al enviar, llama a `useAuth().login(correo, contrasena)`.
- Si el login falla, muestra el mensaje de error junto al formulario.
- El botón de envío se deshabilita mientras `cargando === true`.
- Campos de correo y contraseña con `type="email"` y `type="password"` respectivamente para semántica y autocompletado.

---

### AuthContext y useAuth

`AuthContext.jsx` actúa como proveedor global de autenticación. Envuelve la raíz de la aplicación en `App.jsx`.

**Valor del contexto:**

| Campo | Tipo | Descripción |
|---|---|---|
| `empleado` | `object \| null` | Objeto de sesión de Supabase Auth (`user`), `null` si no hay sesión |
| `sesionActiva` | `boolean` | `true` cuando `empleado !== null` |
| `cargandoSesion` | `boolean` | `true` mientras se comprueba la sesión al montar (evita parpadeo) |
| `avisoSesion` | `string \| null` | Mensaje "Tu sesión ha expirado..." cuando llega `SIGNED_OUT` sin que el empleado lo pidiera; `null` en cualquier otro caso |
| `login` | `(correo, contrasena) => Promise<{ ok, error }>` | Llama a `supabase.auth.signInWithPassword` |
| `logout` | `() => Promise<{ ok, error }>` | Llama a `supabase.auth.signOut`; devuelve el resultado para poder informar fallos de red |

**Implementación interna:**
- Al montar, llama a `supabase.auth.getSession()` para recuperar la sesión persistida.
- Suscribe a `supabase.auth.onAuthStateChange` para reaccionar a cambios de sesión (login, logout, expiración).
- Cancela la suscripción al desmontar.
- La pantalla de carga la muestra `App.jsx` mientras `cargandoSesion === true`; `AuthProvider` no renderiza nada propio.
- Los errores de Supabase Auth se traducen con `mensajeErrorAuth` (`src/services/mensajesAuth.js`): credenciales inválidas, correo no confirmado, cuenta deshabilitada, demasiados intentos, sin conexión y genérico. El texto del servidor nunca se muestra.

**Hook `useAuth`:** devuelve el valor del contexto y lanza un error claro si se usa fuera de `AuthProvider`.

---

### PedidosPage

Página raíz del módulo. Sólo se monta cuando `sesionActiva === true`. `PedidosPage` monta `ContenidoPedidos` con `key` = id del usuario: si cambia el usuario, el contenido se vuelve a montar y no queda abierto ningún formulario ni confirmación de la cuenta anterior.

`ContenidoPedidos` tiene una sola instancia de `usePedidos` y distribuye el estado y las acciones; el formulario recibe las acciones por props.

**Props:** ninguna.

**Estado local:**
- `panelAbierto: boolean` — controla si el formulario lateral está visible.
- `pedidoEnEdicion: Pedido | null` — `null` para pedido nuevo, objeto completo para edición.
- `confirmacion: string | null` — mensaje de éxito tras crear, editar o marcar.
- `confirmandoId: string | null` — pedido con la confirmación de "Marcar preparado" abierta (solo una a la vez).
- `marcandoIds: Set<string>` — pedidos que se están marcando.
- `errorMarcado: string | null` — error de marcado a nivel de página.

**Flujo de edición:**
- `abrirEdicion(pedido)` solo abre el panel si el pedido sigue en la lista actual y está `pendiente`.
- El panel se monta con `key={pedidoEnEdicion?.id ?? 'nuevo'}`, para que cada edición cargue los datos originales de su pedido.
- Al guardar en edición llama a `editarPedido(pedidoEnEdicion.id, datos)`. Si tiene éxito, cierra el panel y muestra "Pedido #XXXX actualizado."; si falla, el panel sigue abierto con los datos y muestra el error. La creación no cambia ("Pedido #XXXX registrado.").
- **Restauración del foco** al cerrar el panel o tras marcar: si la lista se está recargando, espera a que termine; después enfoca, en este orden:
  1. el mensaje de éxito;
  2. el botón "Editar" o "Marcar preparado" del mismo pedido (`data-editar-id` / `data-marcar-id`);
  3. el botón "Nuevo pedido";
  4. el título "Pedidos" (`tabIndex={-1}`).
- Los destinos de marcar llevan `soloSiPerdido`: no se mueve el foco si el empleado ya está en otro control, por ejemplo otra confirmación o un formulario abierto. En ese caso el mensaje aparece, pero el foco no se mueve.

**Flujo de marcar preparado:**
- "Marcar preparado" solo abre la confirmación en la fila. No llama al servidor.
- "Confirmar" llama a `marcarPreparado(id)`. Un `useRef` (`marcandoRef`) bloquea de inmediato un doble clic.
- "Cancelar" o Escape cierra la confirmación sin cambios.
- Abrir "Nuevo pedido" o "Editar" cierra la confirmación, y no se puede editar un pedido que se está marcando.
- Éxito: muestra "Pedido #XXXX marcado como preparado." (`role="status"`, `tabIndex={-1}`) y mueve el foco al mensaje.
- Error, incierto o desactualizado: alerta a nivel de página (`role="alert"`) sin afirmar éxito y sin reintento automático. En los dos últimos casos recarga el hook.
- Si la sesión cambia, `ContenidoPedidos` se desmonta y una referencia `montado` descarta la respuesta tardía.

**Renderiza (implementado):**
- Aviso de error de carga si `usePedidos` reporta `errorCarga`, con botón "Reintentar".
- Mensaje de cuenta sin carnicería si `sinNegocio`.
- `PedidosTable` con la lista, `onEditar` y `marcado`.
- Alerta `errorMarcado` (`role="alert"`).
- `PedidoFormPanel` (condicionalmente visible como side panel derecho).
- Botón de cerrar sesión que llama a `useAuth().logout()`.

**Filtro por estado:**
- Usa `filtroEstado`, `setFiltroEstado` y `pedidosFiltrados` de `usePedidos`. La tabla recibe `pedidosFiltrados`; abrir edición y pedir confirmación siguen validando contra `pedidos`, la lista completa.
- La búsqueda y `FiltroEstado` se ocultan sin sesión, durante la primera carga, con error de carga y sin carnicería. Durante las recargas posteriores a una carga correcta siguen visibles, con su texto y su opción, para no quitar el foco (decisión I). `listaCargada` se ajusta durante el render, con el patrón de React para recordar datos de renders anteriores.
- Mensaje de lista vacía (prop `mensajeVacio` de `PedidosTable`): "No hay pedidos pendientes." o "No hay pedidos preparados." si hay pedidos pero ninguno de ese estado, con `role="status"` y no como alerta. Sin ningún pedido se mantiene "No hay pedidos registrados.".
- `cambiarFiltro(valor)` ignora valores inválidos y la opción ya elegida. Si el cambio es efectivo:
  - Cierra la confirmación abierta (`confirmandoId`). No toca `marcandoIds` ni los bloqueos, así que un marcado en curso continúa.
  - Si el foco estaba dentro de una confirmación (`data-confirmacion-id`), registra `focoPendiente = { tipo: 'filtro', soloSiPerdido: true }`: si la confirmación desaparece, el foco va a la opción seleccionada; si sigue visible (marcado en curso en una fila visible), no se mueve. Así se cubre a los navegadores que no enfocan el botón de opción al hacer clic (Safari).
  - Retira el aviso de creación con Preparados solo si sigue siendo el mensaje visible (se compara con el texto guardado en la referencia `avisoFiltro`). No borra errores, alertas de resultados inciertos ni otros mensajes.
- Crear con "Preparados" activo: se conserva el filtro y se muestra "Pedido #XXXX registrado. Está en Pendientes, por eso no aparece con el filtro Preparados.".
- Con "Pendientes", marcar quita la fila de la vista y el foco va al mensaje de éxito, como sin filtro.
- Cambio de usuario: el filtro vuelve a "Todos" (remontaje por `key` y, además, el filtro está ligado al usuario dentro del hook).
- La restauración del foco suma el destino 'filtro' (el botón de opción marcado dentro del `radiogroup`).

**Búsqueda:**
- Usa solo `textoBusqueda` y `setTextoBusqueda` de `usePedidos`; la búsqueda real la hace el hook. La tabla recibe `pedidosFiltrados` (estado y búsqueda combinados).
- `cambiarBusqueda(valor)` ignora los cambios que no alteran el texto guardado (compara con `limitarConsulta`). Si cambia:
  - Cierra la confirmación que no se está procesando; un marcado en curso continúa con su bloqueo.
  - Retira el aviso de pedido oculto.
  - No mueve el foco.
- Mensajes de lista vacía con búsqueda activa (según `analizarConsulta`): "Ningún pedido coincide con la búsqueda.", "Ningún pedido pendiente coincide con la búsqueda." o "Ningún pedido preparado coincide con la búsqueda.". Sin búsqueda se usan los del filtro, y sin ningún pedido "No hay pedidos registrados.".
- Avisos de pedido oculto (referencia `avisoFiltro`, retirada con `retirarAvisoDeVista()` al cambiar la búsqueda o el filtro). Se calculan con `filtrarPorEstado` y `filtrarPorBusqueda` sobre el pedido devuelto:
  - "Pedido #XXXX registrado. No coincide con la búsqueda actual, por eso no aparece."
  - "Pedido #XXXX registrado. Está en Pendientes y no coincide con la búsqueda actual, por eso no aparece."
  - El aviso aprobado de Preparados sin búsqueda se conserva igual.
  - Al editar: "Pedido #XXXX actualizado. Ya no coincide con la búsqueda actual, por eso no aparece." En ese caso el foco va a "Nuevo pedido", porque el botón "Editar" del pedido ya no se ve.
- Anuncio de resultados:
  - Región `<p aria-live="polite" aria-atomic="true" data-anuncio-resultados class="sr-only">`, siempre montada y sin `role`, para no sumarse a los mensajes de estado.
  - Se actualiza `PAUSA_ANUNCIO_RESULTADOS_MS` (500 ms) después del último cambio de búsqueda o filtro, con `textoAnuncioResultados(n)`: "1 pedido encontrado." o "N pedidos encontrados.". Con 0 resultados queda vacía, porque lo comunica el mensaje de la lista.
  - Si el texto no cambia, no se repite. No se anuncia al cargar, durante una recarga ni tras crear, editar o marcar.
  - Compara con los valores anteriores en lugar de saltarse el primer efecto, así que funciona con `StrictMode`.

**Filtro por zona:**
- Usa `filtroZona`, `setFiltroZona`, `etiquetaZona` y `zonas` de `usePedidos`. `FiltroZona` va después de `FiltroEstado` y sigue las mismas reglas de visibilidad que la búsqueda y el filtro de estado (decisión I).
- `cambiarZona(clave)` ignora claves inválidas y la zona ya elegida. Si cambia:
  - Cierra la confirmación que no se está procesando; un marcado en curso continúa con su bloqueo.
  - Retira el aviso de pedido oculto.
  - No mueve el foco: el select nativo lo conserva.
- Mensaje de lista vacía: con zona activa y pedidos cargados, el genérico "Ningún pedido coincide con los filtros aplicados." (decisión G). Sin zona se mantienen los mensajes de búsqueda y estado.
- Avisos de pedido oculto con la zona (decisión H):
  - "Pedido #XXXX registrado. No coincide con los filtros actuales, por eso no aparece."
  - "Pedido #XXXX actualizado. Ya no coincide con los filtros actuales, por eso no aparece."
  - Si no interviene la zona, se mantienen los avisos aprobados de estado y búsqueda.
- El anuncio de resultados también se dispara al cambiar la zona.

**Realtime en la página (12.1, implementado; aprobado por la usuaria tras las pruebas manuales):**

- `EstadoConexion` (ver "Indicador visual de desconexión"), anuncio de pedidos remotos, foco, confirmaciones y panel de edición ante cambios remotos, y `crearPedido` con la sesión cambiada. Pruebas: `PedidosPage.realtime.test.jsx` (30).
- **Anuncio de pedidos remotos (decisión E):** región `<p aria-live="polite" aria-atomic="true" data-anuncio-pedidos-remotos class="sr-only">`, siempre montada, sin `role` y distinta de la de resultados de búsqueda (`data-anuncio-resultados`) y de los mensajes `role="status"` de confirmación. Cuando `pedidosRemotosNuevos` no está vacía, una pausa de `PAUSA_ANUNCIO_REMOTOS_MS` (500 ms, reiniciada con cada llegada) agrupa lo que llega casi a la vez; luego la página compone un solo texto con `textoAnuncioPedidosRemotos(pedidos, anunciosOmitidos)` y llama a `descartarAnunciosHasta(secuencia mayor)`. Textos: "Nuevo pedido #0012 de Ana." (uno), "3 pedidos nuevos: #0012, #0013 y #0014." (dos o tres, ordenados por folio) y "N pedidos nuevos." (más de tres, o cuando hubo omitidos). El hook ya excluye pedidos propios, la carga inicial, las resincronizaciones y los repetidos; la página no reintroduce nada porque descarta lo anunciado y no guarda una copia de la cola. La región se vacía sola tras `PAUSA_LIMPIAR_ANUNCIO_MS` (8 s) para que un texto idéntico de una tanda posterior ("4 pedidos nuevos.") se anuncie de nuevo.
- **Aviso visible de pedidos nuevos remotos (Requisito 10.6–10.10):** elemento `data-aviso-pedidos-remotos`, debajo de la búsqueda y los filtros y antes de la tabla, con las clases de los avisos existentes y `break-words`. Reutiliza el texto de la región `sr-only` (`textoAnuncioPedidosRemotos`), la misma agrupación de 500 ms y se retira a los 8 s junto con la región. Lleva `aria-hidden="true"` y no tiene `role`, `aria-live`, `tabindex` ni botón de cerrar: no se anuncia dos veces ni recibe el foco, y no altera los filtros. No aparece para pedidos propios ni durante la carga inicial (lo filtra el hook) y se limpia al cambiar de sesión porque la página se vuelve a montar por empleado. Pruebas: 6 nuevas en `PedidosPage.realtime.test.jsx` (36 en el archivo) y dos ampliadas.
- **Mejora pendiente:** anunciar los pedidos recuperados por resincronización tras una desconexión (no implementado por decisión de la usuaria). Hoy solo se anuncian los INSERT recibidos por el canal después de la primera sincronización.
- **Desbordamiento de la cola (decisión K):** el hook conserva los últimos `MAX_ANUNCIOS_REMOTOS` (20) y cuenta en `anunciosOmitidos` los que salen antes de consumirse; el anuncio suma ambos, así que no hay pérdida silenciosa ("25 pedidos nuevos."). `descartarAnunciosHasta` pone `anunciosOmitidos` en 0 al cubrir el primer anuncio conservado (los omitidos son siempre más antiguos). Se reinicia al cambiar de sesión.
- **Foco ante un cambio remoto (decisión L):** la página recuerda la fila enfocada (listener `focusin` en el documento) y el orden de las filas visibles. Si tras un render el elemento enfocado ya no existe (el pedido salió de la lista filtrada, o pasó a preparado y perdió sus botones), el foco no cae en `body`: va a la fila del mismo pedido si sigue visible (`<tr tabIndex={-1} data-pedido-id>`), si no a la siguiente fila visible, luego a la anterior y, como último recurso, al título. Se anuncia con un aviso discreto (`role="status"`, `data-aviso-remoto`, se retira solo a los 10 s o con la siguiente acción): "Pedido #0003 fue marcado como preparado por otro empleado." (más " Ya no aparece con los filtros actuales." si la fila ya no se ve) o "Pedido #0003 cambió y ya no coincide con los filtros actuales, por eso no aparece.". Si el pedido sigue visible y solo cambian sus datos, el elemento enfocado es el mismo y el foco se conserva sin aviso. No actúa si el empleado quitó el foco a propósito (`focusout` con el elemento aún conectado), con el panel abierto, durante una recarga ni cuando ya hay un destino pendiente de los mecanismos existentes (que actúan primero).
- **Confirmación "Marcar preparado" abierta (decisión L):** si su pedido pasa a preparado, deja de estar pendiente o sale de la lista filtrada y no se está marcando desde esta sesión, se cierra durante el render con el mismo aviso más " Se cerró la confirmación." y, si el foco estaba dentro, se repone con la regla anterior. Si el pedido se está marcando desde aquí, el hook aplaza el evento y no se cierra nada; el marcado termina con su mensaje habitual.
- **Panel de edición abierto (decisión M):** se deriva en cada render de la lista y del pedido que se abrió. Si pasa a preparado: `PedidoFormPanel` recibe `edicionBloqueada`, muestra "Este pedido fue marcado como preparado por otro empleado. Ya no se puede guardar; lo que escribiste se conserva hasta que cierres este panel." (`role="alert"`, salvo que ya haya un error de guardado, para no duplicar alertas) y "Guardar cambios" queda con `aria-disabled` y no hace nada (además de que `editarPedido` ya rechaza pedidos no pendientes). Si solo cambian sus datos: aviso informativo `role="status"` "Otro empleado modificó este pedido mientras lo editabas. Lo que escribiste no se ha cambiado; si guardas, se reemplazarán sus cambios."; no se sobrescribe lo escrito y se puede guardar (coherente con `editar_pedido`, que solo protege el estado con CF002; sin versionado, gana la última escritura).
- **Crear con la sesión cambiada (decisión N):** `guardarPedido` ignora el resultado `sesionCambiada`: sin "Pedido #XXXX registrado.", sin foco y sin aviso de pedido oculto; si la página siguiera montada, solo cierra el panel de la sesión anterior (sin foco) para no invitar a guardar el mismo pedido otra vez. Normalmente el componente ya no existe: `PedidosPage` se vuelve a montar al cambiar de usuario y `App` desmonta la página al cerrar sesión.
- **Tiempos (en `formatoPedido.js`):** `PAUSA_ANUNCIO_REMOTOS_MS` 500, `PAUSA_LIMPIAR_ANUNCIO_MS` 8000, `PAUSA_AVISO_REMOTO_MS` 10000 y `PAUSA_CONEXION_RECUPERADA_MS` 4000.

**Controles de la lista:** la búsqueda, el filtro de estado y el filtro de zona son componentes propios (`BusquedaPedidos`, `FiltroEstado` y `FiltroZona`), aprobados como equivalente funcional de `PedidosToolbar`. "Nuevo pedido" permanece junto al título para proteger la restauración del foco (decisión J).

---

### PedidosToolbar

**Sustituido (decisión aprobada por la usuaria).** No se crea `PedidosToolbar.jsx`. La búsqueda (`BusquedaPedidos`), el filtro de estado (`FiltroEstado`) y el de zona (`FiltroZona`) son componentes propios que cumplen funcionalmente el objetivo de esta barra. "Nuevo pedido" permanece junto al título en `PedidosPage` (decisión J, protege la restauración del foco). La descripción y la tabla de props siguientes quedan solo como referencia del diseño original.

Barra de controles para filtrar la lista.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `textoBusqueda` | `string` | Valor actual del campo de búsqueda |
| `onTextoBusqueda` | `(texto: string) => void` | Callback al escribir |
| `filtroZona` | `string` | Zona seleccionada (`''` = todas) |
| `onFiltroZona` | `(zona: string) => void` | Callback al cambiar zona |
| `filtroEstado` | `string` | Estado seleccionado (`''` = todos) |
| `onFiltroEstado` | `(estado: string) => void` | Callback al cambiar estado |
| `zonas` | `string[]` | Lista dinámica de zonas existentes en los pedidos del Negocio |
| `onNuevoPedido` | `() => void` | Abre el formulario vacío |

---

### FiltroEstado

Filtro por estado de la lista. Tres opciones: Todos, Pendientes y Preparados.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `valor` | `'' \| 'pendiente' \| 'preparado'` | Opción seleccionada (`''` = Todos) |
| `onCambiar` | `(valor) => void` | Callback al elegir una opción |

**Comportamiento:**
- Grupo `role="radiogroup"` con nombre "Filtrar por estado" y tres `<input type="radio">` nativos con el mismo `name` (generado con `useId`): Todos (`''`), Pendientes (`'pendiente'`) y Preparados (`'preparado'`).
- Teclado nativo del navegador: una sola parada de Tab, las flechas cambian y seleccionan la opción y Espacio selecciona. No hay manejo de teclado propio ni `tabindex`.
- Los inputs son `sr-only`. La etiqueta muestra el contorno de foco con `has-[:focus-visible]`. La opción seleccionada cambia de color y además lleva una marca ✓ con `aria-hidden`, así que el nombre accesible sigue siendo "Todos", "Pendientes" o "Preparados".

---

### BusquedaPedidos

Campo de búsqueda por nombre del cliente o folio.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `valor` | `string` | Texto actual de la búsqueda |
| `onCambiar` | `(texto) => void` | Callback al escribir o limpiar |

No contiene lógica de filtrado.

**Comportamiento:**
- `role="search"` con nombre "Buscar pedidos".
- `<label>` visible "Buscar pedido" asociado a un `<input type="search">` con placeholder "Nombre del cliente o folio", `maxLength={LONGITUD_MAXIMA_BUSQUEDA}` (50), `autoComplete="off"` y `spellCheck={false}`.
- Filtra mientras se escribe, sin Enter ni consultas.
- "Limpiar búsqueda" (botón) aparece solo con texto. Al pulsarlo vacía la búsqueda y devuelve el foco al campo, porque el botón desaparece.
- Escape con texto vacía la búsqueda sin mover el foco; sin texto no hace nada.
- El botón nativo de borrar de WebKit se oculta (`[&::-webkit-search-cancel-button]:appearance-none`) para no tener dos.

---

### FiltroZona

Filtro por zona de entrega.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `zonas` | `{ clave, etiqueta }[]` | Zonas disponibles en los pedidos |
| `valor` | `string` | Clave de la zona seleccionada (`''` = Todas) |
| `etiqueta` | `string` | Etiqueta de la zona seleccionada |
| `onCambiar` | `(clave) => void` | Callback al elegir una opción |

No contiene lógica de filtrado; construye las opciones con `opcionesDeZona(zonas, { clave: valor, etiqueta })`.

**Comportamiento:**
- `<select>` nativo con `<label>` visible "Zona de entrega". La primera opción es "Todas las zonas" (valor ''). El teclado, el foco y el anuncio en lectores de pantalla los resuelve el navegador, sin `tabindex` propio.
- La clave interna `ZONA_TIENDA` se muestra como "Recoger en tienda". Una zona escrita "Tienda" se muestra "Tienda", con su propia clave (`zona:tienda`).
- Una zona seleccionada sin pedidos se muestra con " (sin pedidos)".

---

### PedidosTable

Renderiza la lista de pedidos filtrados o un mensaje cuando la lista está vacía.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `pedidos` | `Pedido[]` | Pedidos ya filtrados y ordenados |
| `onEditar` | `(pedido: Pedido) => void` (opcional) | Abre formulario con datos del pedido. Sin esta prop la tabla es de solo lectura; con ella se añade la columna "Acciones" |
| `hayFiltrosActivos` | `boolean` (opcional) | Elige entre los mensajes genéricos de lista vacía |
| `mensajeVacio` | `string` (opcional) | Sustituye el mensaje de lista vacía, por ejemplo "No hay pedidos pendientes." |
| `marcado` | `{ faseDe(id), pedir(pedido), confirmar(id), cancelar(id) }` (opcional) | Controla "Marcar preparado". `faseDe(id)` devuelve la fase del pedido (`null`, `'confirmando'` o `'marcando'`) |

Con `onEditar` o `marcado` se añade la columna "Acciones". La tabla pasa a cada fila `faseMarcado = marcado.faseDe(id)`.

---

### PedidoRow

Fila individual de un pedido dentro de la tabla. Aplica distinción visual según el estado.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `pedido` | `Pedido` | Datos del pedido a mostrar |
| `onEditar` | `(pedido: Pedido) => void` (opcional) | Con ella se muestra la columna de acciones; el botón "Editar" aparece solo si `estado === 'pendiente'` |
| `marcado` | `{ pedir, confirmar, cancelar }` (opcional) | Acciones de "Marcar preparado"; el botón aparece solo si `estado === 'pendiente'` |
| `faseMarcado` | `null \| 'confirmando' \| 'marcando'` | Fase de marcado de esta fila |

**Comportamiento visual:**
- Pedidos `pendiente`: fondo crema (`#F7F3ED`); con `onEditar`, botón "Editar" con nombre accesible "Editar pedido #0001" y atributo `data-editar-id` (la página lo usa para devolver el foco al cerrar el panel). Con `marcado`, botón "Marcar preparado" con nombre accesible "Marcar preparado el pedido #0001" y atributo `data-marcar-id`. El nombre accesible empieza con el texto visible (WCAG 2.5.3).
- Con `faseMarcado` la celda muestra solo la confirmación:
  - Es un `role="group"` etiquetado "¿Marcar #0001 como preparado?".
  - La confirmación lleva `data-confirmacion-id`.
  - El foco va a "Cancelar" solo al abrirse. Si la fila vuelve a montarse ya en la fase 'marcando' (cambio de filtro o recarga), no roba el foco.
  - Escape cancela.
  - En la fase `'marcando'` el texto pasa a "Marcando #0001 como preparado…", el botón muestra "Marcando…", se aplica `aria-busy` y ambos botones quedan con `aria-disabled`, no `disabled`, para no perder el foco. Los clics se ignoran.
- Pedidos `preparado`: acento verde (`#39775A`), sin ninguna acción; solo un texto "Sin acciones disponibles" visible para lectores de pantalla.
- La columna de zona muestra el literal `Tienda` cuando `tipoEntrega === 'tienda'`.

---

### PedidoFormPanel

Panel que actúa como formulario de pedido. Se superpone sobre la tabla sin cambiar de ruta. **Implementados los modos "Nuevo pedido" y edición.**

- Mismo formulario y mismas validaciones para crear y editar. `pedido === null` → título "Nuevo pedido" y botón "Guardar pedido"; con pedido → "Editar pedido #XXXX" y "Guardar cambios".
- En edición precarga los 9 campos editables con `camposDesdePedido(pedido)`; el importe se convierte con `importeATexto` (`null` → vacío). Folio, fecha, estado y carnicería no forman parte del formulario.
- Los datos se cargan solo al montar (no con `useEffect`): la página vuelve a montar el panel con `key`, así nunca se pisa lo que el empleado escribe si la lista se recarga.
- Si el empleado guarda sin cambios reales (`sinCambios` compara los datos preparados con los guardados; por ejemplo, espacios extra, o `1500,50` donde había `1500.5`), el panel se cierra con `onCancelar` sin llamar al servidor.
- Candado de envío inmediato (`useRef` `enviando`) además del botón deshabilitado: dos envíos seguidos llaman solo una vez a `onGuardar`.
- El panel no llama a Supabase ni a `usePedidos`: entrega los datos validados a `onGuardar`.
- Una forma de pago guardada fuera de las 3 opciones (posible en pedidos creados con 002) aparece sin seleccionar, y la validación obliga a elegir una.

**Props:**

| Prop | Tipo | Descripción |
|---|---|---|
| `pedido` | `Pedido \| null` | `null` para nuevo; objeto para edición |
| `onGuardar` | `(datos: object) => Promise<{ ok, error? }>` | Crea o edita el pedido; el panel espera el resultado |
| `onCancelar` | `() => void` | Cierra el panel sin guardar (también cuando se guarda sin cambios) |

**Estado interno:**
- `campos`: objeto que refleja el estado actual de cada campo del formulario.
- `errores`: objeto `{ [campo]: string }` con mensajes de error activos.
- `guardando: boolean` — `true` mientras se espera la respuesta de Supabase.

**Accesibilidad y foco (diálogo modal):**
- `role="dialog"` y `aria-modal="true"`.
- Foco inicial en "Nombre del cliente"; el foco se mantiene dentro del panel.
- `Esc` cancela, excepto mientras se guarda.
- El fondo oscuro NO cierra el panel (evita perder datos por un clic accidental).
- Al cerrar, el foco vuelve al botón "Nuevo pedido".

**Ciclo de validación (on-submit + on-change):**

1. Mientras el usuario completa el formulario, no se muestran errores proactivos.
2. Cuando el usuario pulsa "Guardar", se ejecuta la validación completa sobre todos los campos. Si hay errores, se muestran junto a cada campo, el foco va al primer campo inválido y el guardado es bloqueado. Los datos inválidos nunca se pasan a `onGuardar`.
3. Después del primer intento de guardar fallido, cada vez que el usuario modifica un campo, ese campo se revalida de forma inmediata. Cambiar el tipo de entrega revalida también dirección y zona. Los demás campos mantienen su estado de error actual.
4. El botón "Guardar" queda deshabilitado mientras `guardando === true` o mientras haya errores activos tras el primer intento fallido.

**Forma de pago:** selector con Efectivo, Tarjeta y Transferencia, sin valor inicial.

**Resultado del guardado:** si tiene éxito, `PedidosPage` cierra el panel y muestra "Pedido #XXXX registrado."; si falla, el panel sigue abierto con los datos capturados y muestra el error.

**Título dinámico:**
- `"Nuevo pedido"` cuando `pedido === null`.
- `"Editar pedido #XXXX"` cuando se edita un pedido existente (pendiente).
- En edición, tras guardar con éxito, la página cierra el panel y muestra "Pedido #XXXX actualizado."

#### Reglas del importe

La interpretación vive en `interpretarImporte` (`src/utils/validacionPedido.js`):

- Vacío → `null` (Importe_Pendiente).
- Un solo separador decimal, punto o coma, con 1 o 2 decimales: `150`, `150.5`, `150,50`, `1500,50`.
- Se rechazan separadores de miles (`1,500`, `1.500,00`), 3 o más decimales, `0`, negativos, texto y notación científica.
- Máximo 7 dígitos enteros (9 999 999,99).
- Mensaje de formato: "Escribe el importe sin separador de miles, con punto o coma solo para los decimales (máximo 2). Ejemplo: 1500,50."

---
### Campos genéricos (CampoTexto, CampoSelector, CampoTextarea)

Componentes atómicos reutilizables con estructura uniforme: etiqueta + control + mensaje de error.

**Props comunes:**

| Prop | Tipo | Descripción |
|---|---|---|
| `label` | `string` | Texto de la etiqueta |
| `valor` | `string` | Valor actual |
| `onChange` | `(valor: string) => void` | Callback al cambiar |
| `error` | `string` | Mensaje de error (cadena vacía = sin error) |
| `obligatorio` | `boolean` | Muestra indicador visual de campo requerido |
| `deshabilitado` | `boolean` (opcional) | Deshabilita el control |

`CampoSelector` recibe adicionalmente:
- `opciones: { valor: string, etiqueta: string }[]`

---

### usePedidos (hook central)

```js
const {
  // Implementado
  pedidos,        // Pedido[] — más reciente primero; vacío sin sesión o con error de carga
  cargando,       // boolean — true mientras se carga la lista del usuario actual
  errorCarga,     // string | null — mensaje si la carga falló (red, RLS, sesión)
  sinNegocio,     // boolean — la cuenta no tiene carnicería asociada
  recargar,       // () => void — repite la carga completa
  crearPedido,    // (datos) => Promise<{ ok: true, pedido } | { ok: false, error }>
  editarPedido,   // (id, datos) => Promise<{ ok: true, pedido }
                  //                      | { ok: false, error, incierto?, desactualizado? }>
  marcarPreparado, // (id) => Promise<{ ok: true, pedido }
                  //                | { ok: false, error, incierto?, desactualizado? }>

  pedidosFiltrados, // Pedido[] — vista que combina zona, estado y búsqueda (misma lista que `pedidos` con Todos, Todas y sin búsqueda)
  filtroEstado,   // '' | 'pendiente' | 'preparado'
  setFiltroEstado, // (valor) => void — función estable; ignora valores inválidos
  textoBusqueda,  // string — texto de búsqueda actual ('' sin búsqueda)
  setTextoBusqueda, // (valor) => void — función estable; aplica limitarConsulta
  filtroZona,     // string — clave de la zona vigente ('' = Todas)
  setFiltroZona,  // (clave) => void — función estable; ignora claves inválidas
  etiquetaZona,   // string — etiqueta de la zona vigente ('' con Todas)
  zonas,          // { clave, etiqueta }[] — zonas disponibles, calculadas sobre la lista completa

  // Realtime (ver "Sincronización Realtime")
  desconectado,   // boolean
  vistaActualizada, // boolean
  errorResincronizacion, // string | null
  pedidosRemotosNuevos, // Array<{ secuencia, pedido }> — máximo 20
  anunciosOmitidos, // number — anuncios que salieron de la cola por el límite sin consumirse
  descartarAnunciosHasta, // (secuencia) => void — función estable
  reintentarResincronizacion, // () => void — función estable; nueva resincronización sin `cargando`
} = usePedidos()
```

Garantías del hook implementado:

- **Sin sesión no se consulta nada** y no se devuelven datos.
- **`negocioId` es interno**: se obtiene con `obtenerNegocioDelEmpleado()` y no se expone a los componentes.
- **Resultados ligados al usuario**: cada resultado guarda el id del usuario que lo pidió. Si la sesión se cierra o cambia de usuario, las respuestas tardías se descartan.
- **`crearPedido` solo actúa si hay carnicería y la lista cargó sin error**; en caso contrario devuelve un mensaje de creación no disponible.
- Al crear con éxito, antepone el pedido devuelto por el servidor sin recargar y sin duplicar por `id`.
- Si el resultado es **incierto** (se perdió la respuesta; el pedido pudo guardarse), llama a `recargar()` para que el empleado compruebe la lista antes de reintentar. No hay reintento automático.

`errorCarga` es `null` si la carga fue exitosa. Si falla, contiene un mensaje descriptivo y la lista queda vacía.

Protecciones de `editarPedido(id, datos)`:

- **Validaciones locales** antes de llamar al servidor: lista disponible, pedido presente en la lista y `estado === 'pendiente'`. Los mensajes locales están en `MENSAJES_EDICION_HOOK`.
- **Operaciones duplicadas**: el `Set` `edicionesEnCurso` se sustituyó por un candado compartido por pedido, `operacionesEnCurso` (`useRef(new Map())`, id → `'editar'` | `'marcar'`). Rechaza una segunda edición del mismo pedido mientras la primera está en curso. Una edición sobre un pedido que se está marcando responde `MENSAJES_EDICION_HOOK.operacionEnCurso`. Pedidos distintos sí pueden editarse a la vez. El pedido se libera al terminar, también si falla.
- **Cambio de sesión**: `usuarioVigente` (`useRef`) detecta si la sesión se cerró o cambió durante la operación. En ese caso no toca la lista, no recarga y responde "La sesión cambió mientras se guardaban los cambios. Revisa la lista de pedidos."
- **`desactualizado` o `incierto`**: llama a `recargar()`. Un error simple no recarga.
- **Defensa adicional**: si el servidor devolviera un pedido con otro `id` u otro negocio, no se aplica y se recarga.
- **Éxito**: reemplaza el pedido en su misma posición, sin recargar y conservando el orden.

Protecciones de `marcarPreparado(id)`:

- **Validaciones locales** antes de llamar al servidor: lista disponible, pedido presente en la lista y `estado === 'pendiente'`. Los mensajes están en `MENSAJES_PREPARADO_HOOK`.
- **Mismo candado** (`operacionesEnCurso`): si el pedido ya se está marcando responde `enCurso`; si se está editando, `operacionEnCurso`. El candado se libera en `finally`.
- **Cambio de sesión**: responde `sesionCambiada`, sin tocar la lista ni recargar.
- **`incierto` o `desactualizado`**: llama a `recargar()`.
- **Defensa adicional**: el id, el negocio y `estado === 'preparado'` del pedido devuelto deben coincidir; si no, recarga y devuelve un resultado incierto.
- **Éxito**: reemplaza el pedido en su posición, sin recargar y sin actualización optimista.

Filtro por estado:

- `pedidosFiltrados = useMemo(() => filtrarPorEstado(pedidos, filtroEstado), [pedidos, filtroEstado])`. Es una subsecuencia de `pedidos` en el mismo orden, sin consultas nuevas. Se actualiza sola al crear, editar, marcar y recargar.
- `pedidos` sigue siendo la lista completa. Crear, editar y marcar buscan siempre en ella, y el candado compartido no cambia.
- Sin lista se usa una lista vacía constante y congelada (`SIN_PEDIDOS`), para no recalcular la vista en cada render.
- Ligado al usuario: el estado guarda `{ usuario, valor }` y `filtroEstado` vale Todos en el mismo render si el usuario guardado no es el actual, sin actualizar estado durante el render. Un efecto sobre `idUsuario` limpia el valor guardado para que cerrar sesión y volver a entrar (o A → B → A) no recupere el filtro. Ese efecto lleva una excepción documentada de ESLint (`react-hooks/set-state-in-effect`), aprobada: solo cuesta un render extra al cambiar de identidad y la corrección no depende de él. `setFiltroEstado` toma el usuario de `usuarioVigente`.
- Las recargas del mismo usuario y un objeto `empleado` nuevo con el mismo id (renovación del token) conservan el filtro.

Búsqueda:

- `textoBusqueda` se guarda como `{ usuario, valor }` y vale '' en el mismo render si el usuario guardado no es el actual. El mismo efecto que limpia el filtro limpia la búsqueda al cambiar de identidad, con la misma excepción de ESLint aprobada (`react-hooks/set-state-in-effect`). La regla solo marca el primer `setState` del efecto, así que una sola línea de excepción cubre filtro, búsqueda y zona. Hubo una segunda línea, innecesaria, que se eliminó.
- `setTextoBusqueda` es estable y aplica `limitarConsulta`: máximo 50 unidades UTF-16 sin partir un emoji, y cualquier valor no textual queda en ''. Conserva el texto sin normalizar; si no cambia, conserva el mismo estado.
- `pedidosFiltrados` ahora se calcula con `filtrarPedidos(pedidos, { zona: filtroZona, estado: filtroEstado, busqueda: textoBusqueda })`. Sin filtros activos es la misma lista que `pedidos`. No hay consultas nuevas.
- Se conserva durante las recargas y al renovar el token; se vacía al cambiar de usuario o cerrar sesión, aunque el hook siga montado. Las operaciones siguen usando la lista completa.

Filtro por zona:

- La zona se guarda como `{ usuario, clave, etiqueta }`. `filtroZona` vale '' (Todas) en el mismo render si el usuario guardado no es el actual, y el mismo efecto limpia el valor guardado.
- `setFiltroZona(clave)` es estable, ignora las claves que no pasan `esClaveZonaValida` y toma la etiqueta de las zonas actuales mediante una referencia leída solo en el manejador.
- `zonas = useMemo(() => zonasDisponibles(pedidos), [pedidos])`, calculadas sobre la lista completa.
- `etiquetaZona` es la etiqueta actual de la zona si sigue disponible, o la guardada al elegirla si ya no tiene pedidos; '' con Todas.
- Se conserva durante las recargas y al renovar el token, y se reinicia al cambiar de usuario o cerrar sesión, aunque el hook siga montado. Las operaciones siguen usando la lista completa.

`desconectado` (cambia a `true` con `CHANNEL_ERROR` o `TIMED_OUT` y vuelve a `false` con `SUBSCRIBED`) está implementado; ver la sección de Sincronización Realtime.

`crearPedido` y la sesión cambiada: si la sesión cambia mientras se guarda, no toca la lista y devuelve `{ ok: true, sesionCambiada: true }` (sin `pedido`) si el servidor lo confirmó, o `{ ok: false, error }` si falló. El pedido pudo guardarse en el servidor, por eso no se presenta como fallido; tampoco como creación propia de la sesión nueva. `PedidosPage` lo ignora en silencio (decisión N). `editarPedido` y `marcarPreparado` devuelven un error de sesión cambiada.

---

### pedidosService (servicio de acceso a datos)

Ninguna función lanza excepciones: todas devuelven `{ data, error }` con mensajes definidos por la aplicación, nunca el texto técnico del servidor.

```js
export async function obtenerNegocioDelEmpleado()
// → { data: negocioId | null, error: string | null }
// supabase.from('empleados_negocios').select('negocio_id').maybeSingle()
// NO filtra por user_id: la política RLS empleado_lee_su_membresia limita a auth.uid()
// y UNIQUE (user_id) garantiza como máximo una fila. PGRST116 (más de una fila)
// se trata como error; nunca se elige una.

export async function getPedidos(negocioId)
// → { data: Pedido[], error: string | null }
// Columnas explícitas (no '*'); .eq('negocio_id', negocioId).order('fecha_hora', { ascending: false })
// Descarta filas de otro negocio como defensa adicional a RLS.

export async function createPedido(negocioId, datos)
// → { data: Pedido | null, error: string | null, incierto: boolean }
// ÚNICAMENTE supabase.rpc('crear_pedido', { p_negocio_id, p_cliente_nombre, p_cliente_telefono,
//   p_tipo_entrega, p_entrega_dir, p_entrega_zona, p_productos, p_importe, p_forma_pago, p_observaciones })
// Nunca .insert(). Acepta la fila directa o dentro de un arreglo; rechaza una respuesta
// vacía o una fila de otro negocio (incierto: true).

export async function updatePedido(id, datos)
// → { data: Pedido | null, error: string | null, incierto: boolean, desactualizado: boolean }
// ÚNICAMENTE supabase.rpc('editar_pedido', { p_pedido_id, p_cliente_nombre, p_cliente_telefono,
//   p_tipo_entrega, p_entrega_dir, p_entrega_zona, p_productos, p_importe, p_forma_pago, p_observaciones })
// No envía negocio_id, folio, fecha ni estado (la función toma el negocio de la membresía).
// Nunca usa .update(). Acepta la fila directa o dentro de un arreglo; solo acepta una fila con
// el mismo id (si no, incierto: true). Sin id no llama a la RPC.

export function clasificarErrorEdicion(error)  // → { mensaje, incierto, desactualizado }
export const MENSAJES_EDICION                  // mensajes propios de la edición

export async function marcarPedidoPreparado(id)
// → { data: Pedido | null, error: string | null, incierto: boolean, desactualizado: boolean }
// ÚNICAMENTE supabase.rpc('marcar_pedido_preparado', { p_pedido_id: id })
// No envía negocio_id ni estado. Nunca usa .update(). Acepta la fila directa o dentro de un
// arreglo; solo la acepta si fila.id === id && fila.estado === 'preparado' (si no,
// incierto: true). Sin id no llama a la RPC.

export function clasificarErrorPreparado(error) // → { mensaje, incierto, desactualizado }
export const MENSAJES_PREPARADO                 // mensajes propios del marcado
// parametrosDeDatos y clasificarErrorComun se comparten con createPedido (su comportamiento no cambió).

export function mapearDesdeSQL(row)            // snake_case → Pedido camelCase
export function mensajeErrorConsulta(error)    // errores de lectura → mensaje propio
export function clasificarErrorGuardado(error) // → { mensaje, incierto }
```

Clasificación de errores de marcado (`clasificarErrorPreparado`):

| Error | Resultado |
|---|---|
| `CF001` o `22P02` | "Este pedido ya no está disponible…"; `desactualizado` |
| `CF002` | "Este pedido ya está preparado."; `desactualizado` |
| `40001` / `40P01` | Concurrencia; `desactualizado` |
| `ACCESO_DENEGADO` | Permiso de la carnicería |
| `NO_AUTENTICADO`, `PGRST301` / `PGRST303` o 401 | Sesión |
| 403 u otro `42501` | Permiso |
| `PGRST202` | Configuración |
| Fallo de red o 5xx sin código | `incierto` |

#### suscribirPedidos (tarea 4.1, hecha)

`suscribirPedidos(negocioId, { onInsert, onUpdate, onEstado })` devuelve `cancelar(): Promise<void>`. El servicio no toca estado de React.

- **Constantes exportadas:** `ESTADO_REALTIME` (`conectado`, `desconectado`) y `MOTIVO_DESCONEXION` (`error`, `tiempo_agotado`, `cerrado`).
- **`onEstado`:** recibe `{ estado: 'conectado', reconexion }` (`reconexion` es `true` si ya hubo un `SUBSCRIBED` antes en esta suscripción) o `{ estado: 'desconectado', motivo }` para `CHANNEL_ERROR`, `TIMED_OUT` o un `CLOSED` no provocado por `cancelar()`. Nunca expone el error técnico.
- **Eventos:** escucha INSERT y UPDATE de `public.pedidos` con filtro `negocio_id=eq.<negocioId>`. El filtro es una optimización; RLS es la barrera real.
- **Validación:** antes de convertir con `mapearDesdeSQL`, cada fila debe cumplir: `id` UUID, `negocio_id === negocioId`, `folio` entero seguro ≥ 1, `fecha_hora` interpretable, `estado` pendiente o preparado, `tipo_entrega` domicilio o tienda, e `importe` null o número finito. Se descartan las filas inválidas, las de otro negocio y los eventos con `eventType` distinto del esperado.
- **Nombre de canal:** único por suscripción (`pedidos-<contador>-<uuid aleatorio>`) y sin `negocioId`. En realtime-js 2.119, `RealtimeClient.channel(topic)` devuelve el canal existente si el topic se repite.
- **`negocioId` no UUID:** no crea canal y devuelve un `cancelar` vacío.
- **Fallos al crear el canal:** si `channel()` o `subscribe()` lanzan, se notifica una sola desconexión (motivo `error`) y se libera lo creado.
- **`cancelar()`:** es idempotente (devuelve la misma promesa) y nunca rechaza: captura el error síncrono y el rechazo de `removeChannel`, y las respuestas `'timed out'` o `'error'`. Tras llamarlo no se entrega ningún callback. Los errores que lancen los callbacks del consumidor se capturan.

---
## Data Models

### Pedido (objeto JavaScript)

```js
{
  id: string,            // UUID — identificador interno único, generado por PostgreSQL
  negocioId: string,     // UUID — referencia al Negocio propietario del pedido
  folio: number,         // entero incremental por Negocio (se muestra como "#0001", "#0002"...)
  fechaHora: string,     // ISO 8601, generado automáticamente por PostgreSQL (DEFAULT now())
  cliente: {
    nombre: string,      // obligatorio, no vacío
    telefono: string     // opcional; '' si no se proporcionó
  },
  tipoEntrega: 'domicilio' | 'tienda',
  entrega: {
    direccion: string,   // obligatorio si tipoEntrega === 'domicilio'; '' si tienda
    zona: string         // obligatorio si tipoEntrega === 'domicilio'; '' si tienda
  },
  productos: string,     // texto libre, obligatorio, no vacío
  importe: number | null, // null = Importe_Pendiente; número > 0 = importe confirmado
  formaPago: string,     // obligatorio, no vacío
  observaciones: string, // opcional; '' si no se proporcionó
  estado: 'pendiente' | 'preparado'
}
```

El servicio `pedidosService` se encarga de mapear entre el formato de columnas SQL (snake_case) y el objeto JavaScript (camelCase) al leer y escribir.

---

### Esquema SQL

```sql
-- Tabla de negocios (carnicerías)
CREATE TABLE negocios (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre          TEXT NOT NULL,
  ultimo_folio    INTEGER NOT NULL DEFAULT 0,
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tabla de membresías: relaciona empleados con negocios
-- Solo puede ser modificada por administradores (sin políticas de escritura para el rol anon/authenticated)
CREATE TABLE empleados_negocios (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  negocio_id  UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id)  -- MVP: cada empleado pertenece a una sola carnicería
);

-- Tabla de pedidos
CREATE TABLE pedidos (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id        UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  folio             INTEGER NOT NULL,
  fecha_hora        TIMESTAMPTZ NOT NULL DEFAULT now(),
  cliente_nombre    TEXT NOT NULL,
  cliente_telefono  TEXT NOT NULL DEFAULT '',
  tipo_entrega      TEXT NOT NULL CHECK (tipo_entrega IN ('domicilio', 'tienda')),
  entrega_direccion TEXT NOT NULL DEFAULT '',
  entrega_zona      TEXT NOT NULL DEFAULT '',
  productos         TEXT NOT NULL,
  importe           NUMERIC CHECK (importe > 0),   -- NULL = Importe_Pendiente
  forma_pago        TEXT NOT NULL,
  observaciones     TEXT NOT NULL DEFAULT '',
  estado            TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'preparado')),
  UNIQUE (negocio_id, folio)
);

-- Índices de consulta frecuente
CREATE INDEX idx_pedidos_negocio_fecha ON pedidos (negocio_id, fecha_hora DESC);
CREATE INDEX idx_pedidos_negocio_estado ON pedidos (negocio_id, estado);
CREATE INDEX idx_pedidos_negocio_zona ON pedidos (negocio_id, entrega_zona);
```

---

### Políticas RLS

```sql
-- Habilitar RLS en todas las tablas relevantes
ALTER TABLE negocios          ENABLE ROW LEVEL SECURITY;
ALTER TABLE empleados_negocios ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos            ENABLE ROW LEVEL SECURITY;

-- Función auxiliar: devuelve el negocio_id del empleado autenticado leyendo empleados_negocios
-- SET search_path impide ataques de sustitución de esquema
CREATE OR REPLACE FUNCTION negocio_del_empleado()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT negocio_id
    FROM empleados_negocios
   WHERE user_id = auth.uid();
   -- UNIQUE (user_id) garantiza como máximo una fila; no hay selección ambigua
$$;

-- negocios: un empleado solo puede leer su propio negocio
CREATE POLICY "empleado_lee_su_negocio" ON negocios
  FOR SELECT USING (id = negocio_del_empleado());

-- empleados_negocios: un empleado solo puede ver su propia membresía; nunca puede escribirla
CREATE POLICY "empleado_lee_su_membresia" ON empleados_negocios
  FOR SELECT USING (user_id = auth.uid());
-- No se definen políticas INSERT/UPDATE/DELETE: ningún rol anon/authenticated puede modificar membresías

-- pedidos SELECT: solo pedidos del propio negocio
CREATE POLICY "empleado_lee_sus_pedidos" ON pedidos
  FOR SELECT USING (negocio_id = negocio_del_empleado());

-- pedidos UPDATE: solo pedidos pendientes del propio negocio.
-- NOTA: tras la migración 003 los roles de cliente no tienen privilegio UPDATE, así que esta
-- política no se usa; la edición pasa por editar_pedido (SECURITY DEFINER). La política se
-- conserva sin uso: marcar preparado se hace con marcar_pedido_preparado (SECURITY DEFINER).
-- USING: la fila existente debe ser del negocio del empleado y estar 'pendiente' (un pedido 'preparado' no se puede volver a modificar).
-- WITH CHECK: el valor nuevo no puede cambiar de negocio; el estado resultante es 'pendiente' o 'preparado'.
CREATE POLICY "empleado_actualiza_sus_pedidos" ON pedidos
  FOR UPDATE
  TO authenticated
  USING      (negocio_id = negocio_del_empleado() AND estado = 'pendiente')
  WITH CHECK (negocio_id = negocio_del_empleado() AND estado IN ('pendiente', 'preparado'));

-- pedidos INSERT: protegida por crear_pedido (SECURITY DEFINER);
-- la política adicional es defensa en profundidad
CREATE POLICY "empleado_inserta_sus_pedidos" ON pedidos
  FOR INSERT WITH CHECK (negocio_id = negocio_del_empleado());
```

### Privilegios SQL

- Las políticas RLS se complementan con privilegios SQL (defensa en profundidad).
- `INSERT` sobre `pedidos` está revocado a `PUBLIC`, `anon` y `authenticated`: los pedidos solo se crean mediante la función `crear_pedido` (SECURITY DEFINER, se ejecuta con los privilegios del propietario, por lo que no necesita que `authenticated` tenga INSERT). La política RLS de INSERT se conserva como defensa adicional.
- `authenticated` tiene `SELECT` sobre `negocios`, `empleados_negocios` y `pedidos` (RLS decide qué filas).
- Tras la migración 003, `PUBLIC`, `anon` y `authenticated` no tienen ninguna escritura sobre `pedidos`: ni INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES ni TRIGGER, ni INSERT/UPDATE/REFERENCES por columna (incluido `estado`). `authenticated` conserva SELECT.
- Las políticas RLS no cambiaron; la de UPDATE (`empleado_actualiza_sus_pedidos`) sigue sin uso: "Marcar preparado" usa `marcar_pedido_preparado`, que es SECURITY DEFINER y cuyo propietario (`postgres`) está exento de RLS. Se conservó sin cambios por decisión del proyecto.
- `EXECUTE` de `editar_pedido`: solo `authenticated` (revocado a `PUBLIC`, `anon` y `service_role`).
- `EXECUTE` de `marcar_pedido_preparado`: solo `authenticated` (revocado a `PUBLIC`, `anon` y `service_role`).
- No se concede INSERT/UPDATE/DELETE a ningún rol de cliente sobre `negocios` ni `empleados_negocios`.
- En `crear_pedido` y `negocio_del_empleado` el privilegio EXECUTE se revoca de `PUBLIC` y de `anon` y se concede solo a `authenticated`.
- Nota: la migración 001 ya fue aplicada en Supabase; los cambios posteriores de esquema o privilegios se harán en migraciones nuevas, nunca editando 001.
- Estado real verificado en Supabase (diagnósticos de la tarea 2.3):
  - `anon` no tiene ningún privilegio de tabla sobre `pedidos` (SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES ni TRIGGER) ni SELECT por columna.
  - `authenticated` solo tiene SELECT.
  - `negocio_del_empleado()` tiene la ACL `{postgres=X/postgres, authenticated=X/postgres}`: ni `anon` ni PUBLIC pueden ejecutarla.
  - `anon`, `authenticated` y PUBLIC no tienen CREATE en el esquema `public`.
  - El repositorio todavía no reproduce estos privilegios (ver Limitaciones y el requisito 9.7).

---

### Diagrama entidad-relación

```mermaid
erDiagram
    NEGOCIO {
        uuid id PK
        text nombre
        int ultimo_folio
        timestamptz creado_en
    }
    EMPLEADO_NEGOCIO {
        uuid id PK
        uuid user_id FK
        uuid negocio_id FK
        timestamptz creado_en
    }
    PEDIDO {
        uuid id PK
        uuid negocio_id FK
        int folio
        timestamptz fecha_hora
        text cliente_nombre
        text cliente_telefono
        text tipo_entrega
        text entrega_direccion
        text entrega_zona
        text productos
        numeric importe
        text forma_pago
        text observaciones
        text estado
    }
    NEGOCIO ||--o{ EMPLEADO_NEGOCIO : "tiene"
    NEGOCIO ||--o{ PEDIDO : "tiene"
```

### Invariantes del modelo

- `folio` es único dentro de un mismo Negocio y nunca se reutiliza, incluso si se eliminan pedidos.
- `estado` solo puede ser `'pendiente'` o `'preparado'`, aplicado con `CHECK` en PostgreSQL.
- `importe` es `NULL` (Importe_Pendiente) o un número estrictamente mayor que cero. El valor `0` o negativo no es válido.
- `entrega_direccion` y `entrega_zona` son cadenas vacías cuando `tipo_entrega = 'tienda'`.
- `fecha_hora` siempre es un valor `TIMESTAMPTZ` generado por PostgreSQL; el frontend nunca lo envía.
- `negocio_id` siempre coincide con el negocio del Empleado autenticado, garantizado por RLS.

---

### Lógica de filtrado combinado

```js
pedidosFiltrados = pedidos
  .filter(p =>
    textoBusqueda === '' ||
    p.cliente.nombre.toLowerCase().includes(textoBusqueda.toLowerCase()) ||
    String(p.folio).padStart(4, '0').includes(textoBusqueda.replace('#', ''))
  )
  .filter(p =>
    filtroZona === '' ||
    p.entrega.zona === filtroZona ||
    (filtroZona === 'Tienda' && p.tipoEntrega === 'tienda')
  )
  .filter(p => filtroEstado === '' || p.estado === filtroEstado)
  .sort((a, b) => new Date(b.fechaHora) - new Date(a.fechaHora))
```

**Implementado hasta ahora:** los filtros de estado y zona y la búsqueda. El filtro de estado usa `filtrarPorEstado(pedidos, filtro)` (`src/utils/filtrosPedido.js`). No vuelve a ordenar: conserva el orden recibido, que ya llega ordenado por el servicio, para no reordenar pedidos con la misma hora. Con '' (Todos) o un valor inválido devuelve la misma lista sin copiarla; no muta nada. El `.sort()` del fragmento no se aplica: no se vuelve a ordenar en ningún filtro y se conserva el orden recibido del servicio.

La búsqueda (`src/utils/filtrosPedido.js`):

- `normalizarTexto`: minúsculas; quita tildes, diéresis y otras marcas; conserva la ñ compuesta o descompuesta (n + U+0303 → U+00F1); reduce los espacios.
- `analizarConsulta`: devuelve 'vacia' (texto vacío, solo espacios, solo '#' o un valor no textual), 'folio' (`#` opcional y dígitos ASCII) o 'nombre' (palabras).
- Folio: comparación exacta como texto con `String(folio)`, solo si el folio es un entero positivo seguro y sin convertir la consulta en número. "0" no coincide; una consulta numérica no busca en el nombre.
- Nombre: todas las palabras dentro del nombre normalizado, en cualquier orden.
- `filtrarPorBusqueda` devuelve la misma lista con una consulta vacía; si no, un arreglo nuevo en el mismo orden.
- Búsqueda y estado dan lo mismo en cualquier orden.
- `limitarConsulta`: 50 unidades UTF-16.

La búsqueda por folio del fragmento (`padStart(4,'0').includes`) se sustituyó por la coincidencia numérica exacta aprobada.

La zona (`src/utils/filtrosPedido.js`):

- `claveDeZona`: 'tienda' (`ZONA_TIENDA`) si el pedido es para recoger en tienda; 'zona:' + `normalizarTexto(zona)` si es a domicilio con zona (Centro, centro y Céntro comparten clave; Peña y Pena no); `null` si no tiene zona, que solo aparece con Todas. El prefijo evita colisiones con una zona escrita "Tienda".
- `zonasDisponibles`: una opción `{ clave, etiqueta }` por clave. La etiqueta es la grafía del pedido más reciente por `fechaHora`; si hay empate o la fecha no es válida, la del primero de la lista. Orden alfabético español (`Intl.Collator('es', { sensitivity: 'base', numeric: true })`: ñ tras n, "Zona 2" antes que "Zona 10") y "Tienda" al final.
- `opcionesDeZona`: añade la zona seleccionada si ya no tiene pedidos, con `sinPedidos: true` y en su posición.
- `filtrarPorZona`: con '' o una clave inválida devuelve la misma lista; si no, un arreglo nuevo en el mismo orden.
- `filtrarPedidos`: combina zona, estado y búsqueda; sin filtros activos devuelve la misma lista. Los tres son conmutativos.

El fragmento de zona (comparación exacta y el literal 'Tienda') se sustituyó por las claves normalizadas; el fragmento queda solo como referencia histórica.

---

## Lógica de generación de folios (atómica)

### Función SQL unificada `crear_pedido`

El folio y la inserción del pedido ocurren en una **única transacción** dentro de la función `crear_pedido` (migración 002, ya ejecutada en Supabase). La función:

1. Verifica la sesión (`auth.uid()`) y que el usuario tiene Membresía en el negocio indicado; si no, lanza una excepción y aborta.
2. Valida los datos en el servidor (el formulario no es de fiar).
3. Bloquea la fila del negocio con `SELECT ... FOR UPDATE` para evitar folios duplicados ante concurrencia.
4. Incrementa el contador `ultimo_folio` en `negocios`.
5. Inserta el pedido con el folio calculado (`fecha_hora` y `estado` usan los DEFAULT de la tabla) y devuelve la fila completa.

Si cualquier paso falla, la transacción hace rollback y el contador no avanza.

**Validación en servidor** (con `btrim` y `coalesce`):
- Nombre del cliente no vacío.
- Tipo de entrega `domicilio` o `tienda`.
- Si es domicilio: dirección y zona no vacías. Si es tienda: se fuerzan a cadena vacía.
- Productos y forma de pago no vacíos.
- Importe `NULL` o mayor que 0, con rechazo explícito de `NaN` (PostgreSQL lo considera mayor que cualquier número y pasaría `CHECK (importe > 0)`).

**Códigos de error:**

| Excepción | ERRCODE |
|---|---|
| `NO_AUTENTICADO` | `42501` |
| `ACCESO_DENEGADO` | `42501` |
| `DATOS_INVALIDOS` | `22023` |
| `NEGOCIO_NO_ENCONTRADO` | `P0002` |

```sql
BEGIN;

CREATE OR REPLACE FUNCTION public.crear_pedido(
  p_negocio_id        UUID,
  p_cliente_nombre    TEXT,
  p_cliente_telefono  TEXT,
  p_tipo_entrega      TEXT,
  p_entrega_dir       TEXT,
  p_entrega_zona      TEXT,
  p_productos         TEXT,
  p_importe           NUMERIC,
  p_forma_pago        TEXT,
  p_observaciones     TEXT
)
RETURNS public.pedidos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''   -- todas las referencias van calificadas (public.*, auth.uid())
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_nombre  TEXT := btrim(coalesce(p_cliente_nombre, ''));
  -- ... (resto de variables: teléfono, dirección, zona, productos, forma de pago, observaciones)
  v_folio   INTEGER;
  v_pedido  public.pedidos;
BEGIN
  -- 1. Autenticación y membresía
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NO_AUTENTICADO: se requiere una sesión activa' USING ERRCODE = '42501';
  END IF;
  IF p_negocio_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.empleados_negocios en
     WHERE en.user_id = v_uid AND en.negocio_id = p_negocio_id
  ) THEN
    RAISE EXCEPTION 'ACCESO_DENEGADO: el empleado no pertenece al negocio indicado'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Validación de datos (DATOS_INVALIDOS, ERRCODE 22023): nombre, tipo de entrega,
  --    dirección y zona (domicilio; vacías si tienda), productos, forma de pago,
  --    importe NULL o > 0 y no NaN.

  -- 3. Folio atómico
  SELECT n.ultimo_folio + 1 INTO v_folio
    FROM public.negocios n WHERE n.id = p_negocio_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NEGOCIO_NO_ENCONTRADO: el negocio indicado no existe' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.negocios SET ultimo_folio = v_folio WHERE id = p_negocio_id;

  -- 4. Inserción con los valores ya normalizados
  INSERT INTO public.pedidos (
    negocio_id, folio, cliente_nombre, cliente_telefono,
    tipo_entrega, entrega_direccion, entrega_zona,
    productos, importe, forma_pago, observaciones
  ) VALUES (
    p_negocio_id, v_folio, v_nombre, /* ...valores normalizados... */
  )
  RETURNING * INTO v_pedido;

  RETURN v_pedido;
END;
$$;

-- EXECUTE: se revoca de PUBLIC, anon y service_role; solo authenticated puede ejecutarla
REVOKE ALL ON FUNCTION public.crear_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.crear_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) TO authenticated;

-- Bloque de verificación (DO $guard$ ... END): si falla, se revierte toda la migración
COMMIT;
```

El fragmento anterior es un resumen; el código completo está en `supabase/migrations/002_crear_pedido.sql`.

**Bloque de verificación al final de la migración:**
- El propietario de la función no es un rol de cliente (`anon`, `authenticated`, `authenticator`, `service_role`).
- El propietario puede `INSERT` en `pedidos`, `UPDATE` de `negocios.ultimo_folio` y `SELECT` en `negocios` y `empleados_negocios`.
- El permiso EFECTIVO de ejecución (incluidos los heredados de `PUBLIC`) es solo para `authenticated`.

**Estado real:** la función pertenece a `postgres`. Su prueba real devolvió `22023` sin crear pedido, y el pedido #0001 se registró correctamente en Supabase real.

**Nota sobre `negocio_del_empleado`:** esa función (migración 001) conserva `SET search_path = public, pg_temp`, porque la migración ya se ejecutó así. Su `EXECUTE` se revoca de `PUBLIC` y `anon` y se concede a `authenticated`.

**Por qué `SECURITY DEFINER` con `SET search_path = ''` es seguro aquí:**
- `SECURITY DEFINER` permite que la función actualice `negocios` e inserte en `pedidos` sin dar esos permisos directamente a `authenticated`.
- Con `search_path` vacío ningún nombre sin calificar puede resolverse hacia un esquema controlado por un atacante. Todas las referencias van calificadas (`public.*`, `auth.uid()`); los operadores y funciones de `pg_catalog` siguen disponibles.
- `EXECUTE` queda revocado de `PUBLIC`, `anon` y `service_role`: sin sesión de empleado la función fallaría con `NO_AUTENTICADO` de todos modos.
- La verificación de Membresía contra `empleados_negocios` (no contra `user_metadata`) es defensa en profundidad: un `p_negocio_id` ajeno se rechaza antes de tocar el contador.
### Diagrama de flujo de creación de pedido

```mermaid
flowchart TD
    A[Empleado pulsa Guardar] --> B{¿Validación correcta?}
    B -- No --> E0[Mostrar errores por campo, no enviar]
    B -- Sí --> C["pedidosService.createPedido(negocioId, datos)"]
    C --> D["RPC: crear_pedido(negocioId, ...datos)"]
    D --> M{¿Empleado pertenece al negocio?}
    M -- No --> E1["RAISE EXCEPTION → error de acceso denegado"]
    M -- Sí --> F["SELECT ... FOR UPDATE sobre negocios"]
    F --> G["UPDATE negocios SET ultimo_folio = v_folio"]
    G --> H["INSERT INTO pedidos RETURNING *"]
    H --> I{¿Error en la transacción?}
    I -- Sí --> E2["ROLLBACK completo → contador no cambia"]
    I -- No --> J[Pedido guardado con folio único]
    J --> K[usePedidos actualiza estado en memoria]
    K --> L[PedidoFormPanel limpia campos y se cierra]
```

### Por qué esto es seguro ante concurrencia y manipulación

- **Concurrencia:** `SELECT ... FOR UPDATE` bloquea la fila del negocio. Si dos empleados llaman a `crear_pedido` simultáneamente, PostgreSQL serializa las transacciones: la segunda espera a que la primera haga `COMMIT` antes de leer el contador. Resultado: folios distintos y consecutivos garantizados.
- **Atomicidad real:** el folio y el pedido se crean en la misma transacción. No existe el escenario anterior de "folio incrementado, INSERT fallido". Si el INSERT falla por cualquier razón, la transacción entera hace rollback y el contador vuelve a su valor original.
- **Autorización:** la verificación de Membresía ocurre antes de tocar cualquier dato. Un empleado que proporcione un `negocio_id` ajeno recibe una excepción antes del `FOR UPDATE`.
- **Sin user_metadata:** la función no lee `auth.jwt()` ni `raw_user_meta_data`. Usa `auth.uid()` para buscar en `empleados_negocios`, que es una tabla del servidor no modificable por el cliente.

---

## Edición de pedidos (función editar_pedido)

La edición se hace únicamente con la función SQL `editar_pedido` (migración 003, ya ejecutada; código completo en `supabase/migrations/003_editar_pedido.sql`). No existe UPDATE directo desde el navegador.

**Firma:** `editar_pedido(p_pedido_id UUID, p_cliente_nombre, p_cliente_telefono, p_tipo_entrega, p_entrega_dir, p_entrega_zona, p_productos, p_importe, p_forma_pago, p_observaciones) RETURNS public.pedidos`. Es `SECURITY DEFINER` con `SET search_path = ''` y su propietario es `postgres`.

**Pasos (una sola transacción):**

1. **Sesión y membresía.** Sin `auth.uid()` lanza `NO_AUTENTICADO` (42501). La carnicería se obtiene de `empleados_negocios` con `auth.uid()`; la función no recibe `negocio_id`. Sin membresía lanza `ACCESO_DENEGADO` (42501).
2. **Validación de datos** (`DATOS_INVALIDOS`, 22023): nombre no vacío; tipo `domicilio` o `tienda`; dirección y zona obligatorias a domicilio (se guardan vacías si es tienda); productos no vacíos; forma de pago entre Efectivo, Tarjeta y Transferencia; importe `NULL` o en el rango (0, 9 999 999,99] con máximo 2 decimales. NaN e Infinity se rechazan por la comparación de rango, sin usar literales.
3. **Localizar y bloquear** el pedido con `SELECT ... FOR UPDATE` dentro de la carnicería del empleado. Un pedido inexistente y uno de otra carnicería producen el mismo error `PEDIDO_NO_ENCONTRADO` (CF001), para no revelar pedidos ajenos. Si el pedido no está pendiente, lanza `PEDIDO_NO_EDITABLE` (CF002).
4. **UPDATE** solo de los 9 campos editables. `id`, `negocio_id`, `folio`, `fecha_hora` y `estado` no cambian.

**Códigos de error:**

| Excepción | ERRCODE |
|---|---|
| `NO_AUTENTICADO` / `ACCESO_DENEGADO` | `42501` |
| `DATOS_INVALIDOS` | `22023` |
| `PEDIDO_NO_ENCONTRADO` | `CF001` |
| `PEDIDO_NO_EDITABLE` | `CF002` |

Los códigos propios usan la clase `CF` para no chocar con PostgreSQL ni con `crear_pedido` (donde `P0002` es `NEGOCIO_NO_ENCONTRADO`).

**La migración 003** contiene:

- `BEGIN` / `COMMIT`.
- `REVOKE` de toda escritura directa sobre `pedidos`, a nivel de tabla y de columna.
- Un bloque de verificación que revierte la migración si falla: el propietario no es un rol de cliente; tiene USAGE en `public` y `auth`, EXECUTE en `auth.uid()`, SELECT y UPDATE en `pedidos` y SELECT en `empleados_negocios`; está exento de RLS en `pedidos`; RLS sigue activo; el EXECUTE efectivo de `editar_pedido` y `crear_pedido` es solo de `authenticated`; ningún rol de cliente conserva privilegios de escritura en ninguna columna real (leída de `pg_attribute`); `authenticated` conserva SELECT.
- `NOTIFY pgrst, 'reload schema'`.

**Ediciones simultáneas:** `FOR UPDATE` evita la corrupción de datos, pero gana la última edición. Es una limitación del MVP: no hay columna `actualizado_en`.

---

## Marcar preparado (función marcar_pedido_preparado)

El cambio de estado se hace únicamente con la función SQL `marcar_pedido_preparado` (migración 005, ya ejecutada; código completo en `supabase/migrations/005_marcar_preparado.sql`). No existe UPDATE directo desde el navegador.

**Firma:** `marcar_pedido_preparado(p_pedido_id UUID) RETURNS public.pedidos`. Es `SECURITY DEFINER` con `SET search_path = ''` y su propietario es `postgres`.

**Pasos (una sola transacción):**

1. **Sesión y membresía.** Sin `auth.uid()` lanza `NO_AUTENTICADO` (42501). La carnicería se obtiene de `empleados_negocios` con `auth.uid()`; la función no recibe `negocio_id`. Sin membresía lanza `ACCESO_DENEGADO` (42501).
2. **Localizar y bloquear** el pedido con `SELECT ... FOR UPDATE` dentro de la carnicería del empleado. Un pedido inexistente o de otra carnicería lanza `PEDIDO_NO_ENCONTRADO` (CF001). Si no está pendiente, lanza `PEDIDO_NO_PENDIENTE` (CF002).
3. **UPDATE** solo de `estado` a `'preparado'`, con `WHERE estado = 'pendiente'` como defensa adicional.

**Códigos de error:**

| Excepción | ERRCODE |
|---|---|
| `NO_AUTENTICADO` / `ACCESO_DENEGADO` | `42501` |
| `PEDIDO_NO_ENCONTRADO` | `CF001` |
| `PEDIDO_NO_PENDIENTE` | `CF002` |

**Concurrencia:** `FOR UPDATE` serializa el marcado con otro marcado o con una edición del mismo pedido. Quien espera ve el estado ya confirmado y recibe CF002.

**La migración 005** contiene:

- `BEGIN` / `COMMIT`.
- `REVOKE` / `GRANT` de EXECUTE sobre la función.
- Un bloque de verificación que revierte la migración si falla: propietario, privilegios, RLS activo y exención del propietario, EXECUTE solo de `authenticated` en las tres funciones de escritura, y ninguna escritura de clientes sobre `pedidos`.
- `NOTIFY pgrst, 'reload schema'`.

No modifica tablas, políticas ni datos.

**Estado real:**

- Comprobaciones de solo lectura A–F correctas en Supabase: función, propietario, SECURITY DEFINER, search_path vacío, EXECUTE, ausencia de escritura directa, RLS, membresía y foto previa.
- El md5 del cuerpo instalado coincide con el del archivo; la única diferencia son los saltos de línea CRLF.
- Se creó el pedido #0002 solo para pruebas. Cancelar lo mantuvo pendiente. Confirmar lo cambió a preparado; la fila se actualizó sin recargar y desaparecieron "Editar" y "Marcar preparado".
- Tras F5 siguió preparado. Una consulta directa confirmó #0001 pendiente y #0002 preparado.
- Una segunda llamada RPC a #0002 devolvió CF002 sin devolver ningún pedido. #0001 se conservó pendiente e intacto.

**Cobertura automática del foco y la accesibilidad** (`src/components/pedidos/PedidosPage.preparado.foco.test.jsx`, 19 pruebas, React Testing Library sobre jsdom):

- **Foco tras el éxito.** El mensaje "Pedido #XXXX marcado como preparado." usa el folio real (probado con los folios 1, 27, 345 y 6789). Es un único elemento con `role="status"` y `tabIndex={-1}`, y recibe el foco. También lo recibe si el empleado había hecho clic fuera de los controles. Si la lista se está recargando, el foco espera a que termine. Con dos marcados a la vez, va al mensaje cuando termina el que tenía el foco.
- **Restauración al cancelar o ante un error.** El foco vuelve a "Marcar preparado" de la misma fila. Al abrir la confirmación de otra fila, el foco pasa a su "Cancelar" y, al cancelar, vuelve al botón de esa fila. Tras un éxito, abrir otra confirmación quita el mensaje anterior.
- **Sin robo del foco.** Si el empleado está en "Nuevo pedido", "Cerrar sesión", "Editar" o "Marcar preparado" de otro pedido, o en el formulario de "Nuevo pedido", el mensaje aparece pero el foco no se mueve. Al cerrar el formulario, el foco vuelve a "Nuevo pedido".
- **Cambio de sesión.** Un mensaje visible desaparece al cambiar de usuario o cerrar la sesión. Un éxito tardío de la sesión anterior no aparece ni mueve el foco.
- Pruebas de mutación: fallan 8 pruebas si el foco no va al mensaje, 1 si no se espera a la recarga y 5 si se quita la regla de no robar el foco.

**Comportamientos conocidos (se conservan):**

- Con dos marcados simultáneos solo se ve el mensaje del último que termina. El anterior queda reemplazado, aunque la tabla muestra ambos pedidos como preparados.
- Si el formulario está abierto mientras se marca, el mensaje aparece detrás del formulario. Si después se guarda un pedido nuevo, "Pedido #XXXX registrado." reemplaza al mensaje de marcado.

**Accesibilidad con lectores de pantalla (decisión: conservar el comportamiento actual):**

- Hay un posible anuncio duplicado. El mensaje se inserta con `role="status"` ya con su texto y además recibe el foco, así que puede leerse como región viva y otra vez al enfocarse. El texto de la confirmación (`aria-live="polite"`) cambia a "Marcando #XXXX como preparado…" y puede anunciarse justo antes. Los mensajes de creación y edición usan el mismo elemento, pero sin mover el foco.
- Se decidió no cambiar el diseño. No se mantendrá una región viva fija ni se quitará `role="status"` al enfocar.

**Pendiente de verificar manualmente:**

- Comprobación con NVDA y Chrome del posible anuncio duplicado (no realizada).
- Orden real de tabulación y recorrido completo solo con teclado (Tab, Enter, Escape) en un navegador. Escape y el foco inicial en "Cancelar" están cubiertos por pruebas automáticas, pero jsdom no reproduce el orden de tabulación real.
- Comprobación visual en el navegador del mensaje de éxito y de su foco (no se capturó evidencia).
- Opcional: CF002 desde la interfaz con una segunda pestaña con la lista sin actualizar. CF002 ya está verificado por llamada RPC directa y en pruebas automáticas.

**Nota:** el marcado es irreversible desde la app. #0002 queda como pedido de prueba.

---

## Lógica de autenticación

### Flujo de login/logout

El inicio de sesión llama a `supabase.auth.signInWithPassword({ email, password })`. Supabase Auth valida las credenciales contra la tabla interna de usuarios, establece una sesión (JWT + refresh token) y la persiste en `localStorage` del navegador de forma gestionada por el propio SDK. El `AuthContext` recibe la sesión actualizada a través del listener `onAuthStateChange`.

El cierre de sesión llama a `supabase.auth.signOut()`. Supabase invalida el refresh token en el servidor y borra la sesión local. `onAuthStateChange` recibe el evento `SIGNED_OUT` y `AuthContext` pone `empleado` a `null`, lo que hace que `App` desmonte `PedidosPage` y monte `LoginPage`.

### Cómo AuthContext provee la sesión

`AuthProvider` guarda la sesión de Supabase en estado y deriva `empleado` (`sesion.user`) y `sesionActiva`. Al montar recupera la sesión persistida con `getSession()` y se suscribe a `onAuthStateChange`. Dos referencias internas distinguen un cierre pedido por el empleado de una expiración: si llega `SIGNED_OUT` habiendo sesión previa y sin cierre solicitado, se establece `avisoSesion`; un `SIGNED_IN` lo limpia. `login` y `logout` nunca lanzan: devuelven `{ ok: true }` o `{ ok: false, error }` con mensajes producidos por `mensajeErrorAuth` o por la constante de error de cierre. El proveedor no guarda contraseñas ni tokens propios; el SDK persiste y renueva la sesión.

### Diagrama de arranque de la aplicación

```mermaid
flowchart TD
    A[App monta] --> B["AuthContext: getSession()"]
    B --> C{cargandoSesion}
    C -- true --> D[Pantalla de carga / splash]
    C -- false --> E{¿sesionActiva?}
    E -- No --> F["Renderizar <LoginPage />"]
    E -- Sí --> G["Renderizar <PedidosPage />"]
    F --> H{Empleado envía credenciales}
    H -- Inválidas --> I[Mostrar error en LoginPage]
    H -- Válidas --> J["onAuthStateChange: SIGNED_IN"]
    J --> G
    G --> K{Empleado cierra sesión}
    K --> L["onAuthStateChange: SIGNED_OUT"]
    L --> F
```

**Cierre de sesión local (decisión implementada, Requisito 8.8 y 8.9):** `logout()` llama a `supabase.auth.signOut({ scope: 'local' })`. Sin opciones, supabase-js 2.119 usa el alcance global y revoca las sesiones del mismo usuario en todos los navegadores y dispositivos, algo no deseado para empleados que comparten cuenta en varios equipos (hallado en las pruebas manuales de Realtime). Con `local`, el SDK elimina primero la sesión del navegador, emite `SIGNED_OUT` y después intenta revocar el refresh token en el servidor (best-effort). Si `signOut` devuelve un error o lanza una excepción (por ejemplo sin red), `logout()` consulta `getSession()`: si ya no hay sesión local, aplica `aplicarSesion(null)` y devuelve `{ ok: true }` sin mostrar error; solo si la sesión sigue presente, o no se puede confirmar, devuelve `{ ok: false, error: MENSAJE_ERROR_CIERRE }`. La bandera `cierreSolicitado` evita el aviso de sesión expirada en el `SIGNED_OUT` del cierre voluntario, también en el caso de error posterior a la eliminación local; una expiración real sigue mostrando el aviso. Limitación de Supabase: el token de acceso ya emitido sigue siendo válido en el servidor hasta su expiración, aunque el refresh token se haya revocado. La limpieza de estado, filtros, anuncios y la suscripción Realtime depende de que la sesión pase a `null` (la página se desmonta y `usePedidos` reinicia todo).

---

## Sincronización Realtime

### Habilitación en la base (migración 004)

- La migración `004_realtime.sql` añade `public.pedidos` a la publicación `supabase_realtime`:
  - Es idempotente y va en una sola transacción.
  - Se detiene sin cambiar nada si la publicación no existe o no publica INSERT y UPDATE, o si la identidad de réplica no permitiría publicar UPDATE.
  - No modifica datos, políticas RLS ni privilegios. Mantiene la identidad de réplica predeterminada (clave primaria), que basta para INSERT y UPDATE.
- Autorización: Realtime evalúa cada evento con la política SELECT `empleado_lee_sus_pedidos` (`negocio_id = negocio_del_empleado()`) para el rol del suscriptor. El filtro `negocio_id=eq.…` del canal solo reduce el tráfico; no es la barrera de seguridad. No se usa `realtime.messages`, que solo hace falta para Broadcast y Presence.
- **Estado real:** ejecutada manualmente en Supabase con autorización y sin errores. Verificaciones V1–V5 correctas: `public.pedidos` es la única tabla publicada, con sus 14 columnas y sin filtro de filas; la publicación (insert, update, delete y truncate activos, sin FOR ALL TABLES), RLS, la identidad de réplica `d`, las tres políticas y los privilegios no cambiaron.
- **Pendiente:** la tarea 4.1 (servicio `suscribirPedidos`) está hecha. La integración en `usePedidos` (6.5 y 6.1) y el banner y los anuncios en `PedidosPage` (12.1) están hechos. Falta comprobar con dos sesiones reales que llegan eventos.

### Suscripción al canal

El servicio `suscribirPedidos` (ver "suscribirPedidos" en la API de `pedidosService`) abre y cierra el canal de Supabase Realtime, filtrado por el `negocio_id` del Empleado, y entrega pedidos ya convertidos y validados mediante `onInsert`, `onUpdate` y `onEstado`. No toca estado de React.

`usePedidos` consume esa API (tarea 6.5): suscribe en un efecto, actualiza la lista con los callbacks y deriva `desconectado` de `onEstado`.

### Eventos escuchados

| Evento | Comportamiento |
|---|---|
| `INSERT` | Se aplica por `id`: si el pedido ya existe se reemplaza; si no, se inserta según `fechaHora` manteniendo el orden de la lista (no se antepone sin más). Los filtros activos se recalculan de forma derivada sin reiniciarse. |
| `UPDATE` | El pedido modificado reemplaza su entrada por `id`. Si el `id` es desconocido, se pide una resincronización con antirrebote y una sola consulta en vuelo (sin consultas repetidas ni simultáneas). Los filtros activos se recalculan de forma derivada. |

Los eventos `DELETE` no se escuchan porque el módulo no expone eliminación de pedidos en esta versión.

### Integración en usePedidos

**Implementado** en `usePedidos.js` (tareas 6.5 y 6.1), pendiente de revisión de la usuaria. Pruebas: `usePedidos.realtime.test.jsx` (36, incluida la Propiedad 18 con 100 casos). Verificación: ver "Estado de la verificación" al final de esta sección. El banner y los anuncios en la página (12.1) están implementados. Pendiente: prueba con dos sesiones reales.

Campos nuevos del hook:

- `desconectado`: `false` inicial; señal combinada: `true` si el canal está caído (`onEstado` desconectado) o el navegador indica que no hay red (`navigator.onLine === false`), y `false` solo cuando ninguna de las dos lo indica. Ligado a la sesión (usuario y negocio). Ver "Detección complementaria por el navegador".
- `vistaActualizada`: `true` solo con conexión, última sincronización correcta (resincronización o `recargar()`) y nada pendiente. Es `false` mientras haya una resincronización en vuelo, una solicitud agrupada o en antirrebote, un reintento programado, una recarga en vuelo (`cargando`) o eventos aplazados por una operación en curso. Distingue "conexión recuperada" de "lista resincronizada".
- `errorResincronizacion`: mensaje cuando una resincronización falla y se agotan los reintentos (ver abajo); la lista se conserva y `errorCarga` no cambia. Un éxito (resincronización o `recargar()`) lo limpia.
- `pedidosRemotosNuevos`: `Array<{ secuencia, pedido }>` con los pedidos nuevos creados por otras sesiones que aún no se han anunciado (máximo `MAX_ANUNCIOS_REMOTOS` = 20, los más recientes). `secuencia` crece con cada anuncio y un id se anuncia una sola vez por sesión. No se anuncia durante la carga inicial, antes de la primera sincronización, por resincronizaciones, por UPDATE ni por pedidos creados localmente (un INSERT remoto que llega mientras se guarda un pedido local se retiene hasta que termina la creación). Se reinicia al cambiar de sesión.
- `descartarAnunciosHasta(secuencia)`: función estable; retira de la cola los anuncios con `secuencia <=` la indicada (la interfaz la llama tras anunciarlos). Sin cambios mantiene la misma referencia de la cola.
- `anunciosOmitidos`: cantidad de anuncios que salieron de la cola por el límite de `MAX_ANUNCIOS_REMOTOS` antes de consumirse (son más antiguos que todos los de la cola). `descartarAnunciosHasta` la pone en 0 cuando cubre el primer anuncio conservado. Se reinicia al cambiar de sesión. Con ella la interfaz anuncia el total real.
- `reintentarResincronizacion()`: función estable para "Reintentar" tras agotar los reintentos. Pide una resincronización inmediata (sin `cargando`), limpia `errorResincronizacion` y empieza un ciclo nuevo de reintentos; sin suscripción vigente equivale a `recargar()`.
- `crearPedido` devuelve `{ ok: true, sesionCambiada: true }` (sin `pedido`) si la sesión cambió mientras guardaba.

Detalles de implementación:

- Generación de sesión: un identificador que cambia en cada cierre e inicio de sesión (también al volver a entrar con el mismo usuario). El resultado cargado, el estado de conexión, los anuncios y el estado compartido de las consultas están ligados a ella; toda respuesta asíncrona (carga, recarga, resincronización, crear, editar, marcar) de una generación anterior se ignora y no recarga ni anuncia.
- El estado propio de cada suscripción (consulta en vuelo, antirrebote de 300 ms `ESPERA_RESINCRONIZACION_MS`, reintentos) vive en el efecto sobre la sesión y el negocio; el estado compartido entre consultas y operaciones (registro de cambios, aplazados, anuncios hechos) vive en un ref por sesión. Solo se suscribe si la lista cargó sin error.
- Consultas: la carga, la recarga y la resincronización son consultas numeradas. Los cambios (eventos y resultados locales) posteriores al inicio de una consulta, sea resincronización o `recargar()`, se reaplican sobre su respuesta y se programa otra consulta para converger. Una respuesta anterior a otra ya aplicada (A empieza, B empieza, B responde, A responde) se descarta.
- Resincronización: una consulta en vuelo como máximo; las peticiones que llegan mientras tanto se agrupan en una sola posterior.
- Reintentos: si una resincronización falla se reintenta tras las esperas de `ESPERAS_REINTENTO_MS` (1 s, 2 s, 4 s: máximo 3 reintentos), uno a la vez y cancelados al cambiar de sesión o desmontar. Agotados, queda `errorResincronizacion` y `vistaActualizada = false` hasta la siguiente reconexión, evento que requiera resincronizar o `recargar()` exitoso.
- Operación local en curso: el evento de ese pedido se aplaza y, al terminar la operación, se pide una resincronización con antirrebote. La respuesta de una resincronización o recarga no pisa ese pedido (conserva la versión local) y también se reconcilia al terminar.
- Si cambia el usuario, se cancela el canal y se ignoran eventos y respuestas de la sesión anterior.

Decisiones aprobadas para `usePedidos`:

- **Sesión:** `usePedidos` llama a `suscribirPedidos` en un efecto sobre `[idUsuario, negocioId]`. Los eventos de una sesión anterior se ignoran y el cleanup llama a `cancelar()`.
- **A. Resincronización silenciosa:** tras la primera suscripción y tras cada reconexión (`reconexion === true`) se vuelve a consultar la lista sin activar `cargando`.
- **B. Operaciones en curso:** los eventos de un pedido con una operación en curso (crear, editar, marcar preparado) no se descartan. Se aplazan y, al terminar la operación, se reconcilian o se resincroniza. Un número de secuencia de consulta evita que la respuesta de una consulta antigua pise eventos más recientes.
- **C y D:** reglas de INSERT y UPDATE de la tabla anterior.
- **E. Anuncio accesible:** los pedidos nuevos que llegan de otras sesiones se anuncian sin duplicados y nunca durante la carga inicial. Se exponen como cola (`pedidosRemotosNuevos`) para no perder anuncios si llegan varios seguidos; la interfaz (12.1) la consume y llama a `descartarAnunciosHasta`.
- Las actualizaciones de estado en los callbacks usan la forma funcional (`prev => ...`).

Riesgos:

- El INSERT del pedido recién creado llega también a quien lo creó: se resuelve reemplazando por `id` (decisión C).
- La resincronización tras reconectar o tras perder eventos entre la carga y la suscripción se resuelve con la decisión A.
- Los eventos de una sesión anterior se ignoran (ver Sesión).
- Pendiente: sin columna de versión (`actualizado_en`), un evento atrasado puede pisar una versión más reciente. Las decisiones B y D lo reducen, pero el versionado queda para una futura migración; por ahora no se cambia la base.

### Detección complementaria por el navegador

**Motivo (Requisito 10.11 y 10.12).** La detección de desconexión dependía solo del canal de Realtime, que la detecta por el latido (cada 25 s) o por el cierre del socket. En la revisión manual el aviso tardó o no apareció con "Offline" de DevTools. Se añade una segunda señal, sin tocar `pedidosService.js`, y el mecanismo del canal queda intacto.

**Decisión.** Dentro del efecto de suscripción de `usePedidos` (así se limpia con ella) hay dos marcas independientes: `canalCaido` (la señal de `onEstado`) y `navegadorSinRed`. Esta última se lee de `navigator.onLine` al empezar la suscripción (sin `navigator` se asume que hay red) y la actualizan los eventos `offline` y `online` de `window`. `desconectado = canalCaido || navegadorSinRed`; ambas marcas las publica `refrescar`.

Reglas:

- **`offline`:** `desconectado = true` de inmediato y `vistaActualizada = false`. La lista, los filtros, los formularios y los datos no se tocan. Se cancelan el antirrebote y el reintento programados, que quedan como solicitud pendiente. Mientras no haya red, `solicitar` no inicia consultas ni reintentos: solo deja la solicitud pendiente (las que llegan por eventos, aplazamientos o reconexión del canal no se pierden).
- **Consulta en vuelo al perder la red:** puede terminar. Si responde bien se aplica con las reglas de siempre (número de consulta, registro de cambios, candados), pero la vista no pasa a actualizada mientras siga sin red. Si falla, no consume reintentos ni muestra `errorResincronizacion`; queda pendiente para `online`.
- **`online`:** se quita la marca y se pide una resincronización silenciosa agrupada (con el antirrebote de 300 ms, que reinicia el ciclo de reintentos). No se da la conexión por recuperada: `vistaActualizada = true` y, en `EstadoConexion`, "Conexión recuperada" exigen canal conectado, navegador con red y resincronización terminada bien (nada pendiente). Si el canal sigue caído, el aviso se mantiene. `EstadoConexion` no cambió: recuerda el problema a partir de `desconectado`, que ahora incluye la red del navegador, así que muestra "Actualizando…" y "Conexión recuperada" igual que tras una caída del canal.
- **`online` y reconexión del canal a la vez:** `online` usa el antirrebote y la reconexión del canal es inmediata, que lo sustituye: una sola consulta. Si una llega con la otra en vuelo, la agrupación existente deja una consulta posterior, de modo que no se pierde la necesaria.
- **Cambios rápidos (offline/online/offline):** nunca hay dos consultas en vuelo; el estado final sigue al último evento y no hay confirmaciones prematuras.
- **Limpieza:** al desmontar o cambiar de sesión se quitan ambos listeners y se limpian los temporizadores; los manejadores de una sesión anterior comprueban `vigente` y se ignoran.
- El mensaje es el mismo y no cambian los anuncios de pedidos nuevos ni se anuncia por resincronización.

**Evidencias de la revisión manual previa (bloques A y B).** Se observaron ocho pares `heartbeat`/`phx_reply` con ~72.6 ms; con "Offline" dejaron de verse las respuestas y apareció el aviso; al recuperar se vieron los tres estados; `navigator.onLine` pasó por true/false/true; la desconexión real se probó 5/5. En Opera GX y Edge, con "Offline" de DevTools, el aviso no apareció inicialmente tras 60 s. No se verificaron los listeners `online`/`offline` (no existían todavía).

**Limitaciones.**

- `navigator.onLine === true` no garantiza que haya Internet (solo indica que hay una interfaz de red). Esos casos los sigue cubriendo el latido del canal.
- El comportamiento de "Offline" de DevTools con WebSockets ya abiertos no es uniforme entre navegadores; la causa exacta del retraso observado no se confirmó.
- Safari y los móviles quedan para la etapa de compatibilidad.
- La independencia de conectividad entre sesiones no demuestra el aislamiento de datos entre negocios.
- La ausencia de solicitudes HTTP de resincronización sin red se comprobó observando Fetch/XHR en DevTools durante los periodos indicados.
- La ausencia de resincronizaciones concurrentes está respaldada por las pruebas automatizadas, no demostrada directamente por las pruebas manuales.

**Resultados de la validación manual (checkpoint 14).** Confirmados por la usuaria: 7 pruebas, 63/63 comprobaciones. Se verificó la detección de la desconexión, la conservación de lista, filtros y búsqueda, la recuperación automática sin recargar, sin duplicados y sin el error de reintentos agotados. La desconexión real afectó a ambos navegadores; las desconexiones simuladas en un navegador no afectaron a la otra sesión.

| # | Prueba | Comprobaciones |
|---|---|---|
| 1 | Detección inmediata | 5/5 |
| 2 | Espera sin red | 5/5 |
| 3 | Recuperación de conexión | 7/7 |
| 4 | Cambios rápidos | 7/7 |
| 5A | Opera GX | 10/10 |
| 5B | Microsoft Edge | 10/10 |
| 6 | Desconexión real de Wi-Fi | 9/9 |
| 7 | Independencia entre sesiones | 10/10 |
| | **Total** | **63/63** |

### Estado de la verificación (Realtime en `usePedidos`)

- Pruebas del hook: `usePedidos.realtime.test.jsx` (57 pruebas, 11 de ellas de la detección por el navegador: inicio sin red, `offline`/`online` con lista y filtros conservados, canal caído con red, consulta en curso (respuesta correcta y fallo), sin reintentos sin red, cambios rápidos, coincidencia con la reconexión del canal y limpieza de listeners al desmontar y al cambiar de sesión; el resto: suscripción, conexión, resincronización y reintentos, eventos, operaciones en curso, aislamiento de sesión, recarga, `vistaActualizada`, anuncios, anuncios omitidos, `reintentarResincronizacion`, `crearPedido` con sesión cambiada y Propiedad 18).
- Pruebas de la página: `PedidosPage.realtime.test.jsx` (38 pruebas, 2 de ellas con la red del navegador: aviso en la región `aria-live`, "Actualizando…" y "Conexión recuperada" solo con `online` + canal + resincronización correcta; incluyen el aviso visible de pedidos nuevos remotos: texto compartido, `aria-hidden`, retiro a los 8 s, pedidos propios y cambio de sesión): estado de la conexión (las cuatro situaciones), anuncios (agrupación, desbordamiento, descarte, sin duplicados, StrictMode, pedidos propios, regiones separadas), foco ante cambios remotos, confirmación abierta, edición abierta y crear con la sesión cambiada. Mutaciones focalizadas (agrupación, descarte, foco tras retiro remoto, ignorar `sesionCambiada`, conteo de omitidos, cierre de confirmación obsoleta, bloqueo del guardado, limpieza del error al reintentar, aviso en la primera conexión) fueron detectadas por estas pruebas y los archivos se restauraron por hash. Las cifras de la suite completa, lint y build de la última ejecución se indican en el informe de entrega.
- Propiedad 13 (Requisito 7.4): `usePedidos.editar.propiedad.test.jsx` (100 casos, pasa).
- Prueba inestable: ver el informe de entrega (investigación acotada; un fallo aislado 949/950 no se reprodujo).
- Pruebas manuales con dos sesiones (misma cuenta en navegadores independientes: Chrome/Opera GX y Edge), aprobadas por la usuaria:

| # | Prueba | Comprobaciones |
|---|---|---|
| 1 | Creación de pedidos en tiempo real | 7/7 |
| 2 | Actualización de estado | 6/6 |
| 3 | Edición de pedidos | 7/7 |
| 4 | Conservación de filtros y foco del teclado | 7/7 |
| 5 | Protección del formulario ante preparación remota | 7/7 |
| 6 | Desconexión y reconexión | 9/9 |
| 7 | Confirmaciones obsoletas | 5/5 |
| 8 | Notificaciones de pedidos nuevos | 8/8 |
| 9 | Cierre y reinicio de sesión | 8/8 |
| | **Total** | **9/9 pruebas, 64/64 comprobaciones** |

- Evidencias de la prueba 8: Prueba RT 05 reveló que el anuncio original era solo ARIA; se añadió el aviso visible y los criterios 10.6–10.10. Prueba RT 06 (#0009), creada desde Opera GX, no generó aviso remoto en ese navegador. Prueba RT 07 (#0010), creada desde Edge, llegó sola a Opera GX con el aviso visible "Nuevo pedido #0010 de Prueba RT 07."; el MutationObserver confirmó el mismo texto en la región ARIA; el aviso desapareció a los ~8 s y la región se vació; sin avisos en el navegador creador ni duplicados.
- Evidencias de la prueba 9: cierre de sesión correcto y la pantalla de pedidos desaparece; nuevo inicio con la misma cuenta con carga correcta, buscador y filtros restablecidos, sin notificaciones antiguas ni anuncios en la carga inicial, sin duplicados ni errores visibles. Los pedidos #0001 y #0002 no se modificaron.

**Validaciones manuales pendientes (NO validadas manualmente):**

- Aislamiento entre negocios distintos y entre empleados con cuentas distintas (las pruebas usaron sesiones independientes de la misma cuenta). **Obligatoria antes del despliegue**, aunque la tarea 4.4 sea opcional.
- Lectura efectiva con NVDA y Safari.
- Agrupación de pedidos simultáneos: solo pruebas automáticas.
- Agotamiento de reintentos de resincronización: no reproducido manualmente.
- Cambio de sesión durante una operación en curso.
- Edición concurrente con cambios remotos de datos.
- Pedidos recuperados por resincronización no generan anuncios (decisión de diseño vigente; mejora pendiente).
- Cierre de sesión local (`signOut({ scope: 'local' })`): validado manualmente por la usuaria en el checkpoint 14 (bloque A, cierre local, 7/7; bloque B, cierre sin red, 7/7).
- Checkpoint 14: bloque C (estilos) validado manualmente (16/16, con las limitaciones de la subsección de revisión manual de estilos); bloque D (diseño responsivo) validado manualmente (19/19, con las limitaciones de la subsección de revisión manual de diseño responsivo). Siguen pendientes lo demás de esta lista (aislamiento entre negocios, NVDA y Safari, etc.).
- Medición de contraste y conformidad WCAG (valores hexadecimales y relaciones de contraste): no realizada.
- Independencia de conectividad entre sesiones: no demuestra el aislamiento de datos entre negocios.
- Resincronizaciones concurrentes: respaldadas por pruebas automatizadas, no demostradas directamente por las pruebas manuales.
- `navigator.onLine` no garantiza acceso efectivo a Internet.
- Riesgos técnicos que siguen: sin versionado (`actualizado_en`), prueba automática inestable aplazada, requisito 9.7, `search_path` de `negocio_del_empleado`, endurecimiento de `crear_pedido` y columna Zona "Tienda".

**Trazabilidad del Requisito 10:**

| Criterio | Implementación | Pruebas automáticas | Prueba manual |
|---|---|---|---|
| 10.1 | `suscribirPedidos` + `usePedidos` | `pedidosService.realtime.test.js`, `usePedidos.realtime.test.jsx` | 1, 2, 3 |
| 10.2 | Decisión de usar Supabase Realtime | n/a | n/a |
| 10.3 | `usePedidos` | Propiedad 18 en `usePedidos.realtime.test.jsx` | 4 |
| 10.4 | `EstadoConexion` / `PedidosPage` | `PedidosPage.realtime.test.jsx` | 6 |
| 10.5 | Resincronización en `usePedidos` + `EstadoConexion` | `usePedidos.realtime.test.jsx`, `PedidosPage.realtime.test.jsx` | 6 |
| 10.6–10.9 | `PedidosPage`: aviso visible + región ARIA | `PedidosPage.realtime.test.jsx` | 8 |
| 10.10 | `PedidosPage`: aviso visible + región ARIA | `PedidosPage.realtime.test.jsx` | 8, 9 |
| 10.11 | `usePedidos`: `navegadorSinRed` (`offline`, sin reintentos sin red) + `EstadoConexion` | `usePedidos.realtime.test.jsx`, `PedidosPage.realtime.test.jsx` | Validada (conectividad 1–7, 63/63) |
| 10.12 | `usePedidos`: `online`, resincronización agrupada y recuperada solo con canal + red + resincronización correcta | `usePedidos.realtime.test.jsx`, `PedidosPage.realtime.test.jsx` | Validada (conectividad 1–7, 63/63) |

### Indicador visual de desconexión

Cuando `desconectado === true`, `PedidosPage` muestra un banner de advertencia al usuario: *"Sin conexión en tiempo real. Los datos pueden no estar actualizados."*

Cuando el canal reporta `SUBSCRIBED` tras una reconexión, `desconectado` vuelve a `false` y el banner desaparece automáticamente.

**Implementado en `EstadoConexion.jsx`** (props `desconectado`, `vistaActualizada`, `errorResincronizacion`, `onReintentar`; sin campo nuevo en el hook para "resincronizando", que se deriva). Cuatro situaciones, siempre con texto además de color, sin bloquear el trabajo y con la lista visible (no se usa `cargando`):

| Situación | Cuándo | Texto | Región |
|---|---|---|---|
| Conexión perdida | `desconectado` | "Sin conexión en tiempo real. Los datos pueden no estar actualizados." | `aria-live="polite"` |
| Resincronizando | hubo un problema, ya no está desconectado ni en error y `!vistaActualizada` | "Actualizando la lista de pedidos…" | `aria-live="polite"` |
| Error de resincronización | `errorResincronizacion` (reintentos agotados) | el mensaje del hook + botón "Reintentar" | `role="alert"` |
| Conexión recuperada | hubo un problema y `vistaActualizada` | "Conexión recuperada. La lista está actualizada." | `aria-live="polite"`; se retira sola a los 4 s |

"Resincronizando" y "recuperada" solo aparecen después de una pérdida de conexión o un error (el componente lo recuerda ajustando su estado durante el render), así que no salen en la primera conexión normal ni se repiten en cada render. Prioridad si coinciden: perdida, error, resincronizando, recuperada. El contenedor `aria-live="polite"` está siempre montado y sin `role` (como la región de resultados), para no sumarse a los `role="status"` de la página. `role="alert"` solo se usa en el error, que exige una acción.

---

## Correctness Properties

*Una propiedad es un comportamiento que debe mantenerse en todas las ejecuciones válidas del sistema. Sirven como puente entre los requisitos legibles por humanos y las garantías verificables automáticamente.*

---

### Property 1: Visibilidad condicional de campos por tipo de entrega

Para cualquier estado del formulario donde `tipoEntrega === 'domicilio'`, los campos dirección y zona deben estar visibles y ser obligatorios. Para cualquier estado donde `tipoEntrega === 'tienda'`, esos campos deben estar ocultos y excluidos de la validación.

**Validates: Requirements 1.2, 1.3, 2.2, 2.3**

---

### Property 2: Folio único, incremental y no reutilizable por Negocio

Para cualquier secuencia de N pedidos creados para el mismo Negocio (incluyendo sesiones con distintos Empleados concurrentes), todos los folios deben ser distintos y estrictamente crecientes. La unicidad está garantizada por la restricción `UNIQUE (negocio_id, folio)` en PostgreSQL y por la función `crear_pedido` con `SELECT ... FOR UPDATE`, que serializa el acceso al contador dentro de la misma transacción que inserta el pedido. El contador no puede quedar adelantado sin el pedido correspondiente.

**Validates: Requirements 1.6, 9.5**

---

### Property 3: Incorporación inmediata al estado general tras guardar

Para cualquier pedido válido creado mediante `crearPedido`, inmediatamente después del guardado exitoso: (a) el pedido debe existir en la lista interna de pedidos del hook, y (b) aparecerá en `pedidosFiltrados` si y solo si cumple los filtros activos en ese momento.

**Validates: Requirements 1.7, 1.8, 3.3**

---

### Property 4: Datos inválidos nunca se envían a Supabase

Para cualquier intento de guardar un formulario con al menos un error de validación activo (campo obligatorio vacío, dirección/zona faltante para domicilio, o importe inválido), la función `onGuardar` no debe ser llamada y `pedidosService` no debe ser invocado.

**Validates: Requirements 2.1, 2.2, 2.4**

---

### Property 5: Validación on-submit con revalidación on-change y botón deshabilitado con errores activos

Antes del primer intento de guardar, ningún campo muestra errores. Al pulsar Guardar con errores, cada campo inválido muestra su mensaje y el botón de guardar queda deshabilitado mientras haya errores activos. Al modificar un campo inválido, ese campo específico se revalida de inmediato y su error se actualiza o elimina sin afectar los demás.

**Validates: Requirements 2.1, 2.5, 2.6**

---

### Property 6: Rechazo de importe con valor no válido

Para cualquier valor introducido en el campo importe que no sea cadena vacía ni número estrictamente mayor que cero (por ejemplo: `0`, `-5`, `"abc"`, `"   "`), la validación debe producir un error en ese campo y bloquear el guardado.

**Validates: Requirements 2.4**

---

### Property 7: Ordenamiento más reciente primero

Para cualquier lista de pedidos con distintos valores de `fechaHora`, `pedidosFiltrados` debe estar ordenado de forma que para todo índice i: `new Date(pedidos[i].fechaHora) >= new Date(pedidos[i+1].fechaHora)`.

**Validates: Requirements 3.2**

---

### Property 8: Mensaje informativo cuando la lista filtrada está vacía

Para cualquier combinación de filtros que produzca `pedidosFiltrados.length === 0`, `PedidosTable` debe renderizar un mensaje informativo, nunca una lista vacía sin contexto.

**Validates: Requirements 3.4, 4.3, 5.6**

*Nota: cubierta con pruebas de ejemplo para el filtro de estado (`PedidosPage.filtro.test.jsx`, `PedidosPage.filtro.casos.test.jsx`); la prueba de propiedad específica sigue pendiente.*

---

### Property 9: Filtrado combinado acumulativo

Para cualquier combinación no vacía de `textoBusqueda`, `filtroZona` y `filtroEstado`, cada elemento de `pedidosFiltrados` debe satisfacer simultáneamente todos los predicados activos. Ningún pedido que incumpla cualquier predicado activo debe aparecer en los resultados.

**Validates: Requirements 4.2, 4.4, 4.5, 5.2, 5.3, 5.4, 5.5**

*Nota: implementada para zona, estado y búsqueda. `filtrosPedido.zona.test.js` comprueba con 100 casos que los tres filtros, en sus 6 órdenes posibles, dan el mismo resultado e igual a la intersección de los tres, y cada zona contra un oráculo independiente. `filtrosPedido.busqueda.test.js` y `filtrosPedido.test.js` cubren la búsqueda y el estado. `usePedidos.zona.test.jsx` comprueba que la vista del hook es siempre `filtrarPedidos` con los filtros vigentes.*

---

### Property 10: Transición de estado pendiente → preparado

Para cualquier pedido con `estado === 'pendiente'`, al ejecutar `marcarPreparado(id)`: (a) el pedido en la lista interna debe tener `estado === 'preparado'`, (b) el servicio debe recibir solo el id del pedido (`marcarPedidoPreparado(id)`, RPC `marcar_pedido_preparado`); el cliente no envía el estado, y (c) el resto de pedidos y el orden no deben cambiar.

**Validates: Requirements 6.2**

*Nota: implementada en `src/hooks/usePedidos.preparado.test.jsx` con 100 iteraciones. Limitación: se verifica en el hook con el servicio simulado. No prueba la RPC ni la base de datos real, que se cubren con `pedidosService.preparado.test.js` y la prueba manual en Supabase.*

---

### Property 11: Acciones disponibles según estado del pedido

Para cualquier pedido con `estado === 'pendiente'`, `PedidoRow` debe mostrar las acciones "marcar preparado" y "editar". Para cualquier pedido con `estado === 'preparado'`, ninguna de esas acciones debe estar presente.

**Validates: Requirements 6.1, 7.1, 7.5**

---

### Property 12: Carga del formulario en modo edición

Para cualquier pedido existente con `estado === 'pendiente'`, al inicializar `PedidoFormPanel` con ese pedido, cada campo debe tener exactamente el valor del pedido original (nombre, teléfono, productos, dirección, zona, importe, forma de pago, observaciones, tipo de entrega).

**Validates: Requirements 7.2**

*Verificada: prueba de propiedad de 100 casos en `PedidoFormPanel.editar.test.jsx`.*

---

### Property 13: Inmutabilidad de metadatos al editar

Para cualquier pedido con datos iniciales D1 editado con datos válidos D2, los campos `id`, `folio`, `fechaHora` y `estado` no deben cambiar. Solo los campos editables de D2 deben reflejarse en el resultado.

**Validates: Requirements 7.4**

*Nota: la inmutabilidad la garantiza `editar_pedido` (solo actualiza los 9 campos editables) y el servicio no envía esos campos. La prueba de propiedad específica sigue pendiente.*

---

### Property 14: Round-trip de serialización desde PostgreSQL

Para cualquier objeto `Pedido` válido P almacenado en PostgreSQL a través de Supabase, la secuencia insertar → leer (mediante `getPedidos`) debe producir un objeto JavaScript equivalente a P en todos sus campos, sin pérdida de datos ni transformaciones de tipo inesperadas: `NULL` de SQL se preserva como `null` en JavaScript, `NUMERIC` como `number`, `TIMESTAMPTZ` como cadena ISO 8601.

**Validates: Requirements 9.6**

---

### Property 15: Carga desde Supabase al inicializar

Para cualquier estado previo de la tabla `pedidos` en Supabase con una lista de pedidos pertenecientes al Negocio del Empleado, al inicializar `usePedidos` con una sesión activa, el estado interno debe ser igual a la lista devuelta por `pedidosService.getPedidos(negocioId)` antes de aplicar cualquier filtro.

**Validates: Requirements 9.2**

---

### Property 16: Aislamiento de datos entre Negocios

Para cualquier Empleado autenticado, todas las consultas y mutaciones sobre `pedidos` y `negocios` verifican la pertenencia mediante `auth.uid()` y la tabla `empleados_negocios`, no mediante metadatos del JWT que el usuario pueda modificar. Un empleado que intente leer, insertar o actualizar pedidos de otro Negocio recibirá un conjunto de filas vacío (SELECT/UPDATE) o una excepción (INSERT vía `crear_pedido`), incluso si manipula el `negocio_id` en la petición HTTP.

**Validates: Requirements 9.1, 9.3**

---

### Property 17: Folio atómico ante concurrencia

Si dos o más Empleados del mismo Negocio llaman a `crear_pedido(negocioId)` de forma simultánea, los valores de folio resultantes deben ser distintos y consecutivos. No puede haber dos pedidos del mismo Negocio con el mismo folio, garantizado por la restricción `UNIQUE (negocio_id, folio)` y por el mecanismo `SELECT ... FOR UPDATE` en la función `crear_pedido`.

**Validates: Requirements 9.5**

---

### Property 18: Filtros preservados al recibir actualización Realtime

Para cualquier estado de filtros activos (`textoBusqueda`, `filtroZona`, `filtroEstado`) en el momento en que llega un evento Realtime (INSERT o UPDATE), los filtros no deben reiniciarse. El nuevo estado de pedidos debe calcularse aplicando los filtros existentes sobre la lista actualizada.

**Validates: Requirements 10.3**

---

### Property 19: Membresías no modificables por el Empleado

Para cualquier Empleado autenticado, no debe existir ninguna política RLS que permita INSERT, UPDATE ni DELETE sobre la tabla `empleados_negocios`. Cualquier intento de modificar la propia membresía o la de otro empleado debe ser rechazado por la base de datos.

**Validates: Requirements 9.3**

---

## Error Handling

### Validación del formulario

Los mensajes de error se muestran junto al campo correspondiente después del primer intento de guardar. El botón "Guardar" se deshabilita cuando hay errores activos y mientras se procesa la petición (`guardando === true`).

| Campo | Mensaje de error |
|---|---|
| Nombre del cliente vacío | "El nombre del cliente es obligatorio." |
| Tipo de entrega no seleccionado | "Selecciona el tipo de entrega." |
| Dirección vacía (solo domicilio) | "La dirección de entrega es obligatoria para pedidos a domicilio." |
| Zona vacía (solo domicilio) | "La zona de entrega es obligatoria para pedidos a domicilio." |
| Productos vacío | "Indica los productos y cantidades del pedido." |
| Forma de pago vacía | "La forma de pago es obligatoria." |
| Importe inválido (no vacío y no > 0) | "El importe debe ser un número mayor que cero, o déjalo en blanco." |

### Errores de red y Supabase

| Situación | Mensaje al usuario | Comportamiento |
|---|---|---|
| Error de red al cargar pedidos (inicialización) | "No se pudieron cargar los pedidos. Verifica tu conexión a internet." | `errorCarga` no nulo; lista vacía; el módulo muestra un banner de error |
| Error de red al guardar o editar | "No se pudo guardar el pedido. Verifica tu conexión e intenta de nuevo." | El formulario permanece abierto con los datos; el estado en memoria no cambia |
| Error de red al marcar preparado | "No se pudo actualizar el estado del pedido. Intenta de nuevo." | El estado del pedido en memoria no cambia |
| Sesión expirada durante el uso | "Tu sesión ha expirado. Por favor inicia sesión de nuevo." | `AuthContext` detecta `SIGNED_OUT`; redirige a `LoginPage` |
| Credenciales incorrectas en login | "Correo o contraseña incorrectos." | El formulario de login muestra el error; no se establece sesión |
| Error RLS / acceso denegado | "No tienes permiso para realizar esta acción." | La acción devuelve `{ ok: false, error: '...' }`; se muestra el mensaje |
| Cuota u otro error de Supabase | "Ocurrió un error inesperado. Intenta de nuevo más tarde." | Mismo comportamiento que error de red al guardar |

### Errores al guardar un pedido (crear_pedido)

`clasificarErrorGuardado` traduce el error de `supabase.rpc('crear_pedido')` a un mensaje propio y a un indicador `incierto`.

| Error | Mensaje de la aplicación | Incierto |
|---|---|---|
| `22023` / `DATOS_INVALIDOS` + fragmento (nombre del cliente, tipo de entrega, dirección, zona, productos, forma de pago, importe) | Mensaje de validación del campo correspondiente | No |
| `22023` sin coincidencia | "Revisa los datos del pedido e intenta de nuevo." | No |
| `ACCESO_DENEGADO` | "No tienes permiso para registrar pedidos en esta carnicería." | No |
| `NO_AUTENTICADO`, `PGRST301`, `PGRST303`, 401 | "Tu sesión ha expirado. Por favor inicia sesión de nuevo." | No |
| `42501` sin prefijo, 403 | "No tienes permiso para realizar esta acción." | No |
| `PGRST202`, `PGRST106`, `P0002`, `NEGOCIO_NO_ENCONTRADO`, 404 | Mensaje de configuración incompleta del servidor | No |
| `23505` | "No se pudo asignar el folio. Intenta de nuevo." | No |
| `23514`, `23502` | "Revisa los datos del pedido e intenta de nuevo." | No |
| Fallo de red | "No se pudo confirmar el guardado por un problema de conexión. Revisa la lista de pedidos antes de volver a intentarlo." | Sí |
| 5xx sin código | "El servidor no confirmó el registro del pedido. Revisa la lista de pedidos antes de volver a intentarlo." | Sí |
| Cualquier otro | "Ocurrió un error inesperado al guardar el pedido." | No |

Reglas:
- El texto del servidor nunca se muestra; el fragmento del mensaje solo se usa para elegir el mensaje propio.
- Cuando el resultado es incierto, `usePedidos` recarga la lista para que el empleado compruebe si el pedido se guardó antes de reintentar.

### Errores al editar un pedido (editar_pedido)

`clasificarErrorEdicion` traduce el error de `supabase.rpc('editar_pedido')` a un mensaje de `MENSAJES_EDICION`, un indicador `incierto` y un indicador `desactualizado` (la lista local ya no refleja el servidor).

| Error | Mensaje de la aplicación | Efecto |
|---|---|---|
| `CF001` / `PEDIDO_NO_ENCONTRADO` / `22P02` (id inválido) | "Este pedido ya no está disponible. Revisa la lista de pedidos." | `desactualizado`; recarga la lista |
| `CF002` / `PEDIDO_NO_EDITABLE` | "Este pedido ya no está pendiente y no se puede editar." | `desactualizado`; recarga la lista |
| `22023` / `DATOS_INVALIDOS` + fragmento | Mensaje de validación del formulario; "decimales" usa el mensaje de formato del importe | Sin recarga |
| `22023` sin coincidencia | "Revisa los datos del pedido e intenta de nuevo." | Sin recarga |
| `ACCESO_DENEGADO` | "No tienes permiso para modificar pedidos de esta carnicería." | Sin recarga |
| Sesión, permiso y configuración | Mismos mensajes que en la consulta y la creación | Sin recarga |
| Fallo de red | "No se pudo confirmar si los cambios se guardaron por un problema de conexión. Revisa el pedido antes de volver a intentarlo." | `incierto`; recarga la lista |
| 5xx sin código | "El servidor no confirmó los cambios del pedido. Revisa el pedido antes de volver a intentarlo." | `incierto`; recarga la lista |
| `23505` u otro error | "Ocurrió un error inesperado al guardar los cambios del pedido." | Sin recarga |

Reglas:
- El texto del servidor nunca se muestra; una prueba de propiedad de 200 casos lo comprueba.
- En la página, ante cualquier error el panel sigue abierto con lo que el empleado había escrito.

### Errores de Realtime

El estado `desconectado` en `usePedidos` no interrumpe el trabajo: el Empleado puede seguir creando y editando pedidos. El banner de desconexión informa que la vista podría no estar actualizada hasta que la conexión se restablezca.

`desconectado` combina el canal de Realtime y la señal del navegador (`navigator.onLine`, eventos `offline` y `online`): el aviso aparece de inmediato cuando el navegador pierde la red, sin esperar al latido. Mientras no hay red no se hacen consultas ni reintentos; un fallo de una consulta en vuelo sin red no consume reintentos ni muestra el error final. Al volver la red se resincroniza, y la conexión solo se da por recuperada con el canal conectado y la resincronización correcta. Ver "Detección complementaria por el navegador". Limitación: `navigator.onLine === true` no garantiza Internet; el latido del canal sigue cubriendo ese caso.

Cuando las resincronizaciones fallan y se agotan los reintentos, `errorResincronizacion` muestra una alerta con "Reintentar" encima de la lista, que se conserva. "Reintentar" llama a `reintentarResincronizacion()` (nueva resincronización inmediata, sin `cargando`, con un ciclo nuevo de reintentos) y no a `recargar()`, que sí activaría `cargando` y sustituiría la lista por "Cargando pedidos…". El botón desaparece al empezar, así que el foco pasa al título.

### Estado vacío sin errores

- Sin filtros activos y sin pedidos: *"No hay pedidos registrados."* La tabla no muestra acciones todavía.
- Cuenta sin carnicería asociada (`sinNegocio`): *"Tu cuenta no está asociada a ninguna carnicería. Contacta al administrador para obtener acceso."*
- Error de carga (`errorCarga`): se muestra el mensaje con un botón "Reintentar" que llama a `recargar()`.
- Con filtros activos que no producen resultados (pendiente con los filtros): *"Ningún pedido coincide con los filtros aplicados."*

### Traducción automática del navegador

**Incidencia:** en Chrome con la traducción automática activa, al cambiar el filtro de estado aparecía `NotFoundError` en `FiltroEstado.jsx:54`. Sin traducción, en incógnito, en Edge y en Opera GX funcionaba.

**Causa probable:** el traductor sustituye los nodos de texto por elementos `<font>`. React conserva la referencia al nodo de texto original (issue 11538 de React). Al insertar o quitar el `✓` condicional junto al texto suelto de la etiqueta, llama a `insertBefore` o `removeChild` con un nodo que ya no es hijo de la `<label>`. La prueba nueva reproduce el mismo `NotFoundError` en jsdom.

**Solución:**
- `index.html`: `<html lang="es" translate="no">`, `<meta name="google" content="notranslate" />` y título `CarniFlow`. La interfaz está en español, y el `lang="en"` anterior provocaba que el navegador ofreciera traducirla.
- `FiltroEstado`: la etiqueta va en un `<span>` propio, de modo que el `✓` condicional ya no es hermano de un nodo de texto suelto.

**Limitaciones:**
- No protege contra cualquier modificación externa del DOM (extensiones, traductores que ignoren `translate="no"`).
- Los botones con texto alternante podrían mostrar texto desactualizado si una página se traduce a la fuerza.
- Quien quiera traducir la aplicación con el navegador ya no podrá.
- La lectura con voz en español con NVDA queda para la etapa de accesibilidad. Safari también queda pendiente.
- En Opera GX no se confirmó la disponibilidad de un traductor integrado: solo se comprobó que los filtros funcionaron sin errores, no que se bloqueara un traductor.

**Resultados de la validación manual (checkpoint 14).** Confirmados por la usuaria: 3/3 pruebas, 27/27 comprobaciones. Los filtros funcionan con ratón y teclado, conservan su indicador de selección, sin pantallas en blanco ni errores de consola. No se reprodujo la incidencia original de Chrome en las condiciones probadas.

| Navegador | Comprobaciones |
|---|---|
| Chrome normal | 9/9 |
| Microsoft Edge | 9/9 |
| Opera GX | 9/9 |
| **Total** | **27/27** |

---

### Desbordamiento horizontal en móvil (checkpoint 14, bloque D)

- Causa: el <span className="sr-only">Sin acciones disponibles</span> de PedidoRow (pedidos preparados) es position: absolute y el contenedor overflow-x-auto de PedidosTable no estaba posicionado, por lo que el span escapaba del recorte y ensanchaba la página.
- Mediciones de la usuaria (Chrome, 390 × 844): filtro Preparados, clientWidth 390 y scrollWidth 649 (259 px de desbordamiento); filtro Pendientes, 390 y 390. Consecuencias observadas: contenido en la mitad izquierda a 390, 360 y 320 px, y probable corte del panel "Nuevo pedido" a 320 px.
- Corrección: relative en el contenedor de la tabla (PedidosTable.jsx), sin tocar los sr-only.
- Regresión manual tras la corrección (confirmada por la usuaria; son repeticiones de comprobaciones del bloque D y no se suman al total): R1 lista a 390, 360 y 320 px: 9/9, con anchos de página iguales a 320, 360 y 390 px y acciones de la tabla accesibles; R2 formulario a 320 × 640, 360 × 800 y 1366 × 768: 6/6 (campos completos, botones visibles y funcionales, validación legible, desplazamiento vertical correcto, sin espacio blanco excesivo); R3 escritorio a 1366 × 768, 1280 × 800 y 1024 × 768: 6/6, sin desbordamiento horizontal; R4: 6/6 (D3 tablet; D6 comprobación 15; D7 comprobación 16; D8 comprobaciones 17, 18 y 19). Total de la regresión: 27/27.
- Conclusión: la corrección con `relative` fue suficiente; no se necesita `flex-wrap` ni modificar `PedidoFormPanel.jsx`.
- Limitaciones (previas a la validación): jsdom no mide geometría, por eso la prueba es estructural (el contenedor tiene relative y overflow-x-auto, y el texto sr-only sigue en la tabla); la validación manual del bloque D quedó completada (ver arriba); el pie del formulario a 320 px no se cortó, por lo que no se usó `flex-wrap`. Observación sin corregir: max-w-xs no limita el ancho de las celdas de tabla en la columna Productos.

### Revisión manual de diseño responsivo (checkpoint 14, bloque D)

Confirmada por la usuaria: 19/19 comprobaciones principales aprobadas (D1–D8). La regresión del desbordamiento horizontal (R1–R4, 27/27) se cuenta aparte.

Limitaciones:

- Pruebas responsivas por emulación en Chrome, no en dispositivos físicos.
- En la regresión D6 no se confirmaron individualmente los avisos remotos y de confirmación.
- Posible inestabilidad de `PedidosPage.zona.test.jsx` (un fallo aislado `norte (sin pedidos)` frente a `Norte (sin pedidos)`, no reproducido).
- `max-w-xs` no limita el ancho de la columna Productos.
- No se declara conformidad WCAG completa.
- NVDA, Safari y el aislamiento real entre negocios siguen pendientes; el aislamiento es obligatorio antes del despliegue.
- Se conservan todos los riesgos técnicos ya documentados.

### Resumen del checkpoint 14

| Bloque | Comprobaciones |
|---|---|
| A (cierre de sesión local) | 7/7 |
| B (cierre sin red) | 7/7 |
| Detección de conectividad | 63/63 |
| Prevención de traducción | 27/27 |
| C (estilos) | 16/16 |
| D (diseño responsivo) | 19/19 |
| **Total (comprobaciones distintas)** | **139/139** |

Regresión adicional del bloque D (repeticiones, no sumadas): 27/27. Automatizadas: 1031/1031 pruebas en 43 archivos, lint sin errores ni avisos, build sin errores.

## Testing Strategy

El enfoque combina **pruebas de ejemplo** para comportamientos concretos de UI e integración, con **pruebas basadas en propiedades** (PBT) para las invariantes de lógica pura donde los generadores de datos aportan cobertura que los ejemplos no pueden dar de forma práctica. Las pruebas no usan red: los mocks se hacen con `vi.mock` sobre módulos propios (`./supabaseClient.js`, `./pedidosService.js`, `./useAuth.js`).

### Herramientas

```json
// versiones reales
"vitest": "5.1.0",
"@vitest/coverage-v8": "5.1.0",
"fast-check": "^3.23.2",
"@testing-library/react": "^16.3.0",
"jsdom": "^26.1.0",
"@supabase/supabase-js": "2.119.0"
```

Existe además una prueba de propiedad (200 casos) que comprueba que `clasificarErrorGuardado` siempre devuelve un mensaje definido por la aplicación, nunca el texto del servidor.

```js
// vitest.config.js (existente, verificado)
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
  },
})
```

### Mock de Supabase

Esquema ilustrativo; en el código real cada archivo de prueba usa `vi.mock` sobre el módulo propio que corresponde.

```js
// ejemplo ilustrativo
import { vi } from 'vitest'

export const mockSupabase = {
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  single: vi.fn(),
  rpc: vi.fn(),
  channel: vi.fn().mockReturnThis(),
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn(),
  removeChannel: vi.fn(),
  auth: {
    getSession: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
  },
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => mockSupabase),
}))
```

### Pruebas de autenticación (ejemplo)

| Caso de prueba | Módulo |
|---|---|
| Login con credenciales válidas establece sesión y renderiza PedidosPage | `AuthContext` |
| Login con credenciales inválidas muestra mensaje de error y no establece sesión | `LoginPage` |
| Al montar, si hay sesión persistida, no muestra LoginPage | `AuthContext` |
| Cerrar sesión limpia `empleado` y renderiza LoginPage | `AuthContext` |
| Usuario sin sesión que accede directamente ve LoginPage | `App` |
| Sesión expirada durante el uso redirige a LoginPage con mensaje | `AuthContext` |

### Pruebas de carga y CRUD (ejemplo)

| Caso de prueba | Módulo |
|---|---|
| Carga inicial llama a `getPedidos(negocioId)` y popula el estado | `usePedidos` + mock |
| Error de red en carga inicial expone `errorCarga` no nulo, lista vacía | `usePedidos` + mock |
| Guardar con todos los campos válidos crea el pedido (llama a `createPedido`) | `usePedidos` + mock |
| Guardar con nombre vacío muestra error y no llama a `createPedido` | Lógica de validación |
| Guardar con importe `0` muestra error; importe vacío guarda con `null` | Lógica de validación |
| Guardar con tipo "domicilio" sin dirección muestra error | Lógica de validación |
| Guardar con tipo "tienda" sin dirección no muestra error | Lógica de validación |
| Error de red al guardar devuelve `{ ok: false }` y no cierra el formulario | `usePedidos` + mock |
| Editar pedido pendiente actualiza campos editables, preserva id/folio/fechaHora | `usePedidos` + mock |
| Marcar preparado cambia estado a `preparado` en la lista interna | `usePedidos` + mock |
| Recargar la app con sesión activa carga pedidos desde Supabase | `usePedidos` + mock |
| Pedido preparado no muestra botones de editar ni de marcar preparado | `PedidoRow` |
| Abrir formulario de edición carga los datos del pedido en los campos | `PedidoFormPanel` |
| Después de primer intento fallido, corregir nombre elimina solo ese error | `PedidoFormPanel` |
| Lista vacía sin filtros muestra "No hay pedidos registrados" | `PedidosTable` |
| Lista vacía con filtros muestra "Ningún pedido coincide" | `PedidosTable` |
| Búsqueda "ana" filtra pedidos cuyo nombre contiene "ana" (case-insensitive) | `usePedidos` |
| Búsqueda activa + filtro de estado devuelven solo pedidos que cumplen ambos | `usePedidos` |

### Pruebas de Realtime (ejemplo)

**Servicio (hecho):** `suscribirPedidos` está cubierta por `pedidosService.realtime.test.js` (43 pruebas): `negocioId` inválido, canal y filtros, eventos y validación de filas, estados del canal incluida la reconexión, cancelación idempotente y errores de limpieza, errores al crear el canal, y una propiedad de 100 casos (solo se entregan filas válidas del negocio, convertidas y en orden). Las pruebas de mutación confirmaron que se detecta quitar la comprobación posterior a la cancelación, quitar la comprobación de `negocio_id`, usar un nombre de canal fijo y quitar la idempotencia de `cancelar`.

**Hook (pendiente, tarea 6.5):** las filas siguientes se probarán con un mock de `suscribirPedidos`.

| Caso de prueba | Módulo | Estado |
|---|---|---|
| Recibir evento INSERT agrega el pedido a la lista sin reiniciar filtros | `usePedidos` + mock del servicio | Pendiente |
| Recibir evento UPDATE reemplaza el pedido en la lista sin reiniciar filtros | `usePedidos` + mock del servicio | Pendiente |
| `onEstado` con `desconectado` activa `desconectado === true` | `usePedidos` | Pendiente |
| `onEstado` con `conectado` tras una reconexión activa `desconectado === false` y resincroniza | `usePedidos` | Pendiente |
| Al desmontar `usePedidos`, se llama a `cancelar()` | `usePedidos` | Pendiente |

### Pruebas basadas en propiedades (PBT)

Las pruebas PBT se aplican a lógica pura donde los generadores aportan cobertura que los ejemplos no pueden dar. Se configuran con mínimo 100 iteraciones (`fc.configureGlobal({ numRuns: 100 })`). Las llamadas a Supabase se mockean para mantener las pruebas deterministas y rápidas.

| Propiedad | Módulo | Tag de referencia |
|---|---|---|
| Visibilidad condicional de campos por tipo de entrega | `PedidoFormPanel` | Feature: gestion-de-pedidos, Property 1 |
| Folio único e incremental para N creaciones arbitrarias | `pedidosService` (mock) | Feature: gestion-de-pedidos, Property 2 |
| Incorporación inmediata al estado tras guardar | `usePedidos` (mock) | Feature: gestion-de-pedidos, Property 3 |
| Datos inválidos nunca llegan al servicio | Lógica de validación | Feature: gestion-de-pedidos, Property 4 |
| Botón deshabilitado con errores activos | `PedidoFormPanel` | Feature: gestion-de-pedidos, Property 5 |
| Rechazo de importes no válidos para valores arbitrarios | Función de validación pura | Feature: gestion-de-pedidos, Property 6 |
| Ordenamiento más reciente primero para timestamps arbitrarios | Función de filtrado pura | Feature: gestion-de-pedidos, Property 7 |
| Mensaje informativo para cualquier lista filtrada vacía | `PedidosTable` | Feature: gestion-de-pedidos, Property 8 |
| Filtrado combinado acumulativo para combinaciones arbitrarias | Función de filtrado pura | Feature: gestion-de-pedidos, Property 9 |
| Transición pendiente → preparado en estado interno | `usePedidos` (mock) | Feature: gestion-de-pedidos, Property 10 |
| Acciones disponibles según estado del pedido | `PedidoRow` | Feature: gestion-de-pedidos, Property 11 |
| Carga del formulario en modo edición | `PedidoFormPanel` | Feature: gestion-de-pedidos, Property 12 |
| Inmutabilidad de metadatos al editar | `usePedidos` (mock) | Feature: gestion-de-pedidos, Property 13 |
| Round-trip de serialización desde PostgreSQL | `pedidosService` (mock) | Feature: gestion-de-pedidos, Property 14 |
| Carga desde Supabase al inicializar | `usePedidos` (mock) | Feature: gestion-de-pedidos, Property 15 |
| Filtros preservados al recibir actualización Realtime | `usePedidos` (mock de canal) | Feature: gestion-de-pedidos, Property 18 |

**Estado de verificación:** 1031 pruebas automáticas aprobadas en 43 archivos; `npm run lint` sin errores ni avisos; `npm run build` sin errores. Pruebas reales en Supabase: creación y edición del pedido #0001, y marcado del pedido de prueba #0002 (ver "Marcar preparado").

Pruebas de edición: `pedidosService.editar.test.js`, `usePedidos.editar.test.jsx` (incluye una propiedad de 100 casos: solo cambia el pedido editado y se conserva el orden), `validacionPedido.edicion.test.js`, `PedidoFormPanel.editar.test.jsx`, `PedidoFormPanel.integracion.test.jsx` y `PedidosPage.editar.test.jsx`. Se usaron pruebas de mutación para confirmar que las pruebas detectan la pérdida de las protecciones de sesión, duplicados y foco.

Pruebas de marcar preparado: `pedidosService.preparado.test.js` (37), `usePedidos.preparado.test.jsx` (27, incluye la Propiedad 10), `PedidosPage.preparado.test.jsx` (23) y `PedidosPage.preparado.foco.test.jsx` (19, foco y accesibilidad del mensaje de éxito). Las pruebas de mutación confirmaron que se detecta la pérdida de: la comprobación de sesión y el candado en el hook; el bloqueo de doble clic, la regla de no quitar el foco y la exigencia de confirmar en la página. La referencia `montado` de la página no tiene una prueba que la distinga, porque el remontaje por usuario ya cubre ese caso. Es una segunda capa de defensa. La cobertura del foco es automática (jsdom); el anuncio en lectores de pantalla y el orden real de tabulación requieren comprobación manual (ver "Marcar preparado").

Pruebas del filtro por estado (156 en total): `filtrosPedido.test.js` (58), `usePedidos.filtro.test.jsx` (37), `usePedidos.filtro.sesion.test.jsx` (12, cambia de identidad con el hook montado), `PedidosPage.filtro.test.jsx` (26), `PedidosPage.filtro.casos.test.jsx` (7) y `PedidosPage.filtro.ajustes.test.jsx` (16). Las pruebas de mutación confirmaron que se detecta la pérdida de: la validación de valores, la dependencia de `useMemo`, la búsqueda en la lista completa, el reinicio por usuario, la tabla con la vista filtrada, el cierre de la confirmación al cambiar de filtro, el aviso de creación y su retirada, la protección de foco de `PedidoRow`, la ocultación del filtro con error de carga, la conservación del estado de marcado y el foco al cerrar confirmaciones con el filtro.

Pruebas de la búsqueda (217 en total): `filtrosPedido.busqueda.test.js` (128: normalización, Unicode, folios, palabras, inmutabilidad y propiedades contra un oráculo), `usePedidos.busqueda.test.jsx` (40, con identidad cambiada con el hook montado y una propiedad de 100 casos), `PedidosPage.busqueda.test.jsx` (36) y `formatoPedido.busqueda.test.js` (13). Las pruebas de mutación confirmaron que se detecta la pérdida de: la ñ distinta, el folio exacto, el requisito de todas las palabras, la misma referencia con consulta vacía, `limitarConsulta` en el hook, la dependencia de `useMemo`, el vínculo con el usuario y su limpieza, el cierre de la confirmación al escribir, la visibilidad durante recargas, el anuncio sin 0 ni repetición, el foco al limpiar y el aviso de pedido oculto por la búsqueda. Una prueba aprobada del filtro se ajustó por la decisión I (el filtro ya no se oculta durante las recargas).

Pruebas del filtro por zona (81 en total): `filtrosPedido.zona.test.js` (45: claves, variantes, ñ, Tienda frente a la zona "Tienda", zona vacía, etiqueta del más reciente, orden, zona desaparecida y propiedades con oráculo), `usePedidos.zona.test.jsx` (24, con identidad cambiada con el hook montado y una propiedad de 100 casos) y `PedidosPage.zona.test.jsx` (12). `PedidosPage.test.jsx` se ajustó: su mock incluye las claves de zona y el único selector esperado es el de zona. Las pruebas de mutación confirmaron que se detecta la pérdida de: la normalización de la clave, la clave propia de Tienda, la etiqueta del pedido más reciente, la validación de `setFiltroZona`, el vínculo con el usuario y su limpieza, el cierre de la confirmación al cambiar la zona, el mensaje genérico con zona activa y el aviso de pedido oculto por la zona.

**Verificación manual del filtro por estado:**

- Confirmado por la usuaria en el navegador: Todos, Pendientes y Preparados filtran correctamente; las flechas del teclado cambian de filtro; el foco es visible.
- PENDIENTE: en Safari, con una confirmación de "Marcar preparado" abierta, hacer clic en un filtro debe dejar el foco en la opción elegida (cubierto por pruebas automáticas que reproducen el caso, no verificado en Safari).
- PENDIENTE: con NVDA y Chrome, qué se anuncia al cambiar de filtro, al aparecer el mensaje de lista vacía (se inserta con `role="status"` ya con texto) y al retirarse el aviso, y si hay anuncios dobles al marcar el último pendiente con "Pendientes" activo.
- No confirmado explícitamente: que Tab entre al grupo una sola vez, la selección con Espacio y el contraste de la opción seleccionada.

**Verificación manual de la búsqueda:**

- Confirmado por la usuaria en el navegador: búsqueda por nombre y por folio; combinación con Todos, Pendientes y Preparados; botón "Limpiar búsqueda"; Escape limpia el campo; Tab llega a "Limpiar búsqueda" y Enter limpia y devuelve el foco al campo.
- PENDIENTE: lectores de pantalla (NVDA con Chrome). Hay que comprobar el anuncio del número de resultados, el mensaje con 0 resultados (insertado con `role="status"`, que algunos lectores podrían no anunciar) y los avisos de pedido oculto.
- PENDIENTE: Safari (Escape, botón nativo oculto y foco).
- No verificado: escritura con composición de caracteres (IME o acentos compuestos).

**Verificación manual del filtro por zona:**

- Confirmado por la usuaria en el navegador: el selector aparece y filtra correctamente; "Todas las zonas" recupera los pedidos; la navegación con flechas funciona y el foco es visible.
- PENDIENTE: lectores de pantalla (NVDA con Chrome): nombre del selector, opciones y anuncio de resultados al cambiar la zona.
- PENDIENTE: Safari.
- PENDIENTE: zona desaparecida en el navegador (opción "(sin pedidos)" tras editar el único pedido de una zona). Está cubierta por pruebas automáticas.
- Observación: en la columna Zona de la tabla, un pedido para recoger en tienda y uno con la zona escrita "Tienda" muestran ambos "Tienda"; en el selector sí se distinguen. No se cambió.

Las Propiedades 16 (aislamiento RLS) y 17 (folio atómico ante concurrencia) requieren verificación de infraestructura real y no son candidatas a PBT; se cubren con pruebas de integración contra un proyecto Supabase de pruebas con las políticas RLS activas.

---

## Limitaciones conocidas y pendientes

- Se cargan todos los pedidos del negocio, sin filtrar por día ni paginar (límite aproximado de 1000 filas de PostgREST). La lista muestra solo la hora.
- "Marcar preparado" necesita su propia RPC segura (`marcar_pedido_preparado`): la migración 003 revocó todo UPDATE directo, incluido `estado`. Propuesta: sin recibir `negocio_id`, bloquear el pedido dentro del negocio del empleado, errores CF001/CF002 y único cambio `estado = 'preparado'`.
- Numeración de migraciones: 001, 002, 003, 004 (Realtime) y 005 (`marcar_pedido_preparado`) ejecutadas. La migración de reproducibilidad de privilegios (requisito 9.7) y el endurecimiento de `crear_pedido` usarán los siguientes números libres. Nunca se editan migraciones ya ejecutadas.
- `crear_pedido` (002) es menos estricta que `editar_pedido`: no limita la forma de pago a las 3 opciones ni el máximo y los decimales del importe, y acepta Infinity. El frontend lo valida, pero una llamada directa a la RPC no.
- Ediciones simultáneas: gana la última, porque no hay `actualizado_en`.
- Corregido con evidencia (diagnósticos de la tarea 2.3): en la base real `anon` no tiene privilegios de tabla ni SELECT por columna sobre `pedidos`, y la ACL de `negocio_del_empleado()` solo permite EXECUTE a `postgres` y `authenticated` (no a `anon`, PUBLIC ni `service_role`). Las políticas de INSERT y SELECT de `pedidos` siguen definidas para `public`; sin privilegios de tabla, `anon` no puede usarlas. Pendiente de endurecimiento: `negocio_del_empleado()` usa `search_path = public, pg_temp` en lugar de `''`. El riesgo es bajo porque nadie tiene CREATE en `public`.
- Mientras la lista se recarga con el panel de edición abierto, la tabla se oculta detrás del panel; no hay pruebas visuales de esto.
- `crearPedido` devuelve `ok: true` si la sesión cambia mientras guarda (ver la sección del hook).
- El repositorio no reproduce exactamente la base real (requisito 9.7): en 001 el `GRANT SELECT` sobre `pedidos` queda anulado por un `REVOKE` posterior (corregido a mano en Supabase), y 001 no revoca `TRUNCATE`/`TRIGGER`/`REFERENCES` ni el `EXECUTE` de `anon`/`service_role` sobre `negocio_del_empleado`. Se resolverá con una migración nueva, no editando 001. La base real ya fue verificada (tarea 2.3), pero la reproducibilidad desde el repositorio sigue pendiente.
- `src/components/auth/SesionIniciada.jsx` ya no se usa.
- Al implementar Realtime, descartar el INSERT duplicado del pedido recién creado comparando por `id`.
