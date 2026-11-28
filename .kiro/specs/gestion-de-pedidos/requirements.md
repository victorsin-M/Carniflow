# Requirements Document

## Introduction

CarniFlow es una aplicación web desktop-first para gestionar pedidos y entregas en carnicerías pequeñas y medianas de México. Este documento describe los requisitos funcionales del módulo **Gestión de Pedidos**, el cual permite a los empleados autenticados registrar, consultar, filtrar, editar y actualizar el estado de los pedidos del día. Los datos se persisten en PostgreSQL a través de Supabase, lo que habilita el acceso compartido entre varios empleados de la misma carnicería desde cualquier navegador. La interfaz opera completamente en español. Por ahora la aplicación se orienta a usuarios de habla hispana en México, por lo que el documento declara el idioma español y no admite la traducción automática del navegador.

## Glossary

- **Formulario_Pedido**: Componente de interfaz que el Empleado utiliza para capturar los datos de un nuevo pedido o editar uno existente.
- **Lista_Pedidos**: Componente de interfaz que muestra el conjunto de pedidos registrados, con controles de búsqueda y filtrado.
- **Base_Datos**: Mecanismo de persistencia basado en PostgreSQL gestionado por Supabase, accesible mediante la API de Supabase.
- **Folio**: Identificador único e incremental asignado automáticamente a cada pedido al momento de guardarse, generado de forma atómica en PostgreSQL para garantizar unicidad por Negocio.
- **Folio_Atómico**: Mecanismo de generación de Folio implementado como una función SQL en PostgreSQL con `RETURNING`, que garantiza que dos operaciones concurrentes nunca produzcan el mismo número para el mismo Negocio.
- **Empleado**: Persona autenticada que utiliza CarniFlow en la carnicería para registrar y gestionar pedidos. Corresponde a un usuario registrado en Supabase Auth.
- **Negocio**: Carnicería registrada en CarniFlow. Cada Negocio tiene sus propios pedidos y Empleados; los datos de un Negocio no son visibles para Empleados de otro Negocio.
- **Sesión**: Estado de autenticación activo de un Empleado, establecido tras un inicio de sesión exitoso con Supabase Auth y persistido en el navegador hasta que el Empleado cierra sesión o la sesión expira.
- **Supabase**: Plataforma backend-as-a-service que provee base de datos PostgreSQL, autenticación, políticas de seguridad a nivel de fila (RLS) y comunicación en tiempo real mediante Supabase Realtime.
- **RLS**: Row Level Security — políticas de seguridad aplicadas directamente en PostgreSQL que restringen qué filas puede leer o modificar cada Empleado autenticado, sin importar cómo se acceda a la base de datos.
- **Membresía**: Registro en la tabla `empleados_negocios` que asocia el `id` de un Empleado en Supabase Auth con el `id` de un Negocio. Es la única fuente autorizada de verdad para determinar a qué Negocio pertenece un Empleado. Ningún Empleado puede crear, modificar ni eliminar su propia Membresía; su gestión es exclusivamente administrativa.
- **Estado_Pedido**: Valor que indica la etapa actual de un pedido. Los únicos valores válidos en este módulo son `pendiente` y `preparado`.
- **Tipo_Entrega**: Modalidad de entrega del pedido. Los únicos valores válidos son `A domicilio` y `Recoger en tienda`.
- **Importe_Pendiente**: Estado especial del campo importe que indica que el monto no ha sido confirmado aún. No equivale a $0.
- **Zona_Entrega**: Área geográfica asignada al pedido cuando el Tipo_Entrega es `A domicilio`.

---

## Requirements

### Requisito 1 — Registro de un pedido nuevo

**Historia de usuario:** Como Empleado autenticado, quiero registrar un nuevo pedido con los datos del cliente, productos y forma de entrega, para tener un seguimiento centralizado desde el momento de la recepción.

#### Criterios de aceptación

1. THE Formulario_Pedido SHALL presentar los siguientes campos: nombre del cliente, teléfono, tipo de entrega, dirección de entrega, zona de entrega, productos y cantidades, importe total, forma de pago y observaciones. Los campos siempre obligatorios son: nombre del cliente, tipo de entrega, productos y cantidades y forma de pago. Los campos obligatorios únicamente cuando el Tipo_Entrega es `A domicilio` son: dirección de entrega y zona de entrega. Los campos opcionales son: teléfono, importe total (puede quedar como Importe_Pendiente) y observaciones.
2. WHEN el Empleado selecciona el tipo de entrega `A domicilio`, THE Formulario_Pedido SHALL mostrar y requerir los campos dirección de entrega y zona de entrega.
3. WHEN el Empleado selecciona el tipo de entrega `Recoger en tienda`, THE Formulario_Pedido SHALL ocultar los campos dirección de entrega y zona de entrega.
4. WHEN el Empleado deja el campo importe total en blanco y guarda el pedido, THE Base_Datos SHALL almacenar el importe con valor nulo que representa el estado Importe_Pendiente.
5. WHEN el Empleado captura un valor numérico mayor que cero en el campo importe total y guarda el pedido, THE Base_Datos SHALL almacenar ese valor como importe confirmado del pedido.
6. WHEN el Empleado guarda un pedido válido, THE Base_Datos SHALL asignar al pedido un Folio_Atómico único e incremental por Negocio, registrar la fecha y hora de recepción de forma automática y asignar el Estado_Pedido inicial `pendiente`.
7. WHEN el Empleado guarda un pedido válido, THE Formulario_Pedido SHALL limpiar todos sus campos para permitir el registro de un nuevo pedido.
8. WHEN el Empleado guarda un pedido válido, THE Lista_Pedidos SHALL reflejar el nuevo pedido de forma inmediata sin requerir recarga manual de página.

---

### Requisito 2 — Validación de campos obligatorios

**Historia de usuario:** Como Empleado, quiero que el sistema me indique qué campos son obligatorios y estén incompletos, para no guardar pedidos con información insuficiente.

#### Criterios de aceptación

1. WHEN el Empleado intenta guardar el formulario con campos obligatorios vacíos, THE Formulario_Pedido SHALL mostrar un mensaje de error junto a cada campo que incumpla la validación —incluyendo los siempre obligatorios (nombre del cliente, tipo de entrega, productos y cantidades y forma de pago) y los condicionales para `A domicilio` (dirección de entrega y zona de entrega)— sin enviar los datos a la Base_Datos.
2. WHEN el tipo de entrega seleccionado es `A domicilio` y el Empleado intenta guardar sin dirección de entrega o sin zona de entrega, THE Formulario_Pedido SHALL tratar ambos campos como obligatorios y mostrar el error correspondiente.
3. WHEN el tipo de entrega seleccionado es `Recoger en tienda`, THE Formulario_Pedido SHALL excluir dirección de entrega y zona de entrega de la validación de campos obligatorios.
4. WHEN el Empleado captura un valor en el campo importe total que no sea un número mayor que cero, THE Formulario_Pedido SHALL mostrar un mensaje de error en ese campo e impedir el envío del formulario.
5. WHILE el Formulario_Pedido contiene al menos un error de validación activo, THE Formulario_Pedido SHALL mantener deshabilitada la acción de guardar.
6. WHEN el Empleado corrige el valor de un campo que tenía un error de validación, THE Formulario_Pedido SHALL eliminar el mensaje de error de ese campo de forma inmediata.

---

### Requisito 3 — Lista de pedidos

**Historia de usuario:** Como Empleado autenticado, quiero ver todos los pedidos del día en una lista clara y actualizada, para conocer rápidamente el estado del trabajo en la carnicería.

#### Criterios de aceptación

1. THE Lista_Pedidos SHALL mostrar los siguientes datos por cada pedido: folio, hora de recepción, nombre del cliente, zona de entrega (o el literal `Tienda` cuando el Tipo_Entrega es `Recoger en tienda`), resumen de productos y Estado_Pedido.
2. THE Lista_Pedidos SHALL ordenar los pedidos de más reciente a más antiguo según la fecha y hora de recepción.
3. WHEN el Empleado guarda un pedido nuevo o modifica uno existente, THE Lista_Pedidos SHALL reflejar el cambio de forma inmediata.
4. WHEN no existen pedidos registrados para el Negocio activo o los filtros activos no producen resultados, THE Lista_Pedidos SHALL mostrar un mensaje informativo en lugar de una lista vacía sin contexto.
5. THE Sistema SHALL declarar el español (`lang="es"`) como idioma del documento y SHALL indicar al navegador que no traduzca automáticamente la interfaz (`translate="no"`), porque la aplicación se orienta actualmente a usuarios de habla hispana en México.

---

### Requisito 4 — Búsqueda de pedidos

**Historia de usuario:** Como Empleado, quiero buscar pedidos por nombre del cliente o folio, para localizar rápidamente un pedido específico.

#### Criterios de aceptación

1. THE Lista_Pedidos SHALL incluir un campo de búsqueda de texto libre.
2. WHEN el Empleado escribe en el campo de búsqueda, THE Lista_Pedidos SHALL filtrar los pedidos ya cargados sin realizar nuevas consultas a la Base_Datos: IF el texto está formado solo por dígitos, con un `#` opcional delante, THEN SHALL mostrar únicamente el pedido cuyo folio tenga exactamente ese valor numérico, ignorando los ceros iniciales ("7", "07", "0007" y "#7" encuentran solo el folio 7); en cualquier otro caso SHALL mostrar los pedidos cuyo nombre de cliente contenga cada una de las palabras escritas, en cualquier orden.
3. WHEN la búsqueda activa no coincide con ningún pedido, THE Lista_Pedidos SHALL mostrar un mensaje informativo indicando la ausencia de resultados.
4. WHEN el campo de búsqueda está vacío, THE Lista_Pedidos SHALL mostrar todos los pedidos del Negocio sin aplicar filtro de texto.
5. WHEN el Empleado escribe en el campo de búsqueda y existen filtros de zona o de Estado_Pedido activos, THE Lista_Pedidos SHALL mostrar únicamente los pedidos que cumplan simultáneamente el texto de búsqueda y todos los filtros de zona y estado activos.
6. THE Sistema SHALL comparar la búsqueda sin distinguir mayúsculas y minúsculas, tildes ni diéresis, y SHALL tratar la letra ñ como distinta de la n, tanto si llega compuesta como descompuesta; los espacios repetidos y los exteriores SHALL ignorarse.
7. THE campo de búsqueda SHALL aceptar como máximo 50 caracteres y SHALL conservar el texto tal como lo escribió el Empleado; un texto formado solo por espacios o solo por `#` SHALL tratarse como una búsqueda vacía.
8. WHEN el campo de búsqueda tiene texto, THE Lista_Pedidos SHALL ofrecer la acción "Limpiar búsqueda"; WHEN el Empleado la activa o pulsa Escape en el campo, THE Lista_Pedidos SHALL vaciar la búsqueda y dejar el foco en el campo.
9. WHEN la búsqueda activa no produce resultados y el Negocio tiene pedidos, THE Lista_Pedidos SHALL mostrar un mensaje informativo que indique si no coincide ningún pedido o ningún pedido del Estado_Pedido seleccionado; si el Negocio no tiene ningún pedido SHALL mostrar "No hay pedidos registrados.".
10. WHEN el Empleado registra o edita un pedido que no aparece en la vista por la búsqueda o el filtro de Estado_Pedido activos, THE Lista_Pedidos SHALL conservar la búsqueda y el filtro y SHALL mostrar un aviso de que la operación se completó y de por qué el pedido no aparece; WHEN el Empleado cambia después la búsqueda o el filtro, THE Lista_Pedidos SHALL retirar ese aviso sin retirar errores ni otros mensajes.
11. WHEN el Empleado cambia la búsqueda, THE Sistema SHALL cerrar una confirmación de marcar como preparado que no se esté procesando, SHALL permitir que una operación en curso termine sin liberar su bloqueo, SHALL no mover el foco fuera del campo y SHALL validar crear, editar y marcar contra la lista completa del Negocio.
12. THE Sistema SHALL conservar la búsqueda durante las recargas de la lista del mismo Empleado y SHALL vaciarla al cambiar el Empleado de la Sesión o al cerrarse la Sesión, sin aplicar a la nueva Sesión la búsqueda de la anterior.
13. WHEN cambian la búsqueda o el filtro de Estado_Pedido, THE Lista_Pedidos SHALL anunciar a los lectores de pantalla el número de resultados tras una pausa breve y sin repetir el anuncio si el número no cambia; con cero resultados SHALL comunicarlo mediante el mensaje informativo de la lista.

---

### Requisito 5 — Filtrado por zona y estado

**Historia de usuario:** Como Empleado, quiero filtrar la lista de pedidos por zona de entrega y por estado, para enfocarme en los pedidos que me corresponde atender en cada momento.

#### Criterios de aceptación

1. THE Lista_Pedidos SHALL incluir un selector de zona de entrega y un selector de Estado_Pedido como controles de filtrado.
2. WHEN el Empleado selecciona una zona en el selector de zona, THE Lista_Pedidos SHALL mostrar únicamente los pedidos que correspondan a esa zona del Negocio activo.
3. WHEN el Empleado selecciona un estado en el selector de estado, THE Lista_Pedidos SHALL mostrar únicamente los pedidos que tengan ese Estado_Pedido.
4. WHEN el Empleado aplica simultáneamente un filtro de zona y un filtro de estado, THE Lista_Pedidos SHALL mostrar únicamente los pedidos que cumplan ambas condiciones al mismo tiempo.
5. WHEN el Empleado selecciona la opción `Todas las zonas` en el selector de zona o la opción `Todos` en el selector de estado, THE Lista_Pedidos SHALL eliminar el filtro correspondiente y mostrar pedidos de todas las zonas o de todos los estados del Negocio, respectivamente.
6. WHEN los filtros activos no producen resultados, THE Lista_Pedidos SHALL mostrar un mensaje informativo indicando la ausencia de resultados.
7. THE Lista_Pedidos SHALL ofrecer el filtro de Estado_Pedido como un grupo de tres opciones excluyentes, "Todos", "Pendientes" y "Preparados", con "Todos" seleccionada al iniciar cada Sesión; el filtro elegido SHALL no guardarse entre Sesiones.
8. WHEN el Empleado cambia el filtro de Estado_Pedido, THE Lista_Pedidos SHALL filtrar los pedidos ya cargados sin realizar nuevas consultas a la Base_Datos y conservando el orden de más reciente a más antiguo.
9. WHILE la lista se carga por primera vez, existe un error de carga, la Sesión no está activa o la cuenta del Empleado no tiene Negocio asociado, THE Lista_Pedidos SHALL no mostrar los filtros de Estado_Pedido y de Zona_Entrega ni la búsqueda; WHILE se recarga la lista del mismo Empleado tras una carga correcta, THE Lista_Pedidos SHALL mantenerlos visibles con las opciones y el texto elegidos, para no quitar el foco al Empleado.
10. WHEN el filtro de Estado_Pedido no produce resultados, THE Lista_Pedidos SHALL mostrar el mensaje informativo "No hay pedidos pendientes." o "No hay pedidos preparados.", sin presentarlo como un error; si el Negocio no tiene ningún pedido SHALL mostrar "No hay pedidos registrados.".
11. WHEN el Empleado cambia el filtro de Estado_Pedido, THE Sistema SHALL cerrar una confirmación de marcar como preparado que no se esté procesando, SHALL permitir que una operación en curso termine sin interrumpirla ni liberar su bloqueo, y SHALL validar crear, editar y marcar contra la lista completa del Negocio, no contra la vista filtrada.
12. WHEN el Empleado registra un pedido nuevo con la opción "Preparados" seleccionada, THE Lista_Pedidos SHALL conservar el filtro y mostrar un aviso de que el pedido se registró y está en Pendientes; WHEN el Empleado cambia después a otra opción, THE Lista_Pedidos SHALL retirar ese aviso sin retirar errores ni otros mensajes.
13. THE Lista_Pedidos SHALL presentar el filtro de Estado_Pedido operable con teclado como un grupo de botones de opción (una sola parada de tabulación y flechas para cambiar de opción), SHALL indicar la opción seleccionada con un medio adicional al color y, WHEN un cambio de filtro hace desaparecer la confirmación que tenía el foco, SHALL llevar el foco a la opción seleccionada; IF el foco está en otro control, THEN THE Lista_Pedidos SHALL no moverlo.
14. WHEN cambia el Empleado de la Sesión o se cierra la Sesión, THE Lista_Pedidos SHALL restablecer el filtro de Estado_Pedido a "Todos" y SHALL no aplicar a la nueva Sesión el filtro de la anterior.
15. THE Lista_Pedidos SHALL ofrecer el filtro de Zona_Entrega como un selector nativo con la etiqueta visible "Zona de entrega", cuya primera opción es "Todas las zonas", seleccionada al iniciar cada Sesión, seguida de las zonas presentes en los pedidos cargados en orden alfabético español y, al final, la opción "Recoger en tienda" si hay pedidos con Tipo_Entrega `Recoger en tienda`.
16. THE Sistema SHALL agrupar como una misma Zona_Entrega los textos que solo difieran en mayúsculas, tildes, diéresis o espacios, SHALL tratar la letra ñ como distinta de la n y SHALL mostrar cada zona con la grafía del pedido más reciente, sin modificar el texto almacenado en la Base_Datos.
17. THE Sistema SHALL distinguir la opción "Recoger en tienda", que agrupa los pedidos con Tipo_Entrega `Recoger en tienda`, de una Zona_Entrega escrita "Tienda" en un pedido a domicilio; los pedidos a domicilio sin Zona_Entrega SHALL aparecer solo con "Todas las zonas".
18. WHEN el Empleado cambia el filtro de Zona_Entrega, THE Lista_Pedidos SHALL filtrar los pedidos ya cargados sin consultas nuevas a la Base_Datos, conservando el orden y combinando la zona con el filtro de Estado_Pedido y la búsqueda; THE Sistema SHALL cerrar una confirmación de marcar como preparado que no se esté procesando, SHALL permitir que una operación en curso termine sin liberar su bloqueo y SHALL validar crear, editar y marcar contra la lista completa del Negocio.
19. IF la Zona_Entrega seleccionada deja de tener pedidos, THEN THE Lista_Pedidos SHALL mantenerla seleccionada y visible en el selector con la indicación "(sin pedidos)" hasta que el Empleado elija otra opción.
20. WHEN el filtro de Zona_Entrega está activo y la combinación de filtros no produce resultados, THE Lista_Pedidos SHALL mostrar el mensaje informativo "Ningún pedido coincide con los filtros aplicados."; WHEN el Empleado registra o edita un pedido que queda oculto por la zona seleccionada, THE Lista_Pedidos SHALL mostrar un aviso de que la operación se completó y no coincide con los filtros actuales, conservando los filtros, y SHALL retirarlo cuando cambien la zona, el estado o la búsqueda.
21. THE Sistema SHALL conservar el filtro de Zona_Entrega durante las recargas de la lista del mismo Empleado y SHALL restablecerlo a "Todas las zonas" al cambiar el Empleado de la Sesión o al cerrarse la Sesión, sin aplicar a la nueva Sesión la zona de la anterior.

---

### Requisito 6 — Cambio de estado a preparado

**Historia de usuario:** Como Empleado, quiero marcar un pedido como preparado directamente desde la lista, para indicar que el pedido ya está listo para ser entregado o retirado.

#### Criterios de aceptación

1. WHEN un pedido tiene Estado_Pedido `pendiente`, THE Lista_Pedidos SHALL presentar una acción que permita al Empleado cambiar su estado a `preparado`.
2. WHEN el Empleado ejecuta la acción de marcar como preparado sobre un pedido `pendiente`, THE Base_Datos SHALL actualizar el Estado_Pedido del pedido a `preparado` y THE Lista_Pedidos SHALL reflejar el cambio de forma inmediata.
3. THE Lista_Pedidos SHALL aplicar una distinción visual diferenciada a los pedidos con Estado_Pedido `preparado` respecto a los pedidos con Estado_Pedido `pendiente`.
4. WHEN un pedido tiene Estado_Pedido `preparado`, THE Lista_Pedidos SHALL no presentar la acción de marcar como preparado para ese pedido (ni la de edición, ver Requisito 7.5).
5. WHEN el Empleado activa la acción de marcar como preparado, THE Lista_Pedidos SHALL mostrar en la misma fila una confirmación con las opciones "Confirmar" y "Cancelar", y THE Sistema SHALL no modificar el pedido hasta que el Empleado pulse "Confirmar"; si el Empleado pulsa "Cancelar" o la tecla Escape, el pedido SHALL permanecer sin cambios.
6. WHEN el Empleado confirma la acción, THE Base_Datos SHALL aplicar el cambio exclusivamente mediante la función SQL `marcar_pedido_preparado`, que recibe solo el identificador del pedido y en una única transacción verifica la Sesión y la Membresía del Empleado, comprueba que el pedido pertenece a su Negocio y sigue en Estado_Pedido `pendiente` y actualiza únicamente el Estado_Pedido; el cliente SHALL no enviar el Negocio ni el estado.
7. IF el pedido ya no existe, pertenece a otro Negocio o ya está en Estado_Pedido `preparado`, THEN THE Sistema SHALL rechazar la operación con un mensaje que no revele si existen pedidos de otros Negocios, no mostrar un mensaje de éxito y actualizar la Lista_Pedidos.
8. WHILE se está marcando un pedido como preparado, THE Sistema SHALL impedir una segunda solicitud de marcado y cualquier edición de ese mismo pedido, y mostrar un estado de espera.
9. WHEN el servidor confirma el cambio, THE Lista_Pedidos SHALL mostrar el mensaje "Pedido #XXXX marcado como preparado." con el folio real y mover el foco a ese mensaje, sin recargar la página.
10. IF el resultado de la operación es incierto (sin confirmación del servidor o fallo de conexión), o la Sesión cambia o se cierra mientras se procesa, THEN THE Sistema SHALL no afirmar que el pedido quedó preparado ni reintentar automáticamente; en el caso incierto SHALL actualizar la Lista_Pedidos, y en el cambio de Sesión SHALL no mostrar el resultado a la nueva Sesión.

---

### Requisito 7 — Edición de un pedido existente

**Historia de usuario:** Como Empleado, quiero editar los datos de un pedido pendiente, para corregir información capturada de forma incorrecta.

#### Criterios de aceptación

1. WHEN un pedido tiene Estado_Pedido `pendiente`, THE Lista_Pedidos SHALL presentar una acción que permita al Empleado acceder a la edición de ese pedido.
2. WHEN el Empleado accede a la edición de un pedido `pendiente`, THE Formulario_Pedido SHALL cargar los valores actuales del pedido en los campos editables: nombre del cliente, teléfono, tipo de entrega, dirección de entrega, zona de entrega, productos y cantidades, importe total, forma de pago y observaciones.
3. WHEN el Empleado guarda los cambios en la edición, THE Formulario_Pedido SHALL aplicar las mismas reglas de validación descritas en el Requisito 2.
4. WHEN el Empleado guarda una edición válida, THE Base_Datos SHALL persistir los valores actualizados y THE Lista_Pedidos SHALL reflejar los cambios de forma inmediata.
5. WHEN un pedido tiene Estado_Pedido `preparado`, THE Lista_Pedidos SHALL no presentar la acción de edición para ese pedido.
6. WHEN el Empleado guarda una edición válida, THE Base_Datos SHALL aplicar los cambios exclusivamente mediante la función SQL `editar_pedido`, que en una única transacción verifica la Sesión y la Membresía del Empleado, comprueba que el pedido pertenece a su Negocio y sigue en Estado_Pedido `pendiente`, valida los datos con las mismas reglas del Requisito 2 y actualiza solo los campos editables; el folio, la fecha y hora de recepción, el Estado_Pedido y el Negocio del pedido SHALL permanecer sin cambios.
7. IF el pedido ya no existe, pertenece a otro Negocio o ya no está en Estado_Pedido `pendiente`, THEN THE Sistema SHALL rechazar la edición con un mensaje que no revele si existen pedidos de otros Negocios, mantener abierto el Formulario_Pedido con los datos escritos por el Empleado y actualizar la Lista_Pedidos.
8. WHILE se está guardando la edición de un pedido, THE Formulario_Pedido SHALL impedir un segundo envío de ese mismo pedido.

---

### Requisito 8 — Autenticación de empleados

**Historia de usuario:** Como Empleado, quiero iniciar sesión con mi correo electrónico y contraseña, para acceder de forma segura a los pedidos de mi carnicería desde cualquier navegador.

#### Criterios de aceptación

1. THE Sistema SHALL presentar una pantalla de inicio de sesión con campos de correo electrónico y contraseña antes de mostrar cualquier módulo funcional.
2. WHEN el Empleado introduce credenciales válidas y confirma el inicio de sesión, THE Sistema SHALL establecer una Sesión activa mediante Supabase Auth y redirigir al Empleado a la Lista_Pedidos del Negocio que le corresponde.
3. WHEN el Empleado introduce credenciales incorrectas, THE Sistema SHALL mostrar un mensaje de error descriptivo e impedir el acceso al módulo de pedidos.
4. WHILE el Empleado tiene una Sesión activa, THE Sistema SHALL mantener el acceso entre recargas de página sin requerir un nuevo inicio de sesión.
5. WHEN el Empleado cierra sesión, THE Sistema SHALL invalidar la Sesión activa y redirigir a la pantalla de inicio de sesión.
6. WHEN un usuario no autenticado intenta acceder a cualquier ruta del módulo de pedidos, THE Sistema SHALL redirigir a la pantalla de inicio de sesión.
7. IF la Sesión del Empleado expira durante el uso de la aplicación, THEN THE Sistema SHALL redirigir al Empleado a la pantalla de inicio de sesión con un mensaje informativo indicando que la sesión ha expirado.
8. WHEN el Empleado cierra sesión voluntariamente, THE Sistema SHALL cerrar únicamente la Sesión del navegador actual, sin cerrar las Sesiones del mismo Empleado en otros navegadores o dispositivos.
9. IF la Sesión local se cerró pero no se pudo confirmar la revocación en el servidor, THEN THE Sistema SHALL tratar el cierre como correcto y redirigir a la pantalla de inicio de sesión sin mostrar un error.

---

### Requisito 9 — Persistencia compartida en la nube

**Historia de usuario:** Como Empleado, quiero que los pedidos se guarden en la nube y estén disponibles para todos los empleados de la carnicería, para no perder información si el navegador se recarga y para que el equipo trabaje con datos en común.

#### Criterios de aceptación

1. THE Base_Datos SHALL almacenar todos los pedidos de cada Negocio en PostgreSQL a través de Supabase, de forma que todos los Empleados del mismo Negocio puedan acceder a los mismos datos.
2. WHEN la aplicación se inicializa con una Sesión activa, THE Sistema SHALL consultar los pedidos del Negocio del Empleado desde la Base_Datos y cargarlos en la Lista_Pedidos antes de mostrar la interfaz funcional.
3. THE Base_Datos SHALL aplicar políticas RLS que garanticen que cada Empleado solo pueda leer y modificar los pedidos del Negocio al que pertenece, verificando la pertenencia exclusivamente mediante la tabla `empleados_negocios` usando `auth.uid()`, sin depender de metadatos del usuario que el propio Empleado pueda modificar.
4. THE Sistema SHALL utilizar únicamente la clave pública (anon key) de Supabase en el código del frontend; ninguna clave secreta deberá estar presente en el código fuente ni en variables de entorno accesibles al navegador.
5. THE Base_Datos SHALL crear cada pedido mediante la función SQL `crear_pedido`, que en una única transacción verifica la Membresía del Empleado, bloquea el contador del Negocio con `SELECT ... FOR UPDATE`, incrementa el folio e inserta el pedido, garantizando que dos Empleados concurrentes del mismo Negocio reciban folios distintos y consecutivos y que ningún Empleado pueda crear pedidos en un Negocio al que no pertenezca.
6. FOR ALL pedidos almacenados en la Base_Datos, el esquema de la tabla SHALL preservar sin pérdida todos los campos del modelo de pedido: folio, fecha y hora de recepción, datos del cliente, tipo de entrega, dirección, zona, productos, importe (nulo o numérico), forma de pago, observaciones y estado.
7. THE Sistema SHALL incluir migraciones SQL versionadas y reproducibles que definan las tablas (`negocios`, `empleados_negocios`, `pedidos`), índices, políticas RLS, funciones SQL (`crear_pedido`, `editar_pedido`) y sus privilegios de ejecución, de forma que cualquier desarrollador pueda recrear el esquema desde cero ejecutando las migraciones en orden.

---

### Requisito 10 — Sincronización entre empleados

**Historia de usuario:** Como Empleado, quiero que la lista de pedidos se actualice cuando otro empleado registra o modifica un pedido, para que todo el equipo trabaje siempre con información al día.

#### Criterios de aceptación

1. WHILE el Empleado tiene la Lista_Pedidos abierta, THE Sistema SHALL detectar nuevos pedidos o cambios de estado realizados por otros Empleados del mismo Negocio y reflejarlos en la Lista_Pedidos sin que el Empleado tenga que recargar manualmente la página.
2. THE Sistema SHALL implementar la sincronización mediante Supabase Realtime o bien mediante un mecanismo de actualización periódica automática con un intervalo no mayor a 30 segundos.
3. WHEN el Sistema recibe una actualización de otro Empleado y la incorpora en la Lista_Pedidos, THE Lista_Pedidos SHALL mantener los filtros y el texto de búsqueda activos sin reiniciarlos.
4. IF la conexión con Supabase se interrumpe mientras el Empleado tiene la aplicación abierta, THEN THE Sistema SHALL mostrar un indicador visual que informe al Empleado que los datos podrían no estar actualizados.
5. WHEN la conexión con Supabase se restablece tras una interrupción, THE Sistema SHALL sincronizar los pedidos automáticamente y ocultar el indicador de desconexión.
6. WHEN el Sistema recibe en tiempo real uno o más pedidos nuevos creados por otro Empleado en otra Sesión, THE Lista_Pedidos SHALL mostrar un aviso visible debajo de la búsqueda y los filtros con el mismo texto que el anuncio para lectores de pantalla, agrupando los pedidos recibidos en un intervalo de 500 ms.
7. THE Sistema SHALL retirar el aviso visible de pedidos nuevos a los 8 segundos de mostrarlo.
8. IF el pedido nuevo fue creado en la misma Sesión o llega durante la carga inicial, THEN THE Sistema SHALL omitir el aviso visible y el anuncio para ese pedido.
9. THE Sistema SHALL ocultar el aviso visible a los lectores de pantalla, que reciben el anuncio solo por la región accesible, y SHALL mantener el aviso sin recibir el foco ni alterar los filtros activos.
10. WHEN cambia la Sesión, THE Sistema SHALL retirar el aviso visible de la Sesión anterior.
11. WHEN el navegador indica que perdió la conexión de red, THE Sistema SHALL mostrar de inmediato el indicador de desconexión, conservando la Lista_Pedidos, los filtros y los formularios, sin esperar a que el canal en tiempo real detecte la pérdida, y SHALL suspender los reintentos y las resincronizaciones hasta que el navegador indique que recuperó la conexión.
12. WHEN el navegador indica que recuperó la conexión de red, THE Sistema SHALL resincronizar los pedidos y SHALL considerar la conexión recuperada solo cuando el canal en tiempo real esté conectado y la resincronización haya terminado correctamente.
