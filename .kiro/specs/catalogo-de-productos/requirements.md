# Requirements Document

## Introduction

Este documento describe los requisitos del módulo **Catálogo de Productos y Precios** de CarniFlow, aplicación web desktop-first para carnicerías de México. El módulo permite registrar, consultar, editar, buscar, desactivar y reactivar los productos de cada Negocio, organizarlos en categorías, venderlos por kilogramo, pieza o paquete, mantener su precio vigente en pesos mexicanos (MXN) y conservar el historial de cambios de precio. Es una spec independiente de `gestion-de-pedidos`: no modifica el módulo de pedidos ni sus datos.

El módulo introduce por primera vez la distinción entre **Administrador** y **Empleado**. Solo el Administrador gestiona productos, categorías y precios; el Empleado consulta el catálogo de su Negocio. Todos los permisos se verifican en el backend (RLS y funciones SQL `SECURITY DEFINER`), nunca solo en la interfaz, y el Negocio y el rol se obtienen siempre de la Membresía del usuario autenticado, nunca de datos enviados por el cliente. Las escrituras siguen el patrón del módulo anterior: el navegador no tiene `INSERT`, `UPDATE` ni `DELETE` directo sobre las tablas del catálogo.

El diseño deja al producto identificado por un identificador estable y al historial de precios inmutable, para integrar después inventario, pedidos, ventas y WhatsApp, sin implementar ninguna de esas integraciones en este módulo.

La interfaz opera en español y usa la identidad visual vigente de CarniFlow (rojo #A82D32, crema #F7F3ED, carbón #242424 y verde #39775A).

### Decisiones de la usuaria

La usuaria confirmó los valores siguientes, que sustituyen a los supuestos iniciales. Cada uno está marcado en el texto como **(Decisión S#)**:

- **S1** (aceptado): El rol se guarda en la Membresía (columna `rol` de `empleados_negocios` con valores `administrador` y `empleado`). Las Membresías existentes conservan sus permisos actuales de Pedidos y reciben el Rol `empleado`. El primer Administrador de cada Negocio se asigna mediante SQL administrativo expresamente autorizado, nunca desde el navegador. El Rol no altera los permisos del módulo Pedidos: Administradores y Empleados mantienen exactamente las capacidades actuales de Pedidos (Requisito 13.7).
- **S2** (aceptado): Las Categorías son opcionales, propias de cada Negocio y administrables por el Administrador (crear y renombrar), sin borrado físico.
- **S3** (modificado): El nombre normalizado del Producto es único entre los Productos activos del mismo Negocio (sin distinguir mayúsculas, tildes ni espacios redundantes; la letra ñ es distinta de la n). El nombre de un Producto inactivo se puede reutilizar creando otro Producto con UUID distinto. Al reactivar un Producto cuyo nombre normalizado coincide con el de otro Producto activo, la operación se rechaza con un Código_Error de conflicto de nombre al reactivar. La unicidad al editar el nombre se verifica solo contra Productos activos: editar un Producto inactivo a un nombre que choca con un activo se permite mientras siga inactivo, y la reactivación lo bloquea (Requisitos 3.8, 11.4, 11.13, 12.13 y 16.11).
- **S4** (modificado): El Precio_Vigente es `NUMERIC(10,2)` por Unidad_Venta, con máximo 9,999,999.99 MXN. Se rechazan los valores negativos, no finitos (`NaN`, `Infinity`), no numéricos y con más de 2 decimales, sin redondeo implícito, y la validación se hace sobre el texto antes de cualquier conversión que pudiera redondear. Los Productos activos deben tener precio mayor que 0.00; el precio 0.00 solo se permite en Productos inactivos. El alta (que crea el Producto activo) exige precio mayor que 0.00, y reactivar un Producto con precio 0.00 se rechaza con un Código_Error de precio inválido para Producto activo. La restricción de integridad debe garantizar `estado = 'inactivo' OR precio_vigente > 0` (Requisitos 3.6, 8.2, 8.10, 9.7 y 12.14).
- **S5** (aceptado): El Paquete no tiene contenido ni peso estructurado; el Administrador puede describirlo en el campo de descripción de texto libre.
- **S6** (aceptado): Los Empleados ven únicamente Productos activos; los Administradores ven Productos activos e inactivos de su Negocio.
- **S7** (aceptado): El Historial_Precios es inmutable, el motivo del cambio es opcional (máximo 200 caracteres) y solo el Administrador lo consulta. El alta registra el precio inicial, y los cambios sin diferencia de precio no generan Registro_Precio (Requisito 9.6).
- **S8** (modificado): El Producto tiene un SKU (código interno) opcional, único por Negocio cuando existe, incluidos los Productos inactivos, comparado sin distinguir mayúsculas y sin espacios exteriores. Formato supuesto: 1 a 40 caracteres, solo letras ASCII, dígitos, guion y guion bajo. El Administrador lo asigna, cambia o quita con `editar_producto`. Se incluye en la búsqueda y se muestra en la lista. No hay generación automática, códigos de barras ni lectores (Requisito 19).
- **S9** (aceptado): La Unidad_Venta no se puede cambiar después del alta; para corregirla se desactiva el Producto y se crea otro.
- **S10** (aceptado): El catálogo no usa sincronización en tiempo real; se recarga al abrir el módulo, tras cada operación propia y mediante la acción manual "Actualizar" de la Pantalla_Catálogo (Requisito 4.11).

#### Decisiones adicionales

- Moneda: MXN, única moneda del Catálogo.
- Fechas: se almacenan con zona horaria (`TIMESTAMPTZ`) y se presentan en la zona horaria del navegador con el formato `DD/MM/AAAA HH:mm` (Requisito 10.11).
- Endurecimiento de `negocio_del_empleado`: forma parte del alcance de este módulo (Requisito 18.6).
- Las funciones existentes no se asumen seguras por usar `SECURITY DEFINER`: se revisan contra la Base_Datos real antes del despliegue (Requisito 18.7).
- La verificación real del aislamiento se hace con usuarios de prueba de al menos dos Negocios de prueba (Requisitos 18.2 y 18.3).

#### Decisiones aceptadas provisionalmente

- La carga del Catálogo se considera fallida si no responde en 15 segundos (Requisito 4.8).
- La operación de cambio de estado se considera no confirmada si no responde en 10 segundos (Requisito 12.12).
- La navegación entre módulos y el traslado del foco a un panel se completan en un máximo de 300 ms (Requisitos 14.2 y 15.5).
- El filtrado de la lista se completa en un máximo de 300 ms para un Catálogo de hasta 500 Productos (Requisito 5.2).
- La fecha y hora del Panel_Historial usan el formato `DD/MM/AAAA HH:mm` (Requisito 10.3).
- Si el usuario que hizo un cambio de precio ya no existe, el Panel_Historial muestra "Usuario no disponible" (Requisito 10.3).
- La captura del precio en los formularios acepta solo punto decimal y no admite separador de miles; el formato de visualización sí usa coma de miles (Requisito 8.7).

## Glossary

- **Sistema**: Aplicación CarniFlow en su conjunto (interfaz web y backend en Supabase).
- **Catálogo**: Conjunto de Productos y Categorías de un Negocio, mostrado en el módulo Catálogo de Productos y Precios.
- **Pantalla_Catálogo**: Componente de interfaz que muestra la lista de Productos con búsqueda, filtros y acciones de gestión.
- **Formulario_Producto**: Componente de interfaz que el Administrador usa para registrar o editar un Producto.
- **Formulario_Precio**: Componente de interfaz que el Administrador usa para cambiar el Precio_Vigente de un Producto.
- **Gestor_Categorías**: Componente de interfaz que el Administrador usa para crear y renombrar Categorías.
- **Panel_Historial**: Componente de interfaz que muestra el Historial_Precios de un Producto al Administrador.
- **Navegación**: Control de interfaz que permite cambiar entre los módulos Pedidos y Catálogo sin cerrar la Sesión.
- **Base_Datos**: Mecanismo de persistencia basado en PostgreSQL gestionado por Supabase, accesible mediante la API de Supabase.
- **Supabase**: Plataforma backend-as-a-service que provee PostgreSQL, autenticación y RLS.
- **RLS**: Row Level Security, políticas de seguridad aplicadas directamente en PostgreSQL que restringen qué filas puede leer o modificar cada usuario autenticado.
- **Negocio**: Carnicería registrada en CarniFlow. Los datos de un Negocio no son visibles ni modificables por usuarios de otro Negocio.
- **Empleado**: Usuario autenticado cuya Membresía tiene el Rol `empleado`. Consulta el Catálogo de su Negocio.
- **Administrador**: Usuario autenticado cuya Membresía tiene el Rol `administrador`. Gestiona Productos, Categorías y precios de su Negocio y también tiene las capacidades de consulta del Empleado.
- **Usuario**: Término común para Empleado y Administrador.
- **Sesión**: Estado de autenticación activo de un Usuario, establecido con Supabase Auth.
- **Membresía**: Registro en la tabla `empleados_negocios` que asocia un usuario de Supabase Auth con un Negocio y, con este módulo, con un Rol. Es la única fuente de verdad del Negocio y del Rol del Usuario. Ningún Usuario puede crear, modificar ni eliminar su propia Membresía.
- **Rol**: Valor de la Membresía que determina los permisos del Usuario. Los únicos valores válidos son `administrador` y `empleado`.
- **Producto**: Artículo vendible del Catálogo de un Negocio, identificado por un identificador estable único (UUID), con nombre, Unidad_Venta, Precio_Vigente, Categoría opcional, descripción opcional, SKU opcional y Estado_Producto. Tiene además como atributos la fecha de creación, el usuario creador y la fecha de última modificación.
- **Estado_Producto**: Indica si el Producto está `activo` o `inactivo`. Solo los Productos activos se muestran a los Empleados.
- **Categoría**: Agrupación de Productos definida por el Administrador, con nombre único dentro del Negocio.
- **Unidad_Venta**: Unidad en la que se vende un Producto. Los únicos valores válidos son `kilogramo`, `pieza` y `paquete`.
- **Precio_Vigente**: Importe en MXN, por Unidad_Venta, con el que se vende actualmente un Producto. Se almacena como `NUMERIC(10,2)`.
- **Historial_Precios**: Conjunto inmutable de Registros_Precio de un Producto.
- **Registro_Precio**: Entrada del Historial_Precios con el Producto, el Negocio, el usuario que hizo el cambio, la fecha y hora, el precio anterior (nulo en el alta), el precio nuevo y el motivo opcional.
- **MXN**: Peso mexicano, única moneda del Catálogo.
- **Código_Error**: Código de error propio de las funciones SQL del Catálogo (serie `CF`, por ejemplo `CF101`), que el frontend traduce a un mensaje en español.
- **Pedido**: Registro del módulo `gestion-de-pedidos`, almacenado en la tabla `pedidos`.
- **SKU**: Código interno opcional de un Producto, único por Negocio cuando existe, con 1 a 40 caracteres entre letras ASCII, dígitos, guion y guion bajo (Requisito 19).

---

## Requirements

### Requisito 1 — Roles y autorización en el backend

**Historia de usuario:** Como propietaria de una carnicería, quiero que solo los administradores autorizados puedan gestionar productos y precios, para que ningún empleado pueda alterar los precios por error o a propósito.

#### Criterios de aceptación

1. THE Base_Datos SHALL almacenar el Rol de cada Usuario en su Membresía, con los únicos valores `administrador` y `empleado`, y SHALL rechazar cualquier otro valor, incluido el nulo **(Decisión S1)**.
2. WHEN se aplica la migración del Catálogo sobre Membresías existentes, THE Base_Datos SHALL asignar el Rol `empleado` al 100 % de ellas y SHALL no otorgar el Rol `administrador` a ningún Usuario de forma automática **(Decisión S1)**.
3. THE Base_Datos SHALL permitir asignar el Rol `administrador` únicamente mediante una operación administrativa de SQL con privilegios de propietario, expresamente autorizada por la usuaria y ejecutada fuera del navegador **(Decisión S1)**.
4. IF un Usuario con rol `anon` o `authenticated` intenta crear, modificar o eliminar una Membresía o un Rol, incluida su propia Membresía, THEN THE Base_Datos SHALL rechazar la operación y SHALL conservar sin cambios todas las Membresías y Roles.
5. WHEN una función SQL del Catálogo que escribe datos recibe una solicitud, THE Base_Datos SHALL obtener el Negocio y el Rol del Usuario consultando su Membresía con `auth.uid()`, y SHALL no aceptar el Negocio ni el Rol como parámetros enviados por el cliente.
6. IF una solicitud de escritura del Catálogo proviene de un Usuario sin Sesión o sin Membresía, THEN THE Base_Datos SHALL rechazarla con un Código_Error y SHALL no modificar ningún dato.
7. IF una solicitud de escritura del Catálogo proviene de un Usuario con Rol `empleado`, THEN THE Base_Datos SHALL rechazarla con un Código_Error de permisos insuficientes y SHALL no modificar ningún dato.
8. WHEN un Administrador envía una solicitud de escritura del Catálogo, THE Base_Datos SHALL aplicarla únicamente sobre datos de su propio Negocio, y IF la solicitud hace referencia a datos de otro Negocio, THEN THE Base_Datos SHALL rechazarla con un Código_Error sin revelar si esos datos existen y SHALL no modificar ningún dato.
9. THE Base_Datos SHALL aplicar las verificaciones de Rol y de Negocio dentro de cada función SQL y de cada política RLS, de forma que modificar la interfaz o enviar solicitudes directas a la API de Supabase no eluda ningún permiso.
10. WHEN la Sesión del Usuario se establece, THE Sistema SHALL obtener el Rol del Usuario mediante una consulta de solo lectura sobre su propia Membresía, y SHALL usar ese Rol únicamente para mostrar u ocultar controles, sin que sustituya las verificaciones del backend.
11. IF la consulta del Rol del Usuario falla o no devuelve una Membresía, THEN THE Sistema SHALL ocultar todos los controles de gestión del Catálogo y SHALL mostrar un mensaje en español que indique que no se pudo determinar el Rol.
12. IF una función SQL del Catálogo rechaza una solicitud por falta de permisos, THEN THE Sistema SHALL mostrar un mensaje en español que indique permisos insuficientes y que no contenga nombres, identificadores ni datos de otros Negocios.
13. THE Base_Datos SHALL mantener sin cambios los permisos del módulo Pedidos para ambos Roles **(Decisión S1)**, de modo que Administradores y Empleados conserven exactamente las capacidades actuales de Pedidos (consultar, crear, editar y marcar como preparado) y el Rol no otorgue ni retire ninguna de ellas.

---

### Requisito 2 — Aislamiento entre Negocios

**Historia de usuario:** Como propietaria de una carnicería, quiero que mi catálogo y mis precios sean invisibles e inmodificables para otros negocios, para proteger mi información comercial.

#### Criterios de aceptación

1. THE Base_Datos SHALL asociar cada Producto, Categoría y Registro_Precio a exactamente un Negocio mediante una clave foránea no nula, y SHALL rechazar con un Código_Error cualquier inserción que omita el Negocio y conservar sin cambios los datos existentes.
2. THE Base_Datos SHALL tener RLS habilitada y forzada en las tablas de Productos, Categorías y Registros_Precio, con políticas que determinen el Negocio del Usuario únicamente mediante su Membresía y `auth.uid()`, sin usar ningún valor de Negocio ni de Rol enviado por el cliente.
3. WHEN un Usuario con Sesión consulta Productos o Categorías, THE Base_Datos SHALL devolver únicamente las filas cuyo Negocio coincide con el de su Membresía, y cero filas de cualquier otro Negocio.
4. IF un Usuario con Sesión hace referencia a un Producto o una Categoría de otro Negocio, THEN THE Base_Datos SHALL rechazar la solicitud con el mismo Código_Error y el mismo mensaje que usa para un identificador inexistente, sin modificar datos, de modo que la respuesta no revele si el recurso existe.
5. WHEN una función SQL del Catálogo recibe el identificador de una Categoría para asignarla a un Producto, THE Base_Datos SHALL verificar que la Categoría pertenece al mismo Negocio que el Usuario antes de asignarla.
6. IF la Categoría recibida en el criterio 5 pertenece a otro Negocio o no existe, THEN THE Base_Datos SHALL rechazar la operación con el Código_Error del criterio 4 y conservar sin cambios la Categoría anterior del Producto.
7. THE Base_Datos SHALL garantizar mediante restricciones compuestas de integridad referencial que un Producto no pueda referenciar una Categoría de otro Negocio y que un Registro_Precio no pueda referenciar un Producto de otro Negocio.
8. IF una solicitud sin Sesión intenta leer o modificar Productos, Categorías o Registros_Precio, THEN THE Base_Datos SHALL devolver cero filas en las lecturas y rechazar las escrituras, sin modificar datos.
9. THE Sistema SHALL no incluir en las consultas del frontend ningún filtro de Negocio como mecanismo de seguridad; la restricción SHALL depender de RLS y de las funciones SQL.
10. THE Sistema SHALL incluir pruebas automatizadas con dos Negocios distintos que verifiquen que un Usuario de un Negocio, tanto Administrador como Empleado, obtiene cero filas de Productos, Categorías y Registros_Precio del otro Negocio y no puede modificarlos, y que los intentos del criterio 4 producen respuestas idénticas a las de un identificador inexistente.

---

### Requisito 3 — Registro de un producto nuevo

**Historia de usuario:** Como Administrador, quiero registrar un producto con su unidad de venta y su precio, para que el catálogo de mi carnicería esté completo.

#### Criterios de aceptación

1. THE Formulario_Producto SHALL presentar los campos nombre, Unidad_Venta, precio, Categoría y descripción; nombre, Unidad_Venta y precio son obligatorios, y Categoría y descripción son opcionales.
2. WHERE el Usuario tiene el Rol `administrador`, THE Pantalla_Catálogo SHALL ofrecer la acción para registrar un Producto; WHERE el Usuario tiene el Rol `empleado`, THE Pantalla_Catálogo SHALL no mostrar esa acción.
3. WHEN el Administrador envía el Formulario_Producto, THE Base_Datos SHALL ejecutar la función SQL `crear_producto`, que en una única transacción verifica la Sesión, la Membresía y el Rol `administrador`, valida los datos, inserta el Producto con Estado_Producto `activo` y inserta el primer Registro_Precio con precio anterior nulo y precio nuevo igual al precio enviado.
4. WHEN la función `crear_producto` termina con éxito, THE Base_Datos SHALL asignar al Producto un identificador UUID que no cambia después, registrar la fecha y hora de creación y el usuario que lo creó, y asignar el Negocio de la Membresía del Administrador, sin aceptar un Negocio enviado por el cliente.
5. THE Base_Datos SHALL aceptar como nombre de Producto una cadena de 1 a 100 caracteres tras eliminar los espacios al inicio y al final, y como descripción una cadena de 0 a 500 caracteres.
6. THE Base_Datos SHALL aceptar como Unidad_Venta únicamente `kilogramo`, `pieza` o `paquete`, y como precio un valor mayor que 0.00 y menor o igual que 9,999,999.99 MXN con un máximo de 2 decimales, validado sobre el texto recibido antes de cualquier conversión que pudiera redondearlo **(Decisión S4)**.
7. IF la función `crear_producto` recibe un nombre vacío o de más de 100 caracteres, una descripción de más de 500 caracteres, una Unidad_Venta no válida o un precio fuera del rango (incluido 0.00), no numérico, no finito (`NaN`, `Infinity`) o con más de 2 decimales, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error específico de validación.
8. IF el nombre normalizado de un Producto nuevo coincide con el de otro Producto activo del mismo Negocio, sin distinguir mayúsculas, tildes ni espacios redundantes, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de nombre duplicado, y la letra ñ SHALL tratarse como distinta de la n. THE Base_Datos SHALL permitir reutilizar el nombre de un Producto inactivo al crear otro Producto con UUID distinto **(Decisión S3)**.
9. IF un Usuario con Rol `empleado`, sin Sesión o sin Membresía invoca `crear_producto`, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de permiso o de sesión, según corresponda.
10. IF la función `crear_producto` rechaza la operación por cualquier causa, THEN THE Sistema SHALL no crear ni el Producto ni su primer Registro_Precio, y THE Formulario_Producto SHALL permanecer abierto con los datos capturados y mostrar un mensaje en español que corresponda al Código_Error.
11. WHEN el Administrador guarda un Producto válido, THE Pantalla_Catálogo SHALL mostrar el Producto en la lista y un mensaje de confirmación sin recargar la página.
12. WHILE se guarda un Producto, THE Formulario_Producto SHALL impedir un segundo envío del mismo formulario y mostrar un indicador de espera hasta recibir la respuesta de la Base_Datos.

---

### Requisito 4 — Consulta del catálogo

**Historia de usuario:** Como Empleado, quiero consultar los productos y precios vigentes de mi negocio, para informar correctamente a los clientes.

#### Criterios de aceptación

1. WHEN la Pantalla_Catálogo muestra un Producto, THE Pantalla_Catálogo SHALL mostrar su nombre, su Categoría (o el texto `Sin categoría` si no tiene), su Unidad_Venta y su Precio_Vigente, y, solo si el Usuario tiene el Rol `administrador`, su Estado_Producto.
2. WHEN la Pantalla_Catálogo muestra un Precio_Vigente, THE Pantalla_Catálogo SHALL presentarlo con símbolo `$`, coma como separador de miles, punto decimal y exactamente 2 decimales, seguido de ` / kg` para `kilogramo`, ` / pieza` para `pieza` o ` / paquete` para `paquete` (por ejemplo, `$189.50 / kg`, `$1,250.00 / pieza`, `$320.00 / paquete`, `$0.00 / pieza`).
3. WHEN la Pantalla_Catálogo muestra la lista de Productos, THE Pantalla_Catálogo SHALL ordenarlos de forma ascendente por nombre, según el orden alfabético del español (`es`), sin distinguir mayúsculas de minúsculas ni tildes.
4. WHILE el Usuario tiene el Rol `empleado`, THE Base_Datos SHALL devolver únicamente los Productos con Estado_Producto `activo` de su Negocio, y THE RLS SHALL rechazar la lectura de Productos inactivos mediante consultas directas, devolviendo 0 filas **(Decisión S6)**.
5. WHILE el Usuario tiene el Rol `administrador`, THE Pantalla_Catálogo SHALL mostrar los Productos activos e inactivos de su Negocio y SHALL mostrar el texto `Inactivo` en cada Producto inactivo, de modo que la distinción no dependa solo del color.
6. WHEN la consulta del Catálogo termina correctamente y el Negocio no tiene Productos visibles para el Usuario, THE Pantalla_Catálogo SHALL mostrar el mensaje "No hay productos registrados." y, solo si el Usuario tiene el Rol `administrador`, la acción para registrar el primer Producto.
7. WHILE la consulta del Catálogo está en curso, THE Pantalla_Catálogo SHALL mostrar un indicador de carga y SHALL ocultarlo al terminar la consulta, con éxito o con error.
8. IF la consulta del Catálogo falla o no responde en 15 segundos, THEN THE Pantalla_Catálogo SHALL mostrar un mensaje de error en español y un control para reintentar, y SHALL conservar sin cambios la lista mostrada antes del fallo, si existe.
9. WHEN el Usuario abre el módulo Catálogo o completa una operación propia sobre él, THE Sistema SHALL consultar el Catálogo en la Base_Datos **(Decisión S10)**.
10. THE Base_Datos SHALL permitir la lectura de Productos y Categorías únicamente a Usuarios con Sesión y Membresía, y únicamente de los datos de su propio Negocio.
11. THE Pantalla_Catálogo SHALL ofrecer a todo Usuario la acción manual "Actualizar"; WHEN el Usuario la activa, THE Sistema SHALL consultar de nuevo el Catálogo en la Base_Datos, SHALL deshabilitar la acción mientras la consulta está en curso y SHALL conservar la búsqueda y los filtros aplicados, con el tratamiento de errores del criterio 8 **(Decisión S10)**.

---

### Requisito 5 — Búsqueda y filtrado de productos

**Historia de usuario:** Como Usuario, quiero buscar productos por nombre y filtrarlos por categoría, para encontrar un precio en pocos segundos.

#### Criterios de aceptación

1. THE Pantalla_Catálogo SHALL incluir un campo de búsqueda de texto libre que acepte un máximo de 50 caracteres e impida escribir más allá de ese límite.
2. WHEN el Usuario escribe en el campo de búsqueda, THE Pantalla_Catálogo SHALL filtrar los Productos ya cargados, sin nuevas consultas a la Base_Datos, y SHALL mostrar los Productos cuyo nombre o SKU (Requisito 19.7) contenga cada una de las palabras escritas, en cualquier orden, dentro de un máximo de 300 ms tras la última pulsación para un Catálogo de hasta 500 Productos.
3. THE Sistema SHALL comparar la búsqueda con el nombre del Producto sin distinguir mayúsculas, tildes ni diéresis, SHALL tratar la letra ñ como distinta de la n, y SHALL ignorar los espacios exteriores y colapsar los espacios repetidos, con el mismo criterio de normalización del módulo `gestion-de-pedidos`.
4. THE Pantalla_Catálogo SHALL incluir un selector de Categoría con las opciones `Todas las categorías`, cada Categoría del Negocio y `Sin categoría`, con `Todas las categorías` seleccionada por defecto.
5. WHEN el Usuario selecciona una opción del selector de Categoría, THE Pantalla_Catálogo SHALL mostrar solo los Productos de esa Categoría; WHEN selecciona `Sin categoría`, THE Pantalla_Catálogo SHALL mostrar solo los Productos sin Categoría asignada.
6. WHERE el Usuario es Administrador, THE Pantalla_Catálogo SHALL incluir un filtro de Estado_Producto con las opciones `Todos`, `Activos` e `Inactivos`, con `Todos` seleccionado por defecto **(Decisión S6)**.
7. WHEN el Usuario combina búsqueda, Categoría y, para el Administrador, el filtro de Estado_Producto, THE Pantalla_Catálogo SHALL mostrar únicamente los Productos que cumplan todas las condiciones simultáneamente.
8. WHILE el campo de búsqueda contiene texto, THE Pantalla_Catálogo SHALL mostrar la acción "Limpiar búsqueda".
9. WHEN el Usuario activa "Limpiar búsqueda" o pulsa Escape con el foco en el campo de búsqueda, THE Pantalla_Catálogo SHALL vaciar la búsqueda, conservar los demás filtros y dejar el foco en el campo.
10. IF la búsqueda o los filtros no producen resultados y el Negocio tiene al menos un Producto visible para el Usuario, THEN THE Pantalla_Catálogo SHALL mostrar el mensaje informativo "Ningún producto coincide con la búsqueda o los filtros aplicados.", sin presentarlo como un error.
11. WHEN cambian la búsqueda o los filtros, THE Pantalla_Catálogo SHALL anunciar a los lectores de pantalla el número de resultados 500 ms después del último cambio, y SHALL omitir el anuncio si el número es igual al último anunciado.
12. WHILE la Sesión del Usuario permanece activa, THE Sistema SHALL conservar la búsqueda y los filtros durante las recargas del Catálogo; IF la Categoría seleccionada deja de existir tras una recarga, THEN THE Sistema SHALL volver a `Todas las categorías`.
13. WHEN cambia el Usuario de la Sesión o se cierra la Sesión, THE Sistema SHALL restablecer la búsqueda vacía, `Todas las categorías` y, para el Administrador, `Todos`, sin aplicar a la nueva Sesión los valores de la anterior.

---

### Requisito 6 — Categorías de productos

**Historia de usuario:** Como Administrador, quiero organizar los productos en categorías propias de mi negocio (por ejemplo, Res, Cerdo, Pollo), para ubicarlos más rápido.

#### Criterios de aceptación

1. THE Base_Datos SHALL almacenar cada Categoría asociada a un único Negocio, de modo que cada Negocio gestione las suyas y ningún Usuario consulte las Categorías de otro Negocio **(Decisión S2)**.
2. WHEN el Administrador envía un nombre válido desde el Gestor_Categorías, THE Sistema SHALL crear una Categoría nueva en su Negocio y mostrarla en la Pantalla_Catálogo y en el Formulario_Producto sin recargar la página.
3. WHEN el Administrador envía un nombre válido para una Categoría existente de su Negocio desde el Gestor_Categorías, THE Sistema SHALL renombrarla y mostrar el nuevo nombre en la Pantalla_Catálogo y en el Formulario_Producto sin recargar la página.
4. THE Base_Datos SHALL crear y renombrar Categorías exclusivamente mediante las funciones SQL `crear_categoria` y `renombrar_categoria`. Cada función SHALL verificar, en este orden, la Sesión, la Membresía, el Rol `administrador` y la pertenencia de la Categoría al Negocio de la Membresía, con las mismas garantías de los Requisitos 1 y 2. El Negocio SHALL obtenerse siempre de la Membresía y nunca de datos enviados por el cliente.
5. IF el nombre de una Categoría tiene menos de 1 o más de 50 caracteres tras eliminar los espacios exteriores, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de nombre inválido, THE Sistema SHALL mostrar un mensaje en español que indique que el nombre debe tener entre 1 y 50 caracteres, y THE Base_Datos SHALL conservar sin cambios los datos existentes.
6. IF el nombre de una Categoría coincide con el de otra Categoría del mismo Negocio sin distinguir mayúsculas, tildes ni espacios sobrantes, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de nombre duplicado, THE Sistema SHALL mostrar un mensaje en español que indique que la Categoría ya existe, y THE Base_Datos SHALL conservar sin cambios los datos existentes. Renombrar una Categoría con un nombre equivalente al suyo actual (por ejemplo, solo cambiando mayúsculas) no cuenta como duplicado.
7. IF el Usuario no tiene el Rol `administrador`, la Categoría indicada no existe o pertenece a otro Negocio, o la Sesión no es válida, THEN THE Base_Datos SHALL rechazar `crear_categoria` o `renombrar_categoria` con el Código_Error correspondiente, THE Sistema SHALL mostrar un mensaje en español, y THE Base_Datos SHALL no crear ni modificar ninguna Categoría.
8. WHILE el Usuario tiene el Rol `empleado`, THE Sistema SHALL mostrar las Categorías solo como opciones de filtro y SHALL no mostrar el Gestor_Categorías.
9. WHEN el Administrador renombra una Categoría, THE Base_Datos SHALL conservar la asociación de todos los Productos de esa Categoría, activos e inactivos, y THE Pantalla_Catálogo SHALL mostrar el nuevo nombre en la siguiente carga del Catálogo **(Decisión S10)**.
10. THE Base_Datos SHALL no ofrecer eliminación física de Categorías en este módulo.
11. WHEN el Administrador asigna o cambia la Categoría de un Producto, THE Base_Datos SHALL aceptar únicamente una Categoría del mismo Negocio o la ausencia de Categoría. IF la Categoría pertenece a otro Negocio o no existe, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error y conservar la Categoría anterior del Producto.

---

### Requisito 7 — Unidades de venta

**Historia de usuario:** Como Administrador, quiero indicar si un producto se vende por kilogramo, pieza o paquete, para que el precio se interprete sin ambigüedad.

#### Criterios de aceptación

1. THE Base_Datos SHALL restringir la Unidad_Venta de todo Producto a uno de los valores `kilogramo`, `pieza` o `paquete` mediante una restricción de integridad que impida almacenar cualquier otro valor, incluido el valor nulo.
2. THE Formulario_Producto SHALL ofrecer la Unidad_Venta como selector de exactamente tres opciones con las etiquetas "Kilogramo", "Pieza" y "Paquete", en ese orden.
3. WHEN el Administrador abre el Formulario_Producto para registrar un Producto nuevo, THE Formulario_Producto SHALL mostrar el selector de Unidad_Venta sin opción seleccionada.
4. IF el Administrador envía el Formulario_Producto de un Producto nuevo sin haber seleccionado una Unidad_Venta, THEN THE Formulario_Producto SHALL no enviar la solicitud a la Base_Datos y SHALL mostrar junto al selector un mensaje en español que indique que la Unidad_Venta es obligatoria, conservando los demás valores capturados.
5. IF una solicitud de alta contiene una Unidad_Venta distinta de `kilogramo`, `pieza` y `paquete`, o no contiene Unidad_Venta, THEN THE Base_Datos SHALL rechazar la solicitud con un Código_Error de unidad inválida, SHALL no crear el Producto ni ningún Registro_Precio, y THE Sistema SHALL mostrar al Administrador un mensaje en español que indique que la unidad de venta no es válida.
6. THE Sistema SHALL tratar el Precio_Vigente de un Producto como el precio de una unidad completa de su Unidad_Venta (1 kilogramo, 1 pieza o 1 paquete), sin convertir entre unidades ni entre pesos.
7. THE Sistema SHALL tratar el Paquete como una unidad de venta sin contenido ni peso estructurado, y el Administrador SHALL poder describir su contenido en el campo de descripción de texto libre **(Decisión S5)**.
8. WHEN el Administrador abre el Formulario_Producto para editar un Producto existente, THE Formulario_Producto SHALL mostrar la Unidad_Venta del Producto con su etiqueta correspondiente en un control deshabilitado que no admite modificación **(Decisión S9)**.
9. IF una solicitud de edición intenta cambiar la Unidad_Venta de un Producto existente a un valor distinto del almacenado, THEN THE Base_Datos SHALL rechazar la solicitud con un Código_Error de unidad inmodificable, SHALL conservar sin cambios todos los datos del Producto, y THE Sistema SHALL mostrar al Administrador un mensaje en español que indique que la unidad de venta no se puede cambiar **(Decisión S9)**.

---

### Requisito 8 — Precio en MXN con precisión decimal

**Historia de usuario:** Como Administrador, quiero que los precios se guarden con exactitud en pesos mexicanos, para que los cálculos monetarios futuros no tengan errores de redondeo.

#### Criterios de aceptación

1. THE Base_Datos SHALL almacenar el Precio_Vigente y los precios del Historial_Precios como `NUMERIC(10,2)`, sin usar tipos de punto flotante.
2. THE Base_Datos SHALL aceptar como precio de un Producto activo únicamente valores mayores que 0.00 y menores o iguales que 9,999,999.99 MXN, mediante una restricción de integridad, de modo que 0.01 y 9,999,999.99 se acepten y 0.00, -0.01 y 10,000,000.00 se rechacen; el valor 0.00 solo se admite en Productos inactivos (criterio 10) **(Decisión S4)**.
3. IF una solicitud contiene un precio negativo, nulo, igual a 0.00 para un Producto activo, no numérico, no finito (`NaN`, `Infinity`) o mayor que 9,999,999.99, THEN THE Base_Datos SHALL rechazar la solicitud con el Código_Error de precio inválido y SHALL conservar sin cambios el Producto, el Precio_Vigente y el Historial_Precios.
4. IF una solicitud contiene un precio con más de 2 decimales, THEN THE Base_Datos SHALL rechazar la solicitud con el Código_Error de precio inválido, sin redondear el valor, y SHALL conservar sin cambios el Producto, el Precio_Vigente y el Historial_Precios.
5. WHEN el Administrador captura un precio en el Formulario_Producto o en el Formulario_Precio, THE Formulario_Producto y THE Formulario_Precio SHALL validar el valor antes del envío con las mismas reglas de los criterios 2 a 4, SHALL mostrar junto al campo un mensaje de error en español que indique el motivo (vacío, no numérico, negativo, más de 2 decimales o mayor que el máximo) y SHALL mantener deshabilitada la acción de guardar mientras el error persista.
6. THE Sistema SHALL transmitir, comparar y guardar los precios como texto decimal o `NUMERIC`, y SHALL no convertirlos a números de punto flotante en ninguna de esas operaciones.
7. THE Pantalla_Catálogo, THE Formulario_Producto, THE Formulario_Precio y THE Panel_Historial SHALL mostrar los importes en MXN con símbolo `$`, coma como separador de miles, punto decimal y exactamente 2 decimales, con el mismo formato del Requisito 4.2, y SHALL no ofrecer selección de moneda. La captura del precio en los formularios SHALL aceptar solo punto decimal y ningún separador de miles (decisión aceptada provisionalmente).
8. FOR ALL precios válidos (0.00 a 9,999,999.99 con hasta 2 decimales), convertir el texto capturado a valor almacenado y formatear de nuevo ese valor para mostrarlo SHALL producir el mismo valor numérico que el capturado.
9. THE Base_Datos y THE Sistema SHALL validar el precio sobre su representación en texto antes de cualquier conversión numérica que pudiera redondearlo, de modo que un valor como `10.005` se rechace en lugar de convertirse en `10.01` o `10.00` **(Decisión S4)**.
10. THE Base_Datos SHALL garantizar mediante una restricción de integridad que `estado = 'inactivo' OR precio_vigente > 0` en todo Producto, de modo que el precio 0.00 solo pueda existir en Productos inactivos y ningún Producto activo tenga precio menor o igual que 0.00 **(Decisión S4)**.

---

### Requisito 9 — Cambio de precio atómico con historial

**Historia de usuario:** Como Administrador, quiero cambiar el precio de un producto y que quede registrado quién lo cambió, cuándo y desde qué precio, para auditar los cambios y evitar discrepancias.

#### Criterios de aceptación

1. THE Base_Datos SHALL cambiar el Precio_Vigente exclusivamente mediante la función SQL `cambiar_precio_producto`, que recibe el identificador del Producto, el precio nuevo y un motivo opcional, y SHALL rechazar cualquier `UPDATE` directo del Precio_Vigente hecho desde la API.
2. WHEN el Administrador confirma un cambio de precio válido, THE función `cambiar_precio_producto` SHALL, en una única transacción, verificar la Sesión, la Membresía, el Rol `administrador` y la pertenencia del Producto al Negocio, bloquear la fila del Producto con `SELECT ... FOR UPDATE`, actualizar el Precio_Vigente e insertar el Registro_Precio.
3. THE Registro_Precio SHALL contener el identificador del Producto, el Negocio, el identificador del usuario que realizó el cambio obtenido de `auth.uid()`, la fecha y hora generadas por la Base_Datos, el precio anterior leído de la fila bloqueada, el precio nuevo y el motivo.
4. IF la inserción del Registro_Precio o la actualización del Precio_Vigente falla, THEN THE Base_Datos SHALL revertir ambas operaciones, SHALL conservar el Precio_Vigente anterior sin insertar ningún Registro_Precio y SHALL devolver un Código_Error.
5. IF dos Administradores cambian el precio del mismo Producto de forma concurrente, THEN THE Base_Datos SHALL serializar las operaciones mediante el bloqueo de la fila y SHALL registrar para la segunda un precio anterior igual al precio nuevo de la primera.
6. IF el precio nuevo es igual al Precio_Vigente, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de precio sin cambios, SHALL conservar el Precio_Vigente y SHALL no insertar ningún Registro_Precio.
7. IF el precio nuevo es nulo, negativo, igual a 0.00, no numérico, no finito (`NaN`, `Infinity`), mayor que 9,999,999.99 MXN o tiene más de 2 decimales **(Decisión S4)**, THEN THE función `cambiar_precio_producto` SHALL rechazar la operación con un Código_Error de precio inválido, SHALL conservar el Precio_Vigente y SHALL no insertar ningún Registro_Precio. El valor 0.00 no es válido porque solo los Productos activos admiten cambio de precio y estos deben tener precio mayor que 0.00.
8. IF el Usuario no tiene Sesión, no tiene Membresía, tiene Rol `empleado` o el Producto no existe en su Negocio, THEN THE función `cambiar_precio_producto` SHALL rechazar la operación con un Código_Error, SHALL conservar el Precio_Vigente y SHALL no insertar ningún Registro_Precio. Para un Producto de otro Negocio y para un Producto inexistente, la respuesta SHALL ser indistinguible.
9. THE Base_Datos SHALL limitar el motivo a un máximo de 200 caracteres tras eliminar los espacios exteriores y SHALL tratarlo como opcional **(Decisión S7)**. IF el motivo supera 200 caracteres, THEN THE función `cambiar_precio_producto` SHALL rechazar la operación con un Código_Error de motivo inválido, SHALL conservar el Precio_Vigente y SHALL no insertar ningún Registro_Precio.
10. THE Base_Datos SHALL impedir que cualquier Usuario, incluido el Administrador, modifique o elimine Registros_Precio mediante la API, y SHALL rechazar `UPDATE` y `DELETE` sobre esa tabla.
11. WHEN el Administrador activa la acción de cambiar precio, THE Formulario_Precio SHALL mostrar el Precio_Vigente actual en MXN con 2 decimales y la Unidad_Venta del Producto, un campo para el precio nuevo y un campo opcional de motivo con máximo de 200 caracteres, y SHALL requerir una confirmación explícita antes de enviar el cambio.
12. IF el precio nuevo o el motivo no cumplen las reglas de los criterios 7 y 9, THEN THE Formulario_Precio SHALL no enviar el cambio, SHALL mostrar junto al campo afectado un mensaje de error en español que indique la regla incumplida y SHALL conservar los valores escritos.
13. WHEN el servidor confirma el cambio, THE Pantalla_Catálogo SHALL mostrar el precio nuevo del Producto, SHALL mostrar un mensaje de confirmación en español con el nombre del Producto y SHALL mover el foco a ese mensaje.
14. IF el servidor rechaza el cambio con un Código_Error, THEN THE Formulario_Precio SHALL permanecer abierto con los valores escritos, SHALL mostrar un mensaje en español que indique la causa asociada al Código_Error y SHALL mostrar el Precio_Vigente sin cambios.
15. IF el resultado del cambio es incierto por una falla de conexión, THEN THE Sistema SHALL no afirmar que el precio cambió, SHALL no reintentar automáticamente, SHALL mostrar un mensaje en español que indique que el resultado es incierto y SHALL volver a cargar el Catálogo para mostrar el precio real.
16. WHILE se procesa un cambio de precio de un Producto, THE Sistema SHALL deshabilitar el envío del Formulario_Precio y SHALL impedir cualquier edición de ese mismo Producto desde la interfaz.
17. IF el Producto tiene Estado_Producto `inactivo`, THEN THE función `cambiar_precio_producto` SHALL rechazar el cambio con un Código_Error de producto inactivo, SHALL conservar el Precio_Vigente y SHALL no insertar ningún Registro_Precio, de forma coherente con el Requisito 12.11.

---

### Requisito 10 — Historial de cambios de precio

**Historia de usuario:** Como Administrador, quiero consultar el historial de precios de cada producto, para saber cuándo y por quién se cambió un precio.

#### Criterios de aceptación

1. WHERE el Usuario tiene el Rol `administrador`, THE Pantalla_Catálogo SHALL mostrar en cada Producto, activo o inactivo, una acción para abrir su Historial_Precios en el Panel_Historial, y SHALL no mostrar esa acción a Usuarios con Rol `empleado`.
2. WHEN el Administrador activa la acción de historial de un Producto, THE Panel_Historial SHALL mostrar el Historial_Precios de ese Producto con todos sus Registros_Precio, sin paginación, ordenados del más reciente al más antiguo según su fecha y hora, con un orden estable entre consultas cuando dos Registros_Precio tengan la misma fecha y hora.
3. THE Panel_Historial SHALL mostrar por cada Registro_Precio: fecha y hora en la zona horaria del navegador con formato `DD/MM/AAAA HH:mm` (24 horas), nombre o correo del usuario que hizo el cambio (o "Usuario no disponible" si ya no existe), precio anterior, precio nuevo y motivo. Los precios se mostrarán en MXN con el formato del Requisito 4.2 sin la unidad. Si el motivo está vacío, el Panel_Historial mostrará un guion (`—`).
4. THE Panel_Historial SHALL mostrar el Registro_Precio del alta (precio anterior nulo) con el texto "Precio inicial" en lugar del precio anterior.
5. IF un Producto no tiene Registros_Precio posteriores al alta, THEN THE Panel_Historial SHALL mostrar únicamente el Registro_Precio inicial.
6. THE RLS SHALL permitir leer Registros_Precio únicamente a Usuarios con Rol `administrador` del mismo Negocio, y SHALL impedir su lectura a Empleados y a Usuarios de otros Negocios **(Decisión S7)**. La consulta de un Empleado SHALL devolver cero Registros_Precio o un Código_Error de permiso, sin revelar si el Producto existe.
7. THE Base_Datos SHALL exponer el nombre o correo del usuario que hizo el cambio solo a Administradores del mismo Negocio, mediante una función SQL o vista que no revele datos de usuarios de otros Negocios. El Negocio se obtendrá siempre de la Membresía del Usuario autenticado.
8. WHILE el Panel_Historial carga, THE Panel_Historial SHALL mostrar un indicador de carga, y SHALL retirarlo al recibir la respuesta o el error.
9. IF la carga del Historial_Precios falla, THEN THE Panel_Historial SHALL mostrar un mensaje de error en español y una acción "Reintentar" que repita la consulta, sin mostrar registros parciales.
10. THE Panel_Historial SHALL ser operable solo con teclado: al abrirse, el foco pasa al panel; la tecla Escape lo cierra; y al cerrarse, el foco vuelve a la acción que lo abrió.
11. THE Base_Datos SHALL almacenar las fechas y horas del Catálogo (creación, última modificación y Registro_Precio) con zona horaria (`TIMESTAMPTZ`), y THE Sistema SHALL presentarlas en la zona horaria del navegador con el formato `DD/MM/AAAA HH:mm`.

---

### Requisito 11 — Edición de un producto

**Historia de usuario:** Como Administrador, quiero corregir el nombre, la categoría o la descripción de un producto, para mantener el catálogo correcto sin crear duplicados.

#### Criterios de aceptación

1. WHERE el Usuario tiene el Rol `administrador`, THE Pantalla_Catálogo SHALL ofrecer la acción de editar sobre cada Producto de su Negocio, activo o inactivo.
2. WHEN el Administrador activa la acción de editar un Producto, THE Formulario_Producto SHALL cargar los valores actuales de nombre, Categoría, descripción y SKU, y SHALL mostrar el Precio_Vigente y la Unidad_Venta como valores de solo lectura que no se envían como datos editables **(Decisión S9)**.
3. THE Base_Datos SHALL editar los datos descriptivos exclusivamente mediante la función SQL `editar_producto`, que verifica la Sesión, la Membresía, el Rol `administrador` y la pertenencia del Producto al Negocio, y SHALL no conceder `UPDATE` directo sobre la tabla de Productos al navegador.
4. WHEN el Administrador guarda la edición con datos válidos, THE función `editar_producto` SHALL actualizar únicamente el nombre, la Categoría, la descripción y el SKU del Producto, aplicando las reglas del Requisito 3: nombre de 1 a 100 caracteres tras eliminar espacios exteriores, descripción de máximo 500 caracteres y unicidad del nombre normalizado frente a los Productos activos del Negocio, sin distinguir mayúsculas, tildes ni espacios redundantes **(Decisión S3)**.
5. WHEN el Administrador guarda la edición sin cambiar su propio nombre, THE función `editar_producto` SHALL no tratar el nombre del propio Producto como duplicado.
6. WHEN la función `editar_producto` concluye con éxito, THE Formulario_Producto SHALL cerrarse y THE Pantalla_Catálogo SHALL mostrar los valores actualizados del Producto sin recargar la página.
7. THE función `editar_producto` SHALL dejar sin cambios el identificador, el Negocio, la Unidad_Venta, el Precio_Vigente, el Estado_Producto, el usuario y la fecha de creación del Producto, y SHALL no insertar ningún Registro_Precio.
8. IF los datos enviados incumplen las reglas del criterio 4, THEN THE función `editar_producto` SHALL rechazar la operación con un Código_Error específico (campo inválido o nombre duplicado), SHALL conservar sin cambios el Producto en la Base_Datos y THE Formulario_Producto SHALL permanecer abierto con los datos escritos y un mensaje en español que indique el motivo.
9. IF el Producto no existe o pertenece a otro Negocio, THEN THE función `editar_producto` SHALL rechazar la operación con el mismo Código_Error en ambos casos, THE Sistema SHALL mostrar un mensaje que no revele la existencia de Productos de otros Negocios, THE Formulario_Producto SHALL permanecer abierto con los datos escritos y THE Pantalla_Catálogo SHALL volver a cargar el Catálogo.
10. IF el Usuario que invoca `editar_producto` no tiene Sesión válida, no tiene Membresía o tiene el Rol `empleado`, THEN THE función `editar_producto` SHALL rechazar la operación con un Código_Error de permiso denegado y SHALL no modificar el Producto.
11. WHILE se guarda la edición de un Producto, THE Formulario_Producto SHALL deshabilitar el control de guardar para impedir un segundo envío, y SHALL volver a habilitarlo cuando la operación concluya con éxito o con error.
12. WHEN la función `editar_producto` actualiza un Producto, THE Base_Datos SHALL registrar la fecha y hora de la última modificación de ese Producto, y SHALL no alterarla cuando la operación es rechazada.
13. WHEN el Administrador edita el nombre de un Producto, activo o inactivo, THE función `editar_producto` SHALL verificar la unicidad del nombre normalizado únicamente contra los demás Productos activos del Negocio, excluyendo el propio Producto; por tanto, editar un Producto inactivo a un nombre que coincide con el de un Producto activo SHALL permitirse mientras el Producto siga inactivo, y la reactivación posterior SHALL bloquearse según el Requisito 12.13 **(Decisión S3)**.

---

### Requisito 12 — Desactivación y reactivación de productos

**Historia de usuario:** Como Administrador, quiero desactivar un producto que ya no vendo y reactivarlo si regresa, sin perder su historial, para no mostrar productos obsoletos al equipo.

#### Criterios de aceptación

1. THE Base_Datos SHALL cambiar el Estado_Producto exclusivamente mediante la función SQL `cambiar_estado_producto`, que recibe el identificador del Producto y el Estado_Producto deseado (`activo` o `inactivo`) y verifica, en este orden, la Sesión, la Membresía, el Rol `administrador` y la pertenencia del Producto al Negocio de la Membresía.
2. IF la función `cambiar_estado_producto` falla alguna verificación del criterio 1, o recibe un Estado_Producto distinto de `activo` e `inactivo`, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error propio de la causa y SHALL dejar sin cambios el Producto y su fecha de última modificación.
3. WHEN el Administrador activa la acción de desactivar un Producto activo, THE Pantalla_Catálogo SHALL mostrar en la misma fila una confirmación con las opciones "Confirmar" y "Cancelar", y THE Sistema SHALL no invocar `cambiar_estado_producto` hasta que el Administrador pulse "Confirmar".
4. WHEN el Administrador pulsa "Cancelar" o la tecla Escape en la confirmación de desactivación, THE Pantalla_Catálogo SHALL cerrar la confirmación y THE Sistema SHALL dejar el Producto sin cambios.
5. WHEN el Administrador confirma la desactivación de un Producto activo, THE Base_Datos SHALL cambiar su Estado_Producto a `inactivo`, SHALL actualizar su fecha de última modificación y SHALL conservar sin cambios su Precio_Vigente y todos sus Registros_Precio.
6. WHEN un Producto pasa a `inactivo`, THE Pantalla_Catálogo SHALL ocultarlo a los Empleados la próxima vez que el Catálogo se cargue **(Decisión S6)** **(Decisión S10)**, y SHALL seguir mostrándolo a los Administradores con indicación visible de estado inactivo.
7. WHEN el Administrador activa la acción de reactivar un Producto inactivo, THE Base_Datos SHALL cambiar su Estado_Producto a `activo`, SHALL actualizar su fecha de última modificación y SHALL conservar sin cambios su Precio_Vigente y su Historial_Precios, sin pedir confirmación previa, sujeto a los criterios 13 y 14.
8. WHEN un Producto pasa a `activo`, THE Pantalla_Catálogo SHALL mostrarlo a los Empleados la próxima vez que el Catálogo se cargue **(Decisión S6)** **(Decisión S10)**.
9. IF la función `cambiar_estado_producto` recibe el Estado_Producto que el Producto ya tiene, THEN THE Base_Datos SHALL tratar la operación como idempotente, sin error y sin modificar la fecha de última modificación.
10. THE Base_Datos SHALL rechazar toda operación `DELETE` sobre la tabla de Productos y sobre la de Registros_Precio para cualquier rol de cliente, incluido `administrador`, y SHALL no exponer ninguna función que elimine físicamente Productos.
11. WHILE un Producto está `inactivo`, THE Base_Datos SHALL rechazar los cambios de precio sobre él con un Código_Error de producto inactivo, y THE Pantalla_Catálogo SHALL no ofrecer el Formulario_Precio para ese Producto.
12. IF la operación de cambio de estado falla o no devuelve resultado dentro de 10 segundos, THEN THE Sistema SHALL mostrar un mensaje en español que indique que el cambio no se confirmó, SHALL no afirmar que el Estado_Producto cambió, y SHALL volver a cargar el Catálogo para mostrar el Estado_Producto real.
13. IF el Administrador intenta reactivar un Producto cuyo nombre normalizado coincide con el de otro Producto activo del mismo Negocio, THEN THE función `cambiar_estado_producto` SHALL rechazar la operación con un Código_Error de conflicto de nombre al reactivar, SHALL dejar el Producto inactivo y SHALL conservar sin cambios su fecha de última modificación **(Decisión S3)**.
14. IF el Administrador intenta reactivar un Producto cuyo Precio_Vigente es 0.00, THEN THE función `cambiar_estado_producto` SHALL rechazar la operación con un Código_Error de precio inválido para Producto activo, SHALL dejar el Producto inactivo y SHALL conservar sin cambios su fecha de última modificación **(Decisión S4)**.

---

### Requisito 13 — Los cambios de precio no afectan pedidos existentes

**Historia de usuario:** Como Empleado, quiero que los pedidos ya registrados conserven sus importes aunque cambien los precios, para que lo cotizado al cliente no se altere.

#### Criterios de aceptación

1. WHEN el Administrador crea, edita, cambia el precio, desactiva o reactiva un Producto, THE Base_Datos SHALL conservar sin cambios los valores de las columnas `productos` e `importe` de todos los Pedidos del Negocio, y THE Sistema SHALL no leer ni recalcular esos campos como parte de la operación.
2. WHEN el Administrador cambia el Precio_Vigente de un Producto, THE Base_Datos SHALL conservar sin cambios todas las columnas de todos los Pedidos existentes del Negocio, incluidas `productos` e `importe`.
3. THE migración del Catálogo SHALL dejar sin cambios la estructura, las políticas RLS, los privilegios y la definición de las tablas y funciones SQL del módulo `gestion-de-pedidos` (`pedidos`, `crear_pedido`, `editar_pedido`, `marcar_pedido_preparado`, `negocio_del_empleado`), con las únicas excepciones de la columna de Rol en `empleados_negocios` **(Decisión S1)** y de la redefinición compatible de `negocio_del_empleado` descrita en el Requisito 18.6, que conserva su firma, su resultado, su propietario y sus privilegios.
4. WHEN se aplica la migración del Catálogo, THE Base_Datos SHALL conservar sin cambios el número de filas y los valores de todas las columnas de la tabla `pedidos`, y las cuatro funciones del módulo `gestion-de-pedidos` SHALL seguir funcionando para las Membresías existentes, que pasan a Rol `empleado` **(Decisión S1)**.
5. THE Sistema SHALL mantener el formulario y la lista de Pedidos con los campos de texto libre `productos` e `importe`, sin vincularlos al Catálogo en esta etapa.
6. WHEN se incorpora el Catálogo, THE Sistema SHALL ejecutar la suite de pruebas existente del módulo `gestion-de-pedidos`, sin modificar sus archivos de prueba, con 0 pruebas fallidas y sin pruebas omitidas que antes se ejecutaban.
7. THE Sistema SHALL mantener sin cambios las capacidades del módulo Pedidos para Administradores y Empleados, de modo que ambos Roles conserven exactamente las capacidades actuales de Pedidos y ningún permiso de Pedidos dependa del Rol **(Decisión S1)**.

---

### Requisito 14 — Interfaz y navegación entre Pedidos y Catálogo

**Historia de usuario:** Como Usuario, quiero cambiar fácilmente entre pedidos y catálogo, para trabajar en ambos sin cerrar sesión.

#### Criterios de aceptación

1. WHILE el Usuario tiene una Sesión activa con Membresía, THE Navegación SHALL mostrar exactamente dos destinos, "Pedidos" y "Catálogo", y SHALL marcar el destino actual con un indicador visual distinto del color (por ejemplo, subrayado o negrita), de modo que sea identificable en escala de grises.
2. WHEN el Usuario selecciona un destino de la Navegación, THE Sistema SHALL mostrar el módulo correspondiente en un máximo de 300 ms, sin cerrar la Sesión y sin recargar la página completa. La carga de datos del Catálogo sigue lo definido en **(Decisión S10)**.
3. WHEN el Usuario inicia sesión y su cuenta tiene Membresía, THE Sistema SHALL mostrar el módulo Pedidos como destino inicial, con el mismo comportamiento que tiene en `gestion-de-pedidos`.
4. WHEN el Usuario cambia de Catálogo a Pedidos, THE Sistema SHALL aplicar a la búsqueda y a los filtros de Pedidos el mismo comportamiento que `gestion-de-pedidos` define al mostrar ese módulo, sin cambios introducidos por este módulo.
5. THE Sistema SHALL usar en la Pantalla_Catálogo, el Formulario_Producto, el Formulario_Precio, el Gestor_Categorías y el Panel_Historial únicamente los colores rojo #A82D32, crema #F7F3ED, carbón #242424 y verde #39775A, además de blanco y de los tonos definidos en `src/index.css`. THE Sistema SHALL construir los campos de texto, texto largo y selección de esos formularios con los componentes existentes en `src/components/pedidos/campos/`, sin crear componentes de campo nuevos equivalentes.
6. THE Pantalla_Catálogo SHALL ser utilizable en ventanas de escritorio de 1024 px de ancho o más. THE Pantalla_Catálogo SHALL mostrar la lista de Productos sin desplazamiento horizontal de la página en ventanas de 768 px a 1023 px de ancho.
7. WHILE el Usuario tiene el Rol `empleado`, THE Pantalla_Catálogo SHALL mostrar únicamente los controles de consulta (lista de Productos activos, búsqueda y filtros) y SHALL no mostrar ningún control de registrar, editar, cambiar precio, ver historial, desactivar, reactivar ni gestionar Categorías.
8. IF la cuenta del Usuario no tiene Membresía, THEN THE Sistema SHALL mostrar el mismo mensaje que `gestion-de-pedidos` muestra para cuentas sin Negocio, SHALL no mostrar la Navegación ni el módulo Catálogo, y SHALL no solicitar datos del Catálogo a la Base_Datos.
9. WHEN cambia el Usuario de la Sesión o se cierra la Sesión, THE Sistema SHALL descartar, antes de mostrar contenido a la nueva Sesión, el Catálogo en memoria, los formularios abiertos (con sus datos sin guardar) y los resultados de operaciones en curso de la Sesión anterior, y SHALL ignorar las respuestas de esas operaciones que lleguen después del cambio.
10. WHEN una función SQL del Catálogo devuelve un Código_Error, THE Sistema SHALL mostrar un mensaje en español correspondiente a ese Código_Error, sin exponer texto de PostgreSQL, nombres de tablas ni datos de otros Negocios.
11. WHILE el Usuario tiene el Rol `administrador`, THE Pantalla_Catálogo SHALL mostrar los controles de consulta del Empleado y, además, los controles de registrar, editar, cambiar precio, ver historial, desactivar, reactivar y gestionar Categorías, y SHALL listar Productos activos e inactivos **(Decisión S6)**.
12. IF una función SQL del Catálogo devuelve un Código_Error sin traducción definida o falla sin Código_Error, THEN THE Sistema SHALL mostrar un mensaje genérico en español que indique que la operación no se completó y que se puede reintentar, y SHALL conservar los datos escritos en el formulario abierto.

---

### Requisito 15 — Accesibilidad

**Historia de usuario:** Como Usuario que se apoya en teclado o lector de pantalla, quiero que el catálogo sea tan accesible como el módulo de pedidos, para trabajar sin barreras.

#### Criterios de aceptación

1. THE Pantalla_Catálogo, THE Formulario_Producto, THE Formulario_Precio, THE Gestor_Categorías y THE Panel_Historial SHALL permitir completar con teclado, sin ratón, todas las acciones que ofrecen a cada Rol (consultar, buscar, filtrar, crear, editar, cambiar precio, desactivar, reactivar, gestionar Categorías y consultar el Historial_Precios).
2. THE Sistema SHALL recorrer los controles del Catálogo con la tecla Tab en el mismo orden visual de lectura (de arriba abajo y de izquierda a derecha), SHALL permitir regresar con Mayús+Tab, y SHALL mostrar un indicador de foco visible, con contraste mínimo de 3:1 frente al fondo adyacente, en cada control enfocado.
3. THE Formulario_Producto y THE Formulario_Precio SHALL asociar cada campo con una etiqueta de texto visible mediante un atributo accesible, y SHALL marcar con un atributo accesible los campos obligatorios.
4. IF la validación de un campo del Formulario_Producto, del Formulario_Precio o del Gestor_Categorías falla, THEN THE Sistema SHALL mostrar el mensaje de error en español junto al campo, SHALL vincularlo al campo mediante un atributo accesible (`aria-describedby`), SHALL marcar el campo como inválido (`aria-invalid="true"`) y SHALL mover el foco al primer campo inválido.
5. WHEN el Administrador abre el Formulario_Producto, el Formulario_Precio, el Gestor_Categorías o el Panel_Historial en un panel o diálogo, THE Sistema SHALL mover el foco al primer control interactivo del panel en un máximo de 300 ms.
6. WHEN el Administrador cierra uno de esos paneles o diálogos, ya sea guardando, cancelando o con la tecla Escape, THE Sistema SHALL devolver el foco al control que lo abrió, o, IF ese control ya no existe en la Pantalla_Catálogo, THEN THE Sistema SHALL mover el foco al encabezado de la Pantalla_Catálogo.
7. WHILE un panel o diálogo modal del Catálogo está abierto, THE Sistema SHALL mantener el foco del teclado dentro del panel.
8. WHEN el servidor confirma una operación del Catálogo (alta, edición, cambio de precio, desactivación, reactivación o gestión de Categorías), THE Sistema SHALL anunciar el resultado en español mediante una región con `role="status"`.
9. IF una operación del Catálogo falla (error del servidor, Código_Error o falla de red), THEN THE Sistema SHALL anunciar el error en español mediante una región con `role="alert"`, y SHALL conservar los datos que el Administrador escribió en el formulario.
10. THE Sistema SHALL mostrar el Estado_Producto (`activo` o `inactivo`) y la Unidad_Venta (`kilogramo`, `pieza` o `paquete`) como texto visible, y no solo mediante color, forma o icono.
11. THE Sistema SHALL mantener una relación de contraste mínima de 4.5:1 en el texto de la interfaz del Catálogo de tamaño normal, y de 3:1 en texto grande (24 px o más, o 18.66 px o más en negrita), usando la paleta vigente de CarniFlow.
12. THE Sistema SHALL declarar el español (`lang="es"`) como idioma del documento y SHALL indicar al navegador que no traduzca automáticamente la interfaz (`translate="no"`) en el Catálogo, con el mismo criterio de `gestion-de-pedidos`.
13. THE Sistema SHALL registrar como pendiente, en la documentación del proyecto, la verificación manual del Catálogo con NVDA y Safari, igual que en el módulo anterior.

---

### Requisito 16 — Persistencia, migraciones y seguridad del backend

**Historia de usuario:** Como desarrolladora, quiero migraciones reproducibles y un backend endurecido, para recrear el esquema desde cero y desplegar con seguridad.

#### Criterios de aceptación

1. THE Sistema SHALL incluir una migración SQL versionada `006` que defina la columna `rol` de la Membresía (valores permitidos `administrador` y `empleado`, **(Decisión S1)**), las tablas de Categorías, Productos y Registros_Precio, sus restricciones, índices, políticas RLS, funciones SQL y privilegios, y que se ejecute sin errores en orden después de las migraciones `001` a `005`.
2. WHEN la migración `006` se ejecuta sobre una base de datos que solo contiene el resultado de las migraciones `001` a `005`, THE Base_Datos SHALL quedar con el esquema completo del Catálogo y con todas las Membresías existentes con Rol `empleado` **(Decisión S1)**.
3. IF la migración `006` se ejecuta sobre una base de datos donde ya se aplicó `006`, THEN THE Base_Datos SHALL terminar sin errores y sin duplicar objetos ni modificar datos existentes.
4. IF durante la migración `006` una función del Catálogo no tiene como propietario un rol administrativo (no `anon`, `authenticated`, `authenticator` ni `service_role`), o sus privilegios `EXECUTE` no coinciden con los definidos en el criterio 5, THEN THE Base_Datos SHALL abortar la migración con un error que identifica la función afectada y SHALL revertir todos los cambios de `006`.
5. THE funciones SQL del Catálogo SHALL declararse `SECURITY DEFINER` con `SET search_path = ''`, referenciar todos los objetos con nombre calificado por esquema, tener `ALL` revocado a `PUBLIC`, `anon` y `service_role`, y tener `EXECUTE` concedido únicamente a `authenticated`.
6. THE Base_Datos SHALL tener revocados para `anon` y `authenticated` los privilegios `INSERT`, `UPDATE` y `DELETE` sobre Categorías, Productos y Registros_Precio, y SHALL conceder a `authenticated` únicamente `SELECT` sujeto a RLS.
7. IF un usuario con Sesión intenta ejecutar `INSERT`, `UPDATE` o `DELETE` directo sobre Categorías, Productos o Registros_Precio, THEN THE Base_Datos SHALL rechazar la operación por falta de privilegios y SHALL dejar los datos sin cambios.
8. THE Base_Datos SHALL definir Código_Error de la serie `CF`, uno distinto para cada una de estas causas: sin Sesión o sin Membresía, permisos insuficientes, Producto no encontrado, Categoría no encontrada, nombre inválido (longitud), nombre duplicado, conflicto de nombre al reactivar, SKU inválido, SKU duplicado, descripción inválida, unidad inválida, unidad inmodificable, precio inválido, precio inválido para Producto activo (reactivación con precio 0.00), precio sin cambios, motivo inválido, Producto inactivo y Estado_Producto inválido.
9. WHEN el frontend recibe un Código_Error de la serie `CF` definido en el criterio 8, THE Sistema SHALL mostrar al Usuario un mensaje en español específico para esa causa.
10. IF el frontend recibe un código de error que no está definido en el criterio 8, THEN THE Sistema SHALL mostrar un mensaje genérico en español que indica que la operación falló, sin mostrar el texto técnico original.
11. THE Base_Datos SHALL crear los índices siguientes: uno para la búsqueda de Productos por Negocio; uno único parcial, solo sobre Productos con Estado_Producto `activo`, para el nombre de Producto normalizado (sin distinguir mayúsculas, tildes ni espacios redundantes, **(Decisión S3)**) por Negocio; uno único parcial para el SKU normalizado (sin distinguir mayúsculas y sin espacios exteriores) por Negocio, solo cuando el SKU no es nulo y con independencia del Estado_Producto **(Decisión S8)**; uno único para el nombre de Categoría normalizado de la misma forma por Negocio; y uno para consultar los Registros_Precio por Producto ordenados por fecha descendente.
12. THE Sistema SHALL usar en el frontend únicamente la clave pública (anon key) de Supabase, y ningún archivo del código fuente del frontend ni variable de entorno expuesta al navegador SHALL contener la clave `service_role` ni otra clave secreta.
13. THE Sistema SHALL incluir pruebas automatizadas con Vitest para el servicio, el hook y los componentes del Catálogo, y pruebas de propiedades con fast-check (mínimo 100 casos) para (a) la validación de precios, (b) el formato de precios y (c) la normalización de la búsqueda.
14. WHEN se ejecuta la suite de pruebas del Catálogo con Vitest en modo de una sola ejecución, THE Sistema SHALL terminar con 0 pruebas fallidas.

---

### Requisito 17 — Preparación para integraciones futuras

**Historia de usuario:** Como equipo de producto, quiero que el catálogo quede preparado para integrarse después con inventario, pedidos, ventas y WhatsApp, para no rehacerlo cuando lleguen esas etapas.

#### Criterios de aceptación

1. THE Base_Datos SHALL identificar cada Producto con un UUID generado en el alta, y SHALL rechazar cualquier operación que intente modificar ese UUID o asignar a un Producto nuevo el UUID de otro Producto existente, conservando el UUID original sin cambios.
2. THE Base_Datos SHALL rechazar cualquier `UPDATE` o `DELETE` sobre un Registro_Precio, tanto desde el navegador como desde las funciones SQL del Catálogo, conservando el Registro_Precio sin cambios.
3. WHEN se consulta el Historial_Precios de un Producto, THE Base_Datos SHALL devolver los Registros_Precio ordenados por fecha y hora con un desempate estable, de modo que el Precio_Vigente en una fecha y hora dadas sea el precio nuevo del último Registro_Precio con fecha y hora menor o igual a la consultada.
4. THE Base_Datos SHALL conservar los Productos inactivos y sus Registros_Precio sin eliminación física, y SHALL rechazar cualquier `DELETE` sobre un Producto, de modo que referencias futuras desde inventario, pedidos o ventas nunca queden huérfanas.
5. THE Sistema SHALL no crear tablas, columnas, funciones ni interfaces de inventario, existencias, ventas, vinculación de Pedidos con Productos ni mensajería de WhatsApp en este módulo.
6. THE Sistema SHALL no modificar las tablas, funciones ni la interfaz del módulo `gestion-de-pedidos` para vincularlas con el Catálogo en esta etapa, con la única excepción de la redefinición compatible de `negocio_del_empleado` del Requisito 18.6, y las pruebas existentes de ese módulo SHALL seguir pasando sin cambios.
7. THE Sistema SHALL organizar el código del Catálogo en un servicio, un hook y componentes separados, con el mismo patrón que `pedidosService`, `usePedidos` y `src/components/pedidos/`, de modo que otros módulos puedan reutilizar la consulta de Productos importando el servicio sin depender de los componentes de interfaz del Catálogo.

---

### Requisito 18 — Riesgos heredados y condiciones previas al despliegue

**Historia de usuario:** Como propietaria del proyecto, quiero conservar visibles los riesgos pendientes del módulo anterior, para no desplegar con brechas de seguridad conocidas.

#### Criterios de aceptación

1. THE Sistema SHALL mantener en el registro de riesgos pendientes de este módulo (en `design.md`), cada uno con estado `pendiente`, los cinco riesgos heredados siguientes, sin marcar como resuelto por este módulo ninguno de los demás: la ausencia de versionado de pedidos; la verificación de que el repositorio reproduce exactamente los privilegios reales de la Base_Datos (requisito 9.7 de `gestion-de-pedidos`); el `search_path` de la función `negocio_del_empleado` (que este módulo resuelve según el criterio 6 y que solo pasa a `resuelto` cuando la verificación del criterio 6 se ejecuta con éxito); el endurecimiento de la función `crear_pedido`; y la verificación manual de accesibilidad con NVDA y de compatibilidad con Safari.
2. IF la verificación de aislamiento entre Negocios no se ha ejecutado contra la Base_Datos de Supabase real con usuarios de prueba autorizados de al menos dos Negocios de prueba distintos, con un Administrador y un Empleado en cada uno, THEN THE Sistema SHALL tratar el despliegue como no permitido. Los usuarios y Negocios de prueba SHALL crearse solo con autorización expresa de la usuaria, y la verificación SHALL no usar datos reales.
3. THE Sistema SHALL considerar completa la verificación de aislamiento del criterio 2 solo si, para cada Administrador y cada Empleado de prueba de un Negocio, la lectura y la escritura directa por la API de Supabase y por las funciones SQL del Catálogo sobre Productos, Categorías y Registros_Precio del otro Negocio devuelven 0 filas o una denegación en cada una de esas tres entidades, y el resultado queda registrado con la fecha de ejecución.
4. IF algún Negocio con al menos una Membresía no tiene ninguna Membresía con Rol `administrador`, THEN THE Sistema SHALL tratar el despliegue como no permitido.
5. WHERE se asigna un Administrador a un Negocio, THE Sistema SHALL realizar la asignación mediante la operación administrativa del Requisito 1.3 y no desde el navegador.
6. THE migración del Catálogo SHALL redefinir la función `negocio_del_empleado` con `SET search_path = ''` y referencias de esquema explícitas (`public.empleados_negocios`, `auth.uid()`), conservando su firma, su resultado, su propietario y sus privilegios (`EXECUTE` solo para `authenticated`), y SHALL incluir pruebas o verificaciones de regresión que confirmen que las políticas RLS y las funciones de Pedidos (`crear_pedido`, `editar_pedido`, `marcar_pedido_preparado`) siguen funcionando igual.
7. THE Sistema SHALL no asumir que las funciones existentes o nuevas son seguras por declararse `SECURITY DEFINER`; antes del despliegue y con autorización de la usuaria, SHALL revisar mediante consultas de solo lectura contra la Base_Datos real el propietario, el `search_path`, los privilegios `EXECUTE` efectivos, el uso de `auth.uid()` y el comportamiento real de cada función existente y nueva del Catálogo y de Pedidos, y SHALL registrar el resultado con la fecha de la revisión. IF la revisión no se ha ejecutado, THEN THE Sistema SHALL tratar el despliegue como no permitido.

---

### Requisito 19 — Código interno (SKU)

**Historia de usuario:** Como Administrador, quiero asignar un código interno opcional a cada producto, para identificarlo y encontrarlo sin ambigüedad aunque dos productos tengan nombres parecidos.

#### Criterios de aceptación

1. THE Formulario_Producto SHALL presentar el campo SKU como opcional, tanto al registrar como al editar un Producto, y THE funciones `crear_producto` y `editar_producto` SHALL aceptar un SKU opcional **(Decisión S8)**.
2. THE Base_Datos SHALL aceptar como SKU una cadena de 1 a 40 caracteres, medida tras eliminar los espacios exteriores, formada solo por letras ASCII (`A-Z`, `a-z`), dígitos (`0-9`), guion (`-`) y guion bajo (`_`), SHALL tratar un SKU ausente, vacío o compuesto solo por espacios como Producto sin SKU, y SHALL almacenar el SKU sin los espacios exteriores y conservando las mayúsculas y minúsculas escritas **(Decisión S8)**.
3. IF el SKU recibido por `crear_producto` o `editar_producto` tiene más de 40 caracteres tras eliminar los espacios exteriores, contiene espacios interiores o contiene caracteres distintos de los permitidos en el criterio 2, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de SKU inválido, SHALL conservar sin cambios el Producto (o no crear ninguno en el alta) y THE Formulario_Producto SHALL mostrar un mensaje en español que indique el formato permitido (1 a 40 caracteres: letras, dígitos, guion y guion bajo) y conservar los valores capturados.
4. IF el SKU recibido por `crear_producto` o `editar_producto` coincide con el SKU de otro Producto del mismo Negocio, activo o inactivo, sin distinguir mayúsculas y sin espacios exteriores, THEN THE Base_Datos SHALL rechazar la operación con un Código_Error de SKU duplicado, SHALL conservar sin cambios los datos (sin crear Producto en el alta ni modificar ningún campo en la edición) y THE Formulario_Producto SHALL mostrar un mensaje en español que indique que el SKU ya existe en el Negocio y conservar los valores capturados.
5. THE Base_Datos SHALL aplicar la unicidad del SKU del criterio 4 mediante una restricción de integridad que impida dos SKU iguales en el mismo Negocio aunque dos operaciones se ejecuten de forma simultánea, y SHALL no comparar SKU de Negocios distintos **(Decisión S8)**.
6. WHEN el Administrador guarda la edición de un Producto, THE función `editar_producto` SHALL permitir asignar un SKU a un Producto que no lo tenía, cambiar el SKU existente o quitarlo (enviarlo vacío o ausente), y SHALL no tratar el SKU del propio Producto como duplicado, incluso si solo cambian sus mayúsculas o minúsculas.
7. WHEN un Producto inactivo recibe una edición de SKU, THE función `editar_producto` SHALL aplicar las mismas validaciones de formato y unicidad de los criterios 2 a 4, y WHEN un Producto se reactiva, THE Base_Datos SHALL conservar su SKU sin cambios.
8. IF el usuario que invoca `crear_producto` o `editar_producto` con un SKU no tiene el Rol `administrador`, THEN THE Base_Datos SHALL rechazar la operación con el Código_Error de permiso insuficiente definido para el módulo y SHALL conservar sin cambios los datos, sin revelar si el SKU existe en el Negocio.
9. THE Pantalla_Catálogo SHALL mostrar el SKU de cada Producto en la lista, o el texto `Sin SKU` cuando no tiene, tanto a Administradores como a Empleados.
10. WHEN el Usuario escribe en el campo de búsqueda, THE Pantalla_Catálogo SHALL incluir entre los resultados los Productos cuyo SKU contenga cada una de las palabras escritas, con la misma normalización del Requisito 5.3, además de los Productos cuyo nombre las contenga.
11. WHEN la función `editar_producto` cambia únicamente el SKU de un Producto, THE Base_Datos SHALL conservar sin cambios el Precio_Vigente y el Historial_Precios, SHALL no crear ningún Registro_Precio y SHALL actualizar la fecha de última modificación del Producto.
12. THE Sistema SHALL no generar SKU de forma automática ni incluir códigos de barras ni lectores de códigos en este módulo **(Decisión S8)**.
