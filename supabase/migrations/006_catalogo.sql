-- =============================================================================
-- Migración 006: Catálogo de productos y precios (esquema y seguridad)
--
-- NO EJECUTAR sin autorización expresa de la usuaria. Esta migración no se ha
-- ejecutado contra ninguna base de datos.
--
-- Qué hace esta parte (tarea 1.2):
--   1. Añade el rol (administrador / empleado) a la membresía. Las membresías
--      existentes quedan como 'empleado'; ninguna se promueve.
--   2. Crea la función de normalización de texto del catálogo.
--   3. Crea las funciones auxiliares de membresía (membresia_actual y
--      es_administrador), que usan las políticas RLS.
--   4. Crea las tablas categorias, productos y registros_precio con sus
--      restricciones de integridad e índices únicos parciales.
--   5. Activa y fuerza RLS, crea las políticas de lectura y deja a los roles de
--      cliente sin ninguna escritura directa.
--   6. Verifica el resultado (bloque DO); si algo falla, se revierte todo.
--
-- Qué añade la tarea 1.3 en este mismo archivo (secciones 12 a 20):
--   funciones de escritura y de historial, triggers de inmutabilidad del
--   historial (UPDATE, DELETE y TRUNCATE; un propietario administrativo aún
--   puede deshabilitarlos con DDL autorizado), bloque de verificación final y
--   NOTIFY pgrst.
--
-- Qué NO hace: no modifica pedidos, negocios, negocio_del_empleado ni ninguna
-- función de pedidos; no modifica filas de empleados_negocios salvo el valor
-- por omisión de la columna nueva; no crea usuarios ni negocios; no asigna
-- administradores (eso es un procedimiento administrativo aparte, fuera del
-- navegador).
--
-- Requisitos previos: migraciones 001 a 005 ya ejecutadas. Si faltan, el bloque
-- de la sección 0 aborta con REQUISITO_FALTANTE antes de crear nada. Es
-- idempotente: se puede volver a ejecutar sin duplicar objetos ni cambiar datos
-- (columna, tablas, restricciones nombradas, índices, políticas y trigger se
-- recrean o se omiten; las funciones usan CREATE OR REPLACE con el mismo tipo de
-- retorno; ninguna fila se modifica).
--
-- Orden del procedimiento de integración (ver design.md, tasks.md 4.2 a 4.8):
--   (1) diagnósticos previos de solo lectura
--       (supabase/diagnosticos/006_diagnosticos_previos.sql);
--   (2) aplicación individual de ESTA migración (006);
--   (3) verificación de solo lectura, Parte A de
--       supabase/diagnosticos/006_verificacion_posterior.sql;
--   (4) aplicación individual de 007;
--   (5) verificación de solo lectura (Parte A otra vez);
--   (6) asignación autorizada del primer administrador
--       (supabase/admin/asignar_primer_administrador.sql);
--   (7) creación autorizada de usuarios y negocios de prueba;
--   (8) pruebas de comportamiento (Parte B), aislamiento y concurrencia;
--   (9) regresión de Pedidos;
--   (10) validación manual del Catálogo.
--
-- Si la ejecución falla en el SQL Editor, la transacción se revierte sola; si
-- el editor deja la sesión en estado de transacción abortada, ejecutar
-- ROLLBACK; antes de continuar.
--
-- Nota de mantenimiento: si en el futuro cambiara el tipo de retorno de alguna
-- función de este archivo ya desplegada, CREATE OR REPLACE FUNCTION falla (no
-- permite cambiar el tipo de retorno); habría que usar DROP FUNCTION explícito
-- en una migración nueva. Con las definiciones actuales, repetir 006 es seguro.
--
-- Seguridad de escritura: ningún rol de cliente (anon, authenticated) recibe
-- INSERT, UPDATE ni DELETE sobre las tablas del catálogo ni sobre
-- empleados_negocios. Toda escritura del catálogo pasa por funciones
-- SECURITY DEFINER (tarea 1.3). Por eso un cliente tampoco puede modificar la
-- columna rol: no existe GRANT UPDATE (ni por tabla ni por columna) ni política
-- de escritura que lo permita.
-- =============================================================================

BEGIN;


-- -----------------------------------------------------------------------------
-- 0. Requisitos previos (migraciones 001 a 005 y roles de Supabase)
--    Falla con un mensaje claro, antes de crear nada, si falta algo. Solo lee
--    el catálogo del sistema.
-- -----------------------------------------------------------------------------
DO $previos$
DECLARE
  v_rol text;
BEGIN
  -- El privilegio MAINTAIN (usado en la verificación final con
  -- has_table_privilege) existe solo desde PostgreSQL 17.
  IF current_setting('server_version_num')::int < 170000 THEN
    RAISE EXCEPTION 'REQUISITO_FALTANTE: se requiere PostgreSQL 17 o superior (versión actual: %); la verificación del privilegio MAINTAIN no existe en versiones anteriores', current_setting('server_version');
  END IF;

  IF to_regclass('public.negocios') IS NULL
     OR to_regclass('public.empleados_negocios') IS NULL
     OR to_regclass('public.pedidos') IS NULL
     OR to_regprocedure('public.negocio_del_empleado()') IS NULL THEN
    RAISE EXCEPTION 'REQUISITO_FALTANTE: aplica antes las migraciones 001 a 005 (faltan negocios, empleados_negocios, pedidos o negocio_del_empleado())';
  END IF;

  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'REQUISITO_FALTANTE: no existe auth.users (se espera un proyecto de Supabase)';
  END IF;

  FOREACH v_rol IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = v_rol) THEN
      RAISE EXCEPTION 'REQUISITO_FALTANTE: no existe el rol de PostgreSQL % (se espera un proyecto de Supabase)', v_rol;
    END IF;
  END LOOP;
END
$previos$;


-- -----------------------------------------------------------------------------
-- 1. Rol en la membresía (empleados_negocios.rol)
--    - DEFAULT 'empleado' y NOT NULL: las filas existentes quedan como
--      'empleado' en el propio ALTER (el valor por omisión constante no
--      reescribe la tabla) y ninguna se promueve a administrador.
--    - La restricción CHECK va con nombre propio y se añade solo si falta, para
--      que la migración sea idempotente aunque la columna ya exista.
--    - No se toca ninguna otra columna ni fila de la tabla.
-- -----------------------------------------------------------------------------
ALTER TABLE public.empleados_negocios
  ADD COLUMN IF NOT EXISTS rol TEXT NOT NULL DEFAULT 'empleado';

DO $rol$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.empleados_negocios'::regclass
       AND conname  = 'empleados_negocios_rol_valido'
  ) THEN
    ALTER TABLE public.empleados_negocios
      ADD CONSTRAINT empleados_negocios_rol_valido
      CHECK (rol IN ('administrador', 'empleado'));
  END IF;
END
$rol$;

COMMENT ON COLUMN public.empleados_negocios.rol IS
  'Rol de la membresía: administrador o empleado. Solo se modifica con SQL administrativo autorizado, nunca desde el cliente.';


-- -----------------------------------------------------------------------------
-- 2. Retirar toda escritura de cliente sobre empleados_negocios
--    001 solo concedió SELECT, pero Supabase suele conceder privilegios amplios
--    por omisión a anon y authenticated en tablas nuevas de public (RLS sin
--    políticas de escritura los bloquea hoy, pero no deben depender solo de
--    eso). Con la columna rol, un UPDATE de cliente sería un escalamiento de
--    privilegios. Se retiran todos los privilegios salvo SELECT para
--    authenticated (la lista de pedidos y useRol lo necesitan). No hay
--    GRANT UPDATE por columna sobre rol ni sobre ninguna otra columna.
--    service_role no es una credencial de cliente (nunca viaja al navegador) y
--    no se modifica. Dato conocido (diagnóstico real, PostgreSQL 17):
--    service_role conserva TRUNCATE, REFERENCES, TRIGGER y MAINTAIN sobre
--    empleados_negocios por los privilegios por defecto de Supabase, y omite
--    RLS. Su protección es no exponer esa clave (el frontend bloquea
--    sb_secret_ / service_role). Revocárselos queda como posible endurecimiento
--    futuro, solo con autorización, porque podría romper herramientas de
--    Supabase.
--    En PostgreSQL 17, REVOKE ALL incluye MAINTAIN, así que el REVOKE de abajo
--    también lo retira a PUBLIC, anon y authenticated.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.empleados_negocios FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.empleados_negocios TO authenticated;


-- -----------------------------------------------------------------------------
-- 3. Función de normalización de texto del catálogo
--    normalizar_texto_catalogo(texto) -> texto
--
--    Se usa para nombre_normalizado (columna generada) y para el índice único
--    de nombres de categoría. Reglas:
--      - minúsculas;
--      - sin tildes ni diéresis: á à ä â ã -> a, é è ë ê -> e, í ì ï î -> i,
--        ó ò ö ô õ -> o, ú ù ü û -> u, ç -> c (también en mayúscula, para que
--        el resultado no dependa de la configuración regional de la base);
--      - la ñ se conserva distinta de la n (compuesta U+00F1 o descompuesta
--        n + U+0303: normalize(..., NFC) las unifica antes de traducir);
--      - espacios exteriores eliminados y espacios interiores (incluido el
--        espacio no separable U+00A0) reducidos a uno solo.
--    Es una equivalencia para los caracteres del dominio (español de México),
--    no una normalización Unicode universal. Tiene su espejo en JavaScript
--    (normalizarTexto en src/utils/filtrosPedido.js).
--
--    No depende de la extensión unaccent (no es IMMUTABLE y requiere
--    CREATE EXTENSION). IMMUTABLE es obligatorio para columna generada e
--    índice de expresión. normalize() exige que la base use UTF8 (Supabase lo
--    usa); se escribe sin esquema porque NORMALIZE(texto, forma) es sintaxis
--    especial del analizador y no admite el prefijo pg_catalog.
--
--    Privilegios: el mínimo es NINGUNO para los roles de cliente.
--      - La usan solo una columna generada STORED y un índice de expresión. La
--        columna generada se calcula al escribir, y toda escritura la hace una
--        función SECURITY DEFINER cuyo propietario ya puede ejecutarla; el
--        índice solo se usa para leer. Ninguna política RLS la invoca y el
--        frontend normaliza con su propia copia en JavaScript.
--      - Por tanto se retira EXECUTE a PUBLIC, anon, authenticated y
--        service_role. El propietario conserva EXECUTE y puede invocarla desde
--        el SQL Editor (script de verificación, tarea 1.5). Dar EXECUTE a
--        authenticated solo ampliaría la superficie expuesta por la API
--        (/rpc/normalizar_texto_catalogo) sin beneficio.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalizar_texto_catalogo(p_texto TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT pg_catalog.btrim(
           pg_catalog.regexp_replace(
             pg_catalog.translate(
               normalize(pg_catalog.lower(p_texto), NFC),
               'áàäâãéèëêíìïîóòöôõúùüûçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÇÑ',
               'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuucñ'
             ),
             '[[:space:]\u00a0]+',
             ' ',
             'g'
           )
         )
$$;

REVOKE ALL ON FUNCTION public.normalizar_texto_catalogo(TEXT)
  FROM PUBLIC, anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 4. Funciones auxiliares de membresía
--    Las usan las políticas RLS y useRol. Obtienen todo de la membresía del
--    usuario con auth.uid(); no reciben Negocio ni Rol del cliente.
--    SECURITY DEFINER: leen empleados_negocios con los permisos del propietario.
--    SET search_path = '': todas las referencias van calificadas.
--    Privilegios: EXECUTE solo para authenticated. Supabase concede EXECUTE por
--    omisión a anon y service_role en funciones nuevas de public; se retira.
-- -----------------------------------------------------------------------------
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

REVOKE ALL ON FUNCTION public.membresia_actual()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.membresia_actual()
  TO authenticated;


CREATE OR REPLACE FUNCTION public.es_administrador()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.empleados_negocios en
     WHERE en.user_id = auth.uid()
       AND en.rol = 'administrador'
  )
$$;

REVOKE ALL ON FUNCTION public.es_administrador()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.es_administrador()
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 5. Tabla categorias
--    - Propia de cada negocio. Sin borrado físico desde la aplicación.
--    - UNIQUE (negocio_id, id) sirve de destino a la FK compuesta de productos.
--    - El nombre se valida también aquí (1 a 50 caracteres tras recortar
--      espacios), no solo en las funciones.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categorias (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id  UUID        NOT NULL REFERENCES public.negocios(id) ON DELETE CASCADE,
  nombre      TEXT        NOT NULL,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT categorias_negocio_id_id_key UNIQUE (negocio_id, id),
  CONSTRAINT categorias_nombre_longitud
    CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 50)
);


-- -----------------------------------------------------------------------------
-- 6. Tabla productos
--    Integridad que no depende de las funciones ni de la aplicación (vale
--    también ante solicitudes concurrentes):
--      - precio NUMERIC(10,2) entre 0 y 9999999.99; los productos activos
--        deben tener precio mayor que 0 (CHECK estado = 'inactivo' OR
--        precio_vigente > 0). No se ofrece ninguna operación para poner precio
--        0 a un producto inactivo: el 0.00 solo podría llegar por SQL
--        administrativo.
--      - nombre_normalizado y sku_normalizado son columnas generadas STORED:
--        no se pueden desincronizar del nombre ni del SKU.
--      - La unicidad de nombre (solo entre activos) y de SKU (activos e
--        inactivos) se garantiza con índices únicos parciales (sección 8).
--      - FK compuesta (negocio_id, categoria_id): un producto no puede
--        apuntar a una categoría de otro negocio. Con categoria_id NULL la FK
--        no se evalúa (MATCH SIMPLE): la categoría es opcional.
--      - creado_por es un UUID sin FK a auth.users, igual que cambiado_por en
--        el historial: el historial es inmutable y no debe cambiar si se
--        elimina un usuario (se muestra "Usuario no disponible").
--    No se incluye el marcador CHECK (nombre_normalizado = ARRAY_LENGTH(...))
--    del borrador del diseño: la columna generada es suficiente.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.productos (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id          UUID          NOT NULL REFERENCES public.negocios(id) ON DELETE CASCADE,
  categoria_id        UUID,
  nombre              TEXT          NOT NULL,
  nombre_normalizado  TEXT          NOT NULL
                        GENERATED ALWAYS AS (public.normalizar_texto_catalogo(nombre)) STORED,
  sku                 TEXT,
  sku_normalizado     TEXT
                        GENERATED ALWAYS AS (lower(btrim(sku))) STORED,
  descripcion         TEXT          NOT NULL DEFAULT '',
  unidad_venta        TEXT          NOT NULL,
  precio_vigente      NUMERIC(10,2) NOT NULL,
  estado              TEXT          NOT NULL DEFAULT 'activo',
  creado_en           TIMESTAMPTZ   NOT NULL DEFAULT now(),
  creado_por          UUID,
  actualizado_en      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT productos_negocio_id_id_key UNIQUE (negocio_id, id),
  CONSTRAINT productos_categoria_fkey
    FOREIGN KEY (negocio_id, categoria_id)
    REFERENCES public.categorias (negocio_id, id),
  CONSTRAINT productos_nombre_longitud
    CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 100),
  CONSTRAINT productos_descripcion_longitud
    CHECK (char_length(descripcion) <= 500),
  CONSTRAINT productos_sku_formato
    CHECK (sku IS NULL OR sku ~ '^[A-Za-z0-9_-]{1,40}$'),
  CONSTRAINT productos_unidad_valida
    CHECK (unidad_venta IN ('kilogramo', 'pieza', 'paquete')),
  CONSTRAINT productos_estado_valido
    CHECK (estado IN ('activo', 'inactivo')),
  CONSTRAINT productos_precio_rango
    CHECK (precio_vigente >= 0 AND precio_vigente <= 9999999.99),
  CONSTRAINT productos_precio_activo_positivo
    CHECK (estado = 'inactivo' OR precio_vigente > 0)
);


-- -----------------------------------------------------------------------------
-- 7. Tabla registros_precio (historial inmutable)
--    - FK compuesta (negocio_id, producto_id): un registro no puede apuntar a un
--      producto de otro negocio.
--    - secuencia GENERATED ALWAYS AS IDENTITY: criterio DEFINITIVO de orden de
--      la cadena de cambios de un producto (el cliente no puede fijarla). Se
--      asigna al ejecutar el INSERT, que ocurre después de bloquear la fila del
--      producto (FOR UPDATE): el bloqueo serializa los cambios del mismo
--      producto, así que la secuencia crece en el orden real de la cadena.
--      cambiado_en (fecha mostrada) se toma con clock_timestamp() tras el
--      bloqueo, por lo que también es monótono por producto, salvo ajustes del
--      reloj del servidor. Reconstruir el precio en una fecha: ordenar por
--      secuencia y usar cambiado_en como fecha.
--    - precio_anterior es NULL solo en el alta (precio inicial).
--    - La inmutabilidad (sin UPDATE, DELETE ni TRUNCATE) se refuerza con
--      triggers en la tarea 1.3, además de la ausencia de privilegios de
--      cliente.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.registros_precio (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id       UUID          NOT NULL,
  producto_id      UUID          NOT NULL,
  precio_anterior  NUMERIC(10,2),
  precio_nuevo     NUMERIC(10,2) NOT NULL,
  motivo           TEXT          NOT NULL DEFAULT '',
  cambiado_por     UUID,
  cambiado_en      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  secuencia        BIGINT        GENERATED ALWAYS AS IDENTITY,
  CONSTRAINT registros_precio_producto_fkey
    FOREIGN KEY (negocio_id, producto_id)
    REFERENCES public.productos (negocio_id, id),
  CONSTRAINT registros_precio_precio_nuevo_rango
    CHECK (precio_nuevo > 0 AND precio_nuevo <= 9999999.99),
  CONSTRAINT registros_precio_precio_anterior_rango
    CHECK (precio_anterior IS NULL
           OR (precio_anterior >= 0 AND precio_anterior <= 9999999.99)),
  CONSTRAINT registros_precio_motivo_longitud
    CHECK (char_length(motivo) <= 200)
);


-- -----------------------------------------------------------------------------
-- 8. Índices
--    Los índices únicos parciales son el mecanismo que serializa las carreras
--    entre transacciones simultáneas (dos altas o reactivaciones con el mismo
--    nombre, dos SKU iguales): la segunda recibe una violación de unicidad que
--    las funciones de la tarea 1.3 traducen a un código CF.
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_productos_negocio
  ON public.productos (negocio_id);

-- Nombre único por negocio solo entre productos activos (Decisión S3): el
-- nombre de un producto inactivo se puede reutilizar.
CREATE UNIQUE INDEX IF NOT EXISTS idx_productos_nombre_unico_activo
  ON public.productos (negocio_id, nombre_normalizado)
  WHERE estado = 'activo';

-- SKU único por negocio, activos e inactivos, solo cuando existe (Decisión S8).
CREATE UNIQUE INDEX IF NOT EXISTS idx_productos_sku_unico
  ON public.productos (negocio_id, sku_normalizado)
  WHERE sku IS NOT NULL;

-- Nombre de categoría único por negocio, sin distinguir mayúsculas, tildes ni
-- espacios redundantes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_categorias_nombre_unico
  ON public.categorias (negocio_id, public.normalizar_texto_catalogo(nombre));

-- Historial de un producto, del más reciente al más antiguo (por secuencia).
-- El índice anterior (producto_id, cambiado_en DESC, id DESC) se retira en una
-- re-ejecución; DROP INDEX IF EXISTS es idempotente.
DROP INDEX IF EXISTS public.idx_registros_precio_producto_fecha;
CREATE INDEX IF NOT EXISTS idx_registros_precio_producto_secuencia
  ON public.registros_precio (producto_id, secuencia DESC);


-- -----------------------------------------------------------------------------
-- 9. Row Level Security
--    ENABLE + FORCE en las tres tablas (a diferencia de pedidos, que no usa
--    FORCE). FORCE aplica RLS incluso al propietario de la tabla, salvo que sea
--    superusuario o tenga BYPASSRLS. Por eso las funciones SECURITY DEFINER de
--    escritura (tarea 1.3) solo funcionan si su propietario tiene BYPASSRLS
--    (en Supabase, el rol postgres lo tiene). El bloque DO de la sección 11 lo
--    verifica y revierte la migración si no se cumple.
-- -----------------------------------------------------------------------------
ALTER TABLE public.categorias        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorias        FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.productos         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos         FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.registros_precio  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registros_precio  FORCE  ROW LEVEL SECURITY;

-- Solo políticas de lectura. Sin políticas INSERT/UPDATE/DELETE: toda escritura
-- pasa por funciones SECURITY DEFINER (mismo patrón que pedidos).
-- negocio_del_empleado() es la función de 001 (no se modifica aquí).

DROP POLICY IF EXISTS "lee_categorias_de_su_negocio" ON public.categorias;
CREATE POLICY "lee_categorias_de_su_negocio"
  ON public.categorias
  FOR SELECT
  TO authenticated
  USING (negocio_id = public.negocio_del_empleado());

-- El empleado ve solo productos activos; el administrador, activos e inactivos.
DROP POLICY IF EXISTS "empleado_lee_productos_activos" ON public.productos;
CREATE POLICY "empleado_lee_productos_activos"
  ON public.productos
  FOR SELECT
  TO authenticated
  USING (
    negocio_id = public.negocio_del_empleado()
    AND (estado = 'activo' OR public.es_administrador())
  );

-- El historial de precios solo lo lee el administrador de su negocio.
DROP POLICY IF EXISTS "administrador_lee_historial_de_su_negocio" ON public.registros_precio;
CREATE POLICY "administrador_lee_historial_de_su_negocio"
  ON public.registros_precio
  FOR SELECT
  TO authenticated
  USING (
    negocio_id = public.negocio_del_empleado()
    AND public.es_administrador()
  );


-- -----------------------------------------------------------------------------
-- 10. Privilegios de las tablas
--     Se retira TODO (no solo INSERT/UPDATE/DELETE: también TRUNCATE,
--     REFERENCES y TRIGGER, que Supabase concede por omisión) a PUBLIC, anon y
--     authenticated, y solo se concede SELECT a authenticated. RLS decide qué
--     filas ve. service_role no es una credencial de cliente y no se modifica.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.categorias, public.productos, public.registros_precio
  FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.categorias, public.productos, public.registros_precio
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 11. Verificación de esquema y seguridad (si algo falla, se revierte todo)
--     Usa has_*_privilege, que reportan privilegios EFECTIVOS (incluyen lo
--     heredado de PUBLIC).
-- -----------------------------------------------------------------------------
DO $guard_esquema$
DECLARE
  v_tablas_catalogo  CONSTANT text[] :=
    ARRAY['public.categorias', 'public.productos', 'public.registros_precio'];
  v_tablas_sin_escritura CONSTANT text[] :=
    ARRAY['public.categorias', 'public.productos', 'public.registros_precio',
          'public.empleados_negocios'];
  v_funciones_cliente CONSTANT regprocedure[] :=
    ARRAY['public.membresia_actual()'::regprocedure,
          'public.es_administrador()'::regprocedure];
  v_fn_norm          CONSTANT regprocedure :=
    'public.normalizar_texto_catalogo(text)'::regprocedure;
  v_funciones_todas  CONSTANT regprocedure[] :=
    ARRAY['public.membresia_actual()'::regprocedure,
          'public.es_administrador()'::regprocedure,
          'public.normalizar_texto_catalogo(text)'::regprocedure];
  v_tabla            text;
  v_fn               regprocedure;
  v_rol              name;
  v_col              name;
  v_priv             text;
  v_owner            name;
  v_omite_rls        boolean;
  v_rls              boolean;
  v_forzado          boolean;
  v_nombre           text;
BEGIN
  -- ---------------------------------------------------------------------------
  -- A. Propietarios con BYPASSRLS (o superusuario)
  --    FORCE ROW LEVEL SECURITY sujeta a RLS al propietario de la tabla si no
  --    lo exime BYPASSRLS. Las funciones SECURITY DEFINER las crea y posee el
  --    mismo rol que ejecuta la migración. Se comprueba el propietario de cada
  --    tabla del catálogo y de cada función creada aquí.
  -- ---------------------------------------------------------------------------
  FOREACH v_tabla IN ARRAY v_tablas_catalogo LOOP
    SELECT r.rolname, (r.rolsuper OR r.rolbypassrls)
      INTO v_owner, v_omite_rls
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
     WHERE c.oid = v_tabla::regclass;

    IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
      RAISE EXCEPTION 'PROPIETARIO_INVALIDO: % pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_tabla, v_owner;
    END IF;

    IF NOT v_omite_rls THEN
      RAISE EXCEPTION 'PROPIETARIO_SUJETO_A_RLS: % es propietario de % con FORCE ROW LEVEL SECURITY y no tiene BYPASSRLS ni es superusuario; las funciones de escritura no podrían operar', v_owner, v_tabla;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY v_funciones_todas LOOP
    SELECT r.rolname, (r.rolsuper OR r.rolbypassrls)
      INTO v_owner, v_omite_rls
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
     WHERE p.oid = v_fn;

    IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
      RAISE EXCEPTION 'PROPIETARIO_INVALIDO: la función % pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_fn, v_owner;
    END IF;

    IF NOT v_omite_rls THEN
      RAISE EXCEPTION 'PROPIETARIO_SUJETO_A_RLS: el propietario % de la función % no tiene BYPASSRLS ni es superusuario', v_owner, v_fn;
    END IF;
  END LOOP;

  -- Las dos funciones de membresía leen empleados_negocios con los privilegios
  -- de su propietario (SECURITY DEFINER): el propietario necesita SELECT.
  FOREACH v_fn IN ARRAY v_funciones_cliente LOOP
    SELECT r.rolname
      INTO v_owner
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
     WHERE p.oid = v_fn;

    IF NOT has_table_privilege(v_owner, 'public.empleados_negocios', 'SELECT') THEN
      RAISE EXCEPTION 'PROPIETARIO_SIN_SELECT: el propietario % de la función % no tiene SELECT sobre public.empleados_negocios', v_owner, v_fn;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- B. RLS activo y forzado en las tres tablas
  -- ---------------------------------------------------------------------------
  FOREACH v_tabla IN ARRAY v_tablas_catalogo LOOP
    SELECT c.relrowsecurity, c.relforcerowsecurity
      INTO v_rls, v_forzado
      FROM pg_catalog.pg_class c
     WHERE c.oid = v_tabla::regclass;

    IF NOT v_rls THEN
      RAISE EXCEPTION 'RLS_DESACTIVADO: % debe tener RLS activo', v_tabla;
    END IF;
    IF NOT v_forzado THEN
      RAISE EXCEPTION 'RLS_NO_FORZADO: % debe tener FORCE ROW LEVEL SECURITY', v_tabla;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- C. EXECUTE efectivo
  --    membresia_actual y es_administrador: solo authenticated.
  --    normalizar_texto_catalogo: ningún rol de cliente ni service_role.
  -- ---------------------------------------------------------------------------
  --    PUBLIC no es un rol con nombre utilizable en has_function_privilege.
  --    Se comprueba en la ACL (grantee = 0 es PUBLIC; sin ACL explícita rige
  --    acldefault('f', propietario), que concede EXECUTE a PUBLIC).
  FOREACH v_fn IN ARRAY v_funciones_todas LOOP
    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       CROSS JOIN LATERAL pg_catalog.aclexplode(
               COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a
       WHERE p.oid = v_fn
         AND a.grantee = 0
         AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'EXECUTE_INCORRECTO: PUBLIC conserva EXECUTE sobre %', v_fn;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY v_funciones_cliente LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR has_function_privilege('service_role', v_fn, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar %', v_fn;
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       WHERE p.oid = v_fn
         AND p.prosecdef
    ) THEN
      RAISE EXCEPTION 'SECURITY_DEFINER_FALTANTE: la función % debe ser SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', v_fn_norm, 'EXECUTE')
     OR has_function_privilege('authenticated', v_fn_norm, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn_norm, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: ningún rol de cliente debe poder ejecutar %', v_fn_norm;
  END IF;

  -- Todas con search_path vacío.
  FOREACH v_fn IN ARRAY v_funciones_todas LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       WHERE p.oid = v_fn
         AND p.proconfig @> ARRAY['search_path=""']
    ) THEN
      RAISE EXCEPTION 'SEARCH_PATH_INCORRECTO: la función % debe fijar search_path = ''''', v_fn;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- D. Roles de cliente: ninguna escritura sobre las tablas del catálogo ni
  --    sobre empleados_negocios (incluida la columna rol), por tabla y por
  --    columna; y solo authenticated lee.
  -- ---------------------------------------------------------------------------
  FOREACH v_rol IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
    FOREACH v_tabla IN ARRAY v_tablas_sin_escritura LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
        IF has_table_privilege(v_rol, v_tabla, v_priv) THEN
          RAISE EXCEPTION 'PRIVILEGIO_EXCESIVO: % conserva % sobre %', v_rol, v_priv, v_tabla;
        END IF;
      END LOOP;

      FOR v_col IN
        SELECT a.attname
          FROM pg_catalog.pg_attribute a
         WHERE a.attrelid = v_tabla::regclass
           AND a.attnum > 0
           AND NOT a.attisdropped
      LOOP
        FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
          IF has_column_privilege(v_rol, v_tabla, v_col::text, v_priv) THEN
            RAISE EXCEPTION 'PRIVILEGIO_EXCESIVO: % conserva % sobre la columna %.%', v_rol, v_priv, v_tabla, v_col;
          END IF;
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  FOREACH v_tabla IN ARRAY v_tablas_sin_escritura LOOP
    IF NOT has_table_privilege('authenticated', v_tabla, 'SELECT') THEN
      RAISE EXCEPTION 'PRIVILEGIO_FALTANTE: authenticated debe conservar SELECT sobre %', v_tabla;
    END IF;
  END LOOP;

  FOREACH v_tabla IN ARRAY v_tablas_catalogo LOOP
    IF has_table_privilege('anon', v_tabla, 'SELECT') THEN
      RAISE EXCEPTION 'PRIVILEGIO_EXCESIVO: anon no debe poder leer %', v_tabla;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- E. Políticas: las tres de lectura existen y no hay ninguna política de
  --    escritura en las tablas del catálogo ni en empleados_negocios.
  -- ---------------------------------------------------------------------------
  IF (SELECT count(*)
        FROM pg_catalog.pg_policies
       WHERE schemaname = 'public'
         AND ((tablename = 'categorias'
               AND policyname = 'lee_categorias_de_su_negocio')
           OR (tablename = 'productos'
               AND policyname = 'empleado_lee_productos_activos')
           OR (tablename = 'registros_precio'
               AND policyname = 'administrador_lee_historial_de_su_negocio'))
         AND cmd = 'SELECT') <> 3 THEN
    RAISE EXCEPTION 'POLITICA_FALTANTE: faltan políticas de lectura del catálogo';
  END IF;

  FOREACH v_tabla IN ARRAY v_tablas_sin_escritura LOOP
    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_policies pol
       WHERE pol.schemaname = 'public'
         AND pol.tablename  = split_part(v_tabla, '.', 2)
         AND pol.cmd <> 'SELECT'
    ) THEN
      RAISE EXCEPTION 'POLITICA_DE_ESCRITURA: % no debe tener políticas de escritura', v_tabla;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- F. Estructura
  -- ---------------------------------------------------------------------------
  -- F1. Columna rol: NOT NULL, DEFAULT 'empleado', CHECK válido y ninguna fila
  --     sin rol.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_attrdef d
        ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = 'public.empleados_negocios'::regclass
       AND a.attname = 'rol'
       AND a.attnotnull
       AND pg_get_expr(d.adbin, d.adrelid) LIKE '''empleado''%'
  ) THEN
    RAISE EXCEPTION 'ROL_INCORRECTO: empleados_negocios.rol debe ser NOT NULL con DEFAULT ''empleado''';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.empleados_negocios'::regclass
       AND conname = 'empleados_negocios_rol_valido'
       AND contype = 'c'
       AND convalidated
  ) THEN
    RAISE EXCEPTION 'ROL_INCORRECTO: falta la restricción empleados_negocios_rol_valido';
  END IF;

  -- F2. Restricciones por nombre.
  FOREACH v_nombre IN ARRAY ARRAY[
    'categorias_negocio_id_id_key', 'categorias_nombre_longitud',
    'productos_negocio_id_id_key', 'productos_categoria_fkey',
    'productos_nombre_longitud', 'productos_descripcion_longitud',
    'productos_sku_formato', 'productos_unidad_valida',
    'productos_estado_valido', 'productos_precio_rango',
    'productos_precio_activo_positivo',
    'registros_precio_producto_fkey', 'registros_precio_precio_nuevo_rango',
    'registros_precio_precio_anterior_rango', 'registros_precio_motivo_longitud'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_constraint k
       WHERE k.conname = v_nombre
         AND k.connamespace = 'public'::regnamespace
         AND k.convalidated
    ) THEN
      RAISE EXCEPTION 'RESTRICCION_FALTANTE: falta la restricción %', v_nombre;
    END IF;
  END LOOP;

  -- F3. Índices únicos: los tres parciales llevan predicado, el de categorías
  --     es único y de expresión.
  FOREACH v_nombre IN ARRAY ARRAY[
    'idx_productos_nombre_unico_activo', 'idx_productos_sku_unico'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
       WHERE c.relname = v_nombre
         AND c.relnamespace = 'public'::regnamespace
         AND i.indisunique
         AND i.indisvalid
         AND i.indpred IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'INDICE_INCORRECTO: % debe ser único, parcial y válido', v_nombre;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
     WHERE c.relname = 'idx_categorias_nombre_unico'
       AND c.relnamespace = 'public'::regnamespace
       AND i.indisunique
       AND i.indisvalid
  ) THEN
    RAISE EXCEPTION 'INDICE_INCORRECTO: idx_categorias_nombre_unico debe ser único y válido';
  END IF;

  FOREACH v_nombre IN ARRAY ARRAY[
    'idx_productos_negocio', 'idx_registros_precio_producto_secuencia'
  ] LOOP
    IF to_regclass('public.' || v_nombre) IS NULL THEN
      RAISE EXCEPTION 'INDICE_FALTANTE: falta el índice %', v_nombre;
    END IF;
  END LOOP;

  -- El índice (producto_id, secuencia DESC) debe ser válido y el antiguo
  -- (producto_id, cambiado_en DESC, id DESC) no debe existir.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
     WHERE c.relname = 'idx_registros_precio_producto_secuencia'
       AND c.relnamespace = 'public'::regnamespace
       AND i.indrelid = 'public.registros_precio'::regclass
       AND i.indisvalid
       AND pg_get_indexdef(i.indexrelid) LIKE '%(producto_id, secuencia DESC)'
  ) THEN
    RAISE EXCEPTION 'INDICE_INCORRECTO: idx_registros_precio_producto_secuencia debe ser válido sobre (producto_id, secuencia DESC)';
  END IF;

  IF to_regclass('public.idx_registros_precio_producto_fecha') IS NOT NULL THEN
    RAISE EXCEPTION 'INDICE_OBSOLETO: idx_registros_precio_producto_fecha debe haberse retirado';
  END IF;

  -- F4. Columnas generadas STORED (no se pueden desincronizar) e identidad.
  IF (SELECT count(*)
        FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = 'public.productos'::regclass
         AND a.attname IN ('nombre_normalizado', 'sku_normalizado')
         AND a.attgenerated = 's') <> 2 THEN
    RAISE EXCEPTION 'COLUMNA_GENERADA_FALTANTE: nombre_normalizado y sku_normalizado deben ser columnas generadas STORED';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = 'public.registros_precio'::regclass
       AND a.attname = 'secuencia'
       AND a.attidentity = 'a'
  ) THEN
    RAISE EXCEPTION 'IDENTIDAD_FALTANTE: registros_precio.secuencia debe ser GENERATED ALWAYS AS IDENTITY';
  END IF;

  -- F5. Comportamiento de la normalización (equivalente al de JavaScript en los
  --     casos del dominio): tildes y diéresis fuera, ñ distinta de n (compuesta
  --     y descompuesta), mayúsculas, espacios redundantes y no separables.
  IF public.normalizar_texto_catalogo('  ÁRBOL   Peña ') IS DISTINCT FROM 'arbol peña'
     OR public.normalizar_texto_catalogo('Pena') = public.normalizar_texto_catalogo('Peña')
     OR public.normalizar_texto_catalogo('Pen' || chr(771) || 'a')
          IS DISTINCT FROM 'peña'
     OR public.normalizar_texto_catalogo('PEÑA') IS DISTINCT FROM 'peña'
     OR public.normalizar_texto_catalogo('Pingüino Çá') IS DISTINCT FROM 'pinguino ca'
     OR public.normalizar_texto_catalogo('a' || chr(160) || chr(9) || 'b')
          IS DISTINCT FROM 'a b' THEN
    RAISE EXCEPTION 'NORMALIZACION_INCORRECTA: normalizar_texto_catalogo no produce los resultados esperados';
  END IF;
END
$guard_esquema$;


-- =============================================================================
-- TAREA 1.3: funciones de escritura y consulta, trigger de inmutabilidad y
-- verificación final.
--
-- Convenciones comunes a todas las funciones de esta parte:
--   - SECURITY DEFINER + SET search_path = '' (objetos calificados).
--   - El negocio y el rol salen SIEMPRE de la membresía de auth.uid()
--     (UNIQUE (user_id) garantiza una sola fila); ningún parámetro los fija.
--   - Orden de comprobaciones: sesión (CF101), membresía (CF101), rol
--     administrador (CF102), validación de datos, existencia del recurso dentro
--     del negocio. Un recurso inexistente y uno de otro negocio responden igual
--     (CF103 producto / CF104 categoría).
--   - Cada función es una sola transacción: cualquier excepción revierte todo,
--     incluido el registros_precio insertado en la misma llamada.
--   - Precio: se recibe como TEXT y se valida con regex sobre btrim() ANTES de
--     cualquier cast a numeric. Así 10.005 se rechaza en vez de redondearse, y
--     NaN, Infinity, exponentes, signos, comas y espacios internos no pasan.
--   - La unicidad de nombre activo (CF106) y de SKU (CF109) la imponen los
--     índices únicos de la sección 8; la función atrapa unique_violation y la
--     traduce según el nombre del índice (CONSTRAINT_NAME). Es lo que cubre la
--     carrera entre dos transacciones simultáneas.
--   - actualizado_en se asigna explícitamente en cada UPDATE de productos; no
--     se toca en operaciones rechazadas ni idempotentes. Los instantes de
--     producto y de registros_precio usan clock_timestamp() (no now(), que es
--     el inicio de la transacción) y se toman DESPUÉS del bloqueo FOR UPDATE.
--   - EXECUTE: solo authenticated (REVOKE ALL a PUBLIC, anon y service_role).
--
-- Serie de códigos (ERRCODE): CF101 sin sesión o membresía, CF102 sin permiso,
-- CF103 producto no encontrado, CF104 categoría no encontrada, CF105 nombre
-- inválido, CF106 nombre duplicado, CF107 conflicto de nombre al reactivar,
-- CF108 SKU inválido, CF109 SKU duplicado, CF110 descripción inválida, CF111
-- unidad inválida, CF112 unidad inmodificable (definido y traducido en el
-- cliente; ninguna función recibe la unidad al editar, así que no se genera),
-- CF113 precio inválido, CF114 precio inválido para producto activo, CF115
-- precio sin cambios, CF116 motivo inválido, CF117 producto inactivo, CF118
-- estado inválido.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 12. crear_producto
--     Inserta el producto (activo) y su primer registro de precio
--     (precio_anterior NULL) en la misma transacción.
--     p_categoria_id, p_descripcion y p_sku son opcionales (NULL = sin
--     categoría, descripción vacía, sin SKU). SKU vacío o solo espacios = NULL.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crear_producto(
  p_nombre        TEXT,
  p_unidad_venta  TEXT,
  p_precio        TEXT,
  p_categoria_id  UUID DEFAULT NULL,
  p_descripcion   TEXT DEFAULT NULL,
  p_sku           TEXT DEFAULT NULL
)
RETURNS public.productos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_rol         TEXT;
  v_nombre      TEXT := btrim(p_nombre);
  v_descripcion TEXT := btrim(coalesce(p_descripcion, ''));
  v_sku         TEXT := nullif(btrim(coalesce(p_sku, '')), '');
  v_precio      NUMERIC(10,2);
  v_restriccion TEXT;
  v_ahora       TIMESTAMPTZ;
  v_resultado   public.productos;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  -- Validación de datos (sobre el texto recibido).
  IF v_nombre IS NULL
     OR char_length(v_nombre) NOT BETWEEN 1 AND 100
     OR public.normalizar_texto_catalogo(v_nombre) = '' THEN
    RAISE EXCEPTION 'NOMBRE_INVALIDO: el nombre debe tener entre 1 y 100 caracteres'
      USING ERRCODE = 'CF105';
  END IF;

  IF char_length(v_descripcion) > 500 THEN
    RAISE EXCEPTION 'DESCRIPCION_INVALIDA: máximo 500 caracteres'
      USING ERRCODE = 'CF110';
  END IF;

  IF v_sku IS NOT NULL AND NOT (v_sku ~ '^[A-Za-z0-9_-]{1,40}$') THEN
    RAISE EXCEPTION 'SKU_INVALIDO: de 1 a 40 caracteres (letras, dígitos, guion y guion bajo)'
      USING ERRCODE = 'CF108';
  END IF;

  IF p_unidad_venta IS NULL
     OR p_unidad_venta NOT IN ('kilogramo', 'pieza', 'paquete') THEN
    RAISE EXCEPTION 'UNIDAD_INVALIDA: unidad de venta no válida'
      USING ERRCODE = 'CF111';
  END IF;

  -- Precio: regex sobre el texto antes de cualquier cast (sin redondeo).
  IF p_precio IS NULL
     OR NOT (btrim(p_precio) ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$') THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: formato no válido'
      USING ERRCODE = 'CF113';
  END IF;
  v_precio := btrim(p_precio)::numeric(10,2);
  IF v_precio <= 0 OR v_precio > 9999999.99 THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: debe ser mayor que 0 y no superar 9999999.99'
      USING ERRCODE = 'CF113';
  END IF;

  -- La categoría debe ser del mismo negocio (si no, responde como inexistente).
  IF p_categoria_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public.categorias c
     WHERE c.id = p_categoria_id
       AND c.negocio_id = v_negocio
  ) THEN
    RAISE EXCEPTION 'CATEGORIA_NO_ENCONTRADA: la categoría no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF104';
  END IF;

  -- Reloj real (no now(), que es el inicio de la transacción): el producto y su
  -- primer registro comparten el mismo instante.
  v_ahora := clock_timestamp();

  -- Producto + primer registro de precio. Un fallo en cualquiera revierte ambos.
  BEGIN
    INSERT INTO public.productos
      (negocio_id, categoria_id, nombre, sku, descripcion,
       unidad_venta, precio_vigente, estado, creado_por, actualizado_en)
    VALUES
      (v_negocio, p_categoria_id, v_nombre, v_sku, v_descripcion,
       p_unidad_venta, v_precio, 'activo', v_uid, v_ahora)
    RETURNING * INTO v_resultado;

    INSERT INTO public.registros_precio
      (negocio_id, producto_id, precio_anterior, precio_nuevo, motivo,
       cambiado_por, cambiado_en)
    VALUES
      (v_negocio, v_resultado.id, NULL, v_precio, '', v_uid, v_ahora);
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
      IF v_restriccion = 'idx_productos_nombre_unico_activo' THEN
        RAISE EXCEPTION 'NOMBRE_DUPLICADO: ya existe un producto activo con ese nombre'
          USING ERRCODE = 'CF106';
      ELSIF v_restriccion = 'idx_productos_sku_unico' THEN
        RAISE EXCEPTION 'SKU_DUPLICADO: ya existe un producto con ese SKU'
          USING ERRCODE = 'CF109';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_producto(TEXT, TEXT, TEXT, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.crear_producto(TEXT, TEXT, TEXT, UUID, TEXT, TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 13. editar_producto
--     Actualiza SOLO nombre, categoría, descripción, SKU y actualizado_en. No
--     recibe unidad, precio ni estado (la unidad es inmodificable por
--     construcción) y no inserta registros_precio. La semántica es de
--     reemplazo: p_categoria_id NULL quita la categoría y p_sku NULL o vacío
--     quita el SKU.
--     Editar un producto INACTIVO a un nombre que ya usa uno activo se permite:
--     el índice único de nombre es parcial (solo activos) y no lo cubre. El
--     conflicto se resolverá al reactivar (CF107).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.editar_producto(
  p_producto_id   UUID,
  p_nombre        TEXT,
  p_categoria_id  UUID DEFAULT NULL,
  p_descripcion   TEXT DEFAULT NULL,
  p_sku           TEXT DEFAULT NULL
)
RETURNS public.productos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_rol         TEXT;
  v_nombre      TEXT := btrim(p_nombre);
  v_descripcion TEXT := btrim(coalesce(p_descripcion, ''));
  v_sku         TEXT := nullif(btrim(coalesce(p_sku, '')), '');
  v_restriccion TEXT;
  v_actual      public.productos;
  v_resultado   public.productos;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF v_nombre IS NULL
     OR char_length(v_nombre) NOT BETWEEN 1 AND 100
     OR public.normalizar_texto_catalogo(v_nombre) = '' THEN
    RAISE EXCEPTION 'NOMBRE_INVALIDO: el nombre debe tener entre 1 y 100 caracteres'
      USING ERRCODE = 'CF105';
  END IF;

  IF char_length(v_descripcion) > 500 THEN
    RAISE EXCEPTION 'DESCRIPCION_INVALIDA: máximo 500 caracteres'
      USING ERRCODE = 'CF110';
  END IF;

  IF v_sku IS NOT NULL AND NOT (v_sku ~ '^[A-Za-z0-9_-]{1,40}$') THEN
    RAISE EXCEPTION 'SKU_INVALIDO: de 1 a 40 caracteres (letras, dígitos, guion y guion bajo)'
      USING ERRCODE = 'CF108';
  END IF;

  -- Bloquea la fila del producto, filtrada por negocio.
  SELECT p.*
    INTO v_actual
    FROM public.productos p
   WHERE p.id = p_producto_id
     AND p.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF103';
  END IF;

  IF p_categoria_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM public.categorias c
     WHERE c.id = p_categoria_id
       AND c.negocio_id = v_negocio
  ) THEN
    RAISE EXCEPTION 'CATEGORIA_NO_ENCONTRADA: la categoría no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF104';
  END IF;

  BEGIN
    UPDATE public.productos
       SET nombre         = v_nombre,
           categoria_id   = p_categoria_id,
           descripcion    = v_descripcion,
           sku            = v_sku,
           actualizado_en = clock_timestamp()
     WHERE id = v_actual.id
       AND negocio_id = v_negocio
    RETURNING * INTO v_resultado;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
      IF v_restriccion = 'idx_productos_nombre_unico_activo' THEN
        RAISE EXCEPTION 'NOMBRE_DUPLICADO: ya existe un producto activo con ese nombre'
          USING ERRCODE = 'CF106';
      ELSIF v_restriccion = 'idx_productos_sku_unico' THEN
        RAISE EXCEPTION 'SKU_DUPLICADO: ya existe un producto con ese SKU'
          USING ERRCODE = 'CF109';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.editar_producto(UUID, TEXT, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.editar_producto(UUID, TEXT, UUID, TEXT, TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 14. cambiar_precio_producto
--     Bloquea la fila (FOR UPDATE, filtrada por negocio) y lee el precio
--     anterior de la fila YA bloqueada: dos cambios simultáneos se serializan y
--     la cadena anterior/nuevo del historial no se rompe. Un único UPDATE y un
--     único INSERT en registros_precio; si cualquiera falla, se revierten ambos.
--     CF117 si el producto está inactivo, CF115 si el precio no cambia (sin
--     registro). p_motivo opcional (máximo 200 caracteres).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cambiar_precio_producto(
  p_producto_id   UUID,
  p_precio_nuevo  TEXT,
  p_motivo        TEXT DEFAULT NULL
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
  v_ahora     TIMESTAMPTZ;
  v_actual    public.productos;
  v_resultado public.productos;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF char_length(v_motivo) > 200 THEN
    RAISE EXCEPTION 'MOTIVO_INVALIDO: máximo 200 caracteres'
      USING ERRCODE = 'CF116';
  END IF;

  -- Precio: regex sobre el texto antes de cualquier cast (sin redondeo).
  IF p_precio_nuevo IS NULL
     OR NOT (btrim(p_precio_nuevo) ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$') THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: formato no válido'
      USING ERRCODE = 'CF113';
  END IF;
  v_precio := btrim(p_precio_nuevo)::numeric(10,2);
  IF v_precio <= 0 OR v_precio > 9999999.99 THEN
    RAISE EXCEPTION 'PRECIO_INVALIDO: debe ser mayor que 0 y no superar 9999999.99'
      USING ERRCODE = 'CF113';
  END IF;

  SELECT p.*
    INTO v_actual
    FROM public.productos p
   WHERE p.id = p_producto_id
     AND p.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF103';
  END IF;
  IF v_actual.estado <> 'activo' THEN
    RAISE EXCEPTION 'PRODUCTO_INACTIVO: no se puede cambiar el precio de un producto inactivo'
      USING ERRCODE = 'CF117';
  END IF;
  IF v_actual.precio_vigente = v_precio THEN
    RAISE EXCEPTION 'PRECIO_SIN_CAMBIOS: el precio nuevo es igual al vigente'
      USING ERRCODE = 'CF115';
  END IF;

  -- Reloj real DESPUÉS de obtener el bloqueo de la fila (now() sería el inicio
  -- de la transacción, anterior al registro previo si esta esperó el bloqueo).
  -- La secuencia se asigna en el INSERT, también tras el bloqueo.
  v_ahora := clock_timestamp();

  UPDATE public.productos
     SET precio_vigente = v_precio,
         actualizado_en = v_ahora
   WHERE id = v_actual.id
     AND negocio_id = v_negocio
  RETURNING * INTO v_resultado;

  INSERT INTO public.registros_precio
    (negocio_id, producto_id, precio_anterior, precio_nuevo, motivo,
     cambiado_por, cambiado_en)
  VALUES
    (v_negocio, v_actual.id, v_actual.precio_vigente, v_precio, v_motivo,
     v_uid, v_ahora);

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.cambiar_precio_producto(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cambiar_precio_producto(UUID, TEXT, TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 15. cambiar_estado_producto
--     Idempotente: si el producto ya está en el estado pedido, devuelve la fila
--     sin modificarla (actualizado_en intacto).
--     Al reactivar, con la fila bloqueada:
--       - CF114 si precio_vigente <= 0;
--       - CF107 si otro producto ACTIVO del negocio tiene el mismo nombre
--         normalizado. Además se atrapa unique_violation del índice parcial
--         idx_productos_nombre_unico_activo para la carrera entre dos
--         reactivaciones concurrentes con el mismo nombre (las filas distintas
--         no comparten bloqueo; el índice las serializa).
--     Desactivar no tiene condiciones adicionales.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cambiar_estado_producto(
  p_producto_id  UUID,
  p_estado       TEXT
)
RETURNS public.productos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_rol         TEXT;
  v_restriccion TEXT;
  v_actual      public.productos;
  v_resultado   public.productos;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF p_estado IS NULL OR p_estado NOT IN ('activo', 'inactivo') THEN
    RAISE EXCEPTION 'ESTADO_INVALIDO: el estado debe ser activo o inactivo'
      USING ERRCODE = 'CF118';
  END IF;

  SELECT p.*
    INTO v_actual
    FROM public.productos p
   WHERE p.id = p_producto_id
     AND p.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF103';
  END IF;

  -- Idempotencia: mismo estado, sin tocar la fila.
  IF v_actual.estado = p_estado THEN
    RETURN v_actual;
  END IF;

  IF p_estado = 'activo' THEN
    IF v_actual.precio_vigente <= 0 THEN
      RAISE EXCEPTION 'PRECIO_INVALIDO_ACTIVO: no se puede reactivar un producto con precio 0.00'
        USING ERRCODE = 'CF114';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM public.productos o
       WHERE o.negocio_id = v_negocio
         AND o.estado = 'activo'
         AND o.id <> v_actual.id
         AND o.nombre_normalizado = v_actual.nombre_normalizado
    ) THEN
      RAISE EXCEPTION 'CONFLICTO_NOMBRE_REACTIVAR: ya hay un producto activo con ese nombre'
        USING ERRCODE = 'CF107';
    END IF;
  END IF;

  BEGIN
    UPDATE public.productos
       SET estado         = p_estado,
           actualizado_en = clock_timestamp()
     WHERE id = v_actual.id
       AND negocio_id = v_negocio
    RETURNING * INTO v_resultado;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
      IF v_restriccion = 'idx_productos_nombre_unico_activo' THEN
        RAISE EXCEPTION 'CONFLICTO_NOMBRE_REACTIVAR: ya hay un producto activo con ese nombre'
          USING ERRCODE = 'CF107';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.cambiar_estado_producto(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cambiar_estado_producto(UUID, TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 16. crear_categoria
--     Nombre de 1 a 50 caracteres tras btrim. Duplicado (sin distinguir
--     mayúsculas, tildes ni espacios redundantes) -> CF106, por el índice
--     idx_categorias_nombre_unico.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crear_categoria(
  p_nombre TEXT
)
RETURNS public.categorias
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_rol         TEXT;
  v_nombre      TEXT := btrim(p_nombre);
  v_restriccion TEXT;
  v_resultado   public.categorias;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF v_nombre IS NULL
     OR char_length(v_nombre) NOT BETWEEN 1 AND 50
     OR public.normalizar_texto_catalogo(v_nombre) = '' THEN
    RAISE EXCEPTION 'NOMBRE_INVALIDO: el nombre debe tener entre 1 y 50 caracteres'
      USING ERRCODE = 'CF105';
  END IF;

  BEGIN
    INSERT INTO public.categorias (negocio_id, nombre)
    VALUES (v_negocio, v_nombre)
    RETURNING * INTO v_resultado;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
      IF v_restriccion = 'idx_categorias_nombre_unico' THEN
        RAISE EXCEPTION 'NOMBRE_DUPLICADO: ya existe una categoría con ese nombre'
          USING ERRCODE = 'CF106';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_categoria(TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.crear_categoria(TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 17. renombrar_categoria
--     Bloquea la categoría (filtrada por negocio). Cambiar solo mayúsculas o
--     tildes del propio nombre es válido: el índice único no se compara con la
--     propia fila. La tabla categorias no tiene actualizado_en.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.renombrar_categoria(
  p_categoria_id  UUID,
  p_nombre        TEXT
)
RETURNS public.categorias
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_rol         TEXT;
  v_nombre      TEXT := btrim(p_nombre);
  v_restriccion TEXT;
  v_actual      public.categorias;
  v_resultado   public.categorias;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF v_nombre IS NULL
     OR char_length(v_nombre) NOT BETWEEN 1 AND 50
     OR public.normalizar_texto_catalogo(v_nombre) = '' THEN
    RAISE EXCEPTION 'NOMBRE_INVALIDO: el nombre debe tener entre 1 y 50 caracteres'
      USING ERRCODE = 'CF105';
  END IF;

  SELECT c.*
    INTO v_actual
    FROM public.categorias c
   WHERE c.id = p_categoria_id
     AND c.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORIA_NO_ENCONTRADA: la categoría no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF104';
  END IF;

  BEGIN
    UPDATE public.categorias
       SET nombre = v_nombre
     WHERE id = v_actual.id
       AND negocio_id = v_negocio
    RETURNING * INTO v_resultado;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
      IF v_restriccion = 'idx_categorias_nombre_unico' THEN
        RAISE EXCEPTION 'NOMBRE_DUPLICADO: ya existe una categoría con ese nombre'
          USING ERRCODE = 'CF106';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.renombrar_categoria(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.renombrar_categoria(UUID, TEXT)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 18. historial_precios_producto
--     Solo administrador del mismo negocio. Devuelve los registros del producto
--     de más reciente a más antiguo, ordenados por secuencia DESC (criterio
--     definitivo de la cadena; cambiado_en es la fecha mostrada).
--     Los precios se devuelven como TEXT (p. ej. '189.50', o NULL en el alta
--     para precio_anterior): el frontend los lee como texto, nunca como número
--     de JavaScript, para no perder precisión ni redondear.
--     usuario_nombre y usuario_correo salen de auth.users solo si el usuario
--     que hizo el cambio tiene membresía en el MISMO negocio; si no (usuario
--     eliminado o de otro negocio) ambos son NULL y el cliente muestra
--     "Usuario no disponible". Nunca se expone el correo de un usuario ajeno.
--     #variable_conflict use_column: las columnas de salida (id, motivo, ...)
--     comparten nombre con columnas de tablas; las referencias van calificadas.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.historial_precios_producto(
  p_producto_id UUID
)
RETURNS TABLE (
  id               UUID,
  producto_id      UUID,
  precio_anterior  TEXT,
  precio_nuevo     TEXT,
  motivo           TEXT,
  cambiado_por     UUID,
  cambiado_en      TIMESTAMPTZ,
  secuencia        BIGINT,
  usuario_nombre   TEXT,
  usuario_correo   TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid     UUID := auth.uid();
  v_negocio UUID;
  v_rol     TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SIN_SESION: se requiere una sesión activa'
      USING ERRCODE = 'CF101';
  END IF;

  SELECT en.negocio_id, en.rol
    INTO v_negocio, v_rol
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'SIN_MEMBRESIA: la cuenta no tiene negocio asociado'
      USING ERRCODE = 'CF101';
  END IF;
  IF v_rol <> 'administrador' THEN
    RAISE EXCEPTION 'PERMISO_DENEGADO: se requiere rol administrador'
      USING ERRCODE = 'CF102';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.productos p
     WHERE p.id = p_producto_id
       AND p.negocio_id = v_negocio
  ) THEN
    RAISE EXCEPTION 'PRODUCTO_NO_ENCONTRADO: no existe o no pertenece a tu negocio'
      USING ERRCODE = 'CF103';
  END IF;

  RETURN QUERY
  SELECT rp.id,
         rp.producto_id,
         rp.precio_anterior::text,
         rp.precio_nuevo::text,
         rp.motivo,
         rp.cambiado_por,
         rp.cambiado_en,
         rp.secuencia,
         nullif(btrim(u.raw_user_meta_data ->> 'nombre'), '')::text,
         u.email::text
    FROM public.registros_precio rp
    LEFT JOIN auth.users u
      ON u.id = rp.cambiado_por
     AND EXISTS (
           SELECT 1
             FROM public.empleados_negocios em
            WHERE em.user_id = u.id
              AND em.negocio_id = v_negocio
         )
   WHERE rp.producto_id = p_producto_id
     AND rp.negocio_id = v_negocio
   ORDER BY rp.secuencia DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.historial_precios_producto(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.historial_precios_producto(UUID)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 19. Inmutabilidad de registros_precio
--     Dos triggers con la misma función de rechazo:
--       - trg_registros_precio_inmutable: BEFORE UPDATE OR DELETE, por fila.
--       - trg_registros_precio_sin_truncate: BEFORE TRUNCATE, por sentencia.
--     UPDATE, DELETE y TRUNCATE fallan para cualquier rol, también para el
--     propietario, superusuario y BYPASSRLS (los triggers no se saltan con
--     RLS). Se suma a la ausencia de privilegios de cliente. LÍMITE: no es
--     inmutabilidad absoluta; un propietario administrativo todavía puede
--     alterar o deshabilitar los triggers con DDL autorizado (ALTER TABLE ...
--     DISABLE TRIGGER, DROP TRIGGER). Tampoco se cambian los privilegios de
--     service_role.
--
--     DECISIÓN ACEPTADA: el borrado en cascada de un negocio queda bloqueado.
--     Borrar un negocio exigiría borrar sus productos (y estos sus registros
--     de precio, con FK sin cascada) y el trigger lo impide. La aplicación no
--     borra negocios ni productos. Si algún día hiciera falta, un procedimiento
--     administrativo deberá desactivar este trigger de forma explícita y
--     autorizada.
--
--     La función de trigger no se invoca por la API: se retira EXECUTE a todos
--     los roles de cliente. Los triggers no requieren EXECUTE al dispararse.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rechazar_modificacion_registro_precio()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Sirve al trigger por fila (UPDATE, DELETE) y al de TRUNCATE por sentencia.
  RAISE EXCEPTION 'REGISTRO_PRECIO_INMUTABLE: no se puede modificar, eliminar ni vaciar el historial de precios';
END;
$$;

REVOKE ALL ON FUNCTION public.rechazar_modificacion_registro_precio()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_registros_precio_inmutable ON public.registros_precio;
CREATE TRIGGER trg_registros_precio_inmutable
  BEFORE UPDATE OR DELETE ON public.registros_precio
  FOR EACH ROW
  EXECUTE FUNCTION public.rechazar_modificacion_registro_precio();

-- registros_precio no tiene claves foráneas entrantes, así que TRUNCATE no
-- exige CASCADE y este trigger se dispara.
DROP TRIGGER IF EXISTS trg_registros_precio_sin_truncate ON public.registros_precio;
CREATE TRIGGER trg_registros_precio_sin_truncate
  BEFORE TRUNCATE ON public.registros_precio
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.rechazar_modificacion_registro_precio();


-- -----------------------------------------------------------------------------
-- 20. Verificación final de funciones y triggers (si algo falla, se revierte
--     toda la migración)
-- -----------------------------------------------------------------------------
DO $guard_funciones$
DECLARE
  v_funciones_cliente CONSTANT regprocedure[] :=
    ARRAY['public.crear_producto(text,text,text,uuid,text,text)'::regprocedure,
          'public.editar_producto(uuid,text,uuid,text,text)'::regprocedure,
          'public.cambiar_precio_producto(uuid,text,text)'::regprocedure,
          'public.cambiar_estado_producto(uuid,text)'::regprocedure,
          'public.crear_categoria(text)'::regprocedure,
          'public.renombrar_categoria(uuid,text)'::regprocedure,
          'public.historial_precios_producto(uuid)'::regprocedure];
  v_fn_trigger CONSTANT regprocedure :=
    'public.rechazar_modificacion_registro_precio()'::regprocedure;
  v_fn         regprocedure;
  v_owner      name;
  v_omite_rls  boolean;
  v_secdef     boolean;
  v_tabla      text;
  v_priv       text;
BEGIN
  -- A. Funciones de cliente: propietario, SECURITY DEFINER, search_path vacío
  --    y EXECUTE efectivo solo para authenticated.
  FOREACH v_fn IN ARRAY v_funciones_cliente LOOP
    SELECT r.rolname, (r.rolsuper OR r.rolbypassrls), p.prosecdef
      INTO v_owner, v_omite_rls, v_secdef
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
     WHERE p.oid = v_fn;

    IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
      RAISE EXCEPTION 'PROPIETARIO_INVALIDO: la función % pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_fn, v_owner;
    END IF;

    IF NOT v_omite_rls THEN
      RAISE EXCEPTION 'PROPIETARIO_SUJETO_A_RLS: el propietario % de la función % no tiene BYPASSRLS ni es superusuario (las tablas usan FORCE ROW LEVEL SECURITY)', v_owner, v_fn;
    END IF;

    IF NOT v_secdef THEN
      RAISE EXCEPTION 'SECURITY_DEFINER_FALTANTE: la función % debe ser SECURITY DEFINER', v_fn;
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       WHERE p.oid = v_fn
         AND p.proconfig @> ARRAY['search_path=""']
    ) THEN
      RAISE EXCEPTION 'SEARCH_PATH_INCORRECTO: la función % debe fijar search_path = ''''', v_fn;
    END IF;

    -- PUBLIC no es un rol válido para has_function_privilege: se comprueba en
    -- la ACL (grantee = 0; sin ACL explícita rige acldefault).
    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       CROSS JOIN LATERAL pg_catalog.aclexplode(
               COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a
       WHERE p.oid = v_fn
         AND a.grantee = 0
         AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'EXECUTE_INCORRECTO: PUBLIC conserva EXECUTE sobre %', v_fn;
    END IF;

    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR has_function_privilege('service_role', v_fn, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar %', v_fn;
    END IF;

    -- Lo que ejecuta la función con los privilegios de su propietario.
    FOREACH v_tabla IN ARRAY ARRAY['public.empleados_negocios', 'auth.users'] LOOP
      IF NOT has_table_privilege(v_owner, v_tabla, 'SELECT') THEN
        RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer %', v_owner, v_tabla;
      END IF;
    END LOOP;
  END LOOP;

  -- B. El propietario debe poder leer y escribir las tablas del catálogo
  --    (la RLS forzada no le aplica por BYPASSRLS, pero los privilegios sí).
  --    registros_precio nunca se actualiza (inmutable): solo SELECT e INSERT.
  FOREACH v_fn IN ARRAY v_funciones_cliente LOOP
    SELECT r.rolname
      INTO v_owner
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
     WHERE p.oid = v_fn;

    FOREACH v_tabla IN ARRAY ARRAY['public.categorias', 'public.productos',
                                   'public.registros_precio'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
        IF v_tabla = 'public.registros_precio' AND v_priv = 'UPDATE' THEN
          CONTINUE;
        END IF;
        IF NOT has_table_privilege(v_owner, v_tabla, v_priv) THEN
          RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % (propietario de %) no tiene % sobre %', v_owner, v_fn, v_priv, v_tabla;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- C. Función del trigger: search_path vacío y sin EXECUTE para nadie de cliente.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_fn_trigger
       AND p.proconfig @> ARRAY['search_path=""']
  ) THEN
    RAISE EXCEPTION 'SEARCH_PATH_INCORRECTO: la función % debe fijar search_path = ''''', v_fn_trigger;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
     CROSS JOIN LATERAL pg_catalog.aclexplode(
             COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a
     WHERE p.oid = v_fn_trigger
       AND a.grantee = 0
       AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: PUBLIC conserva EXECUTE sobre %', v_fn_trigger;
  END IF;

  IF has_function_privilege('anon', v_fn_trigger, 'EXECUTE')
     OR has_function_privilege('authenticated', v_fn_trigger, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn_trigger, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: ningún rol de cliente debe poder ejecutar %', v_fn_trigger;
  END IF;

  -- D. Trigger de inmutabilidad: existe, está habilitado, es por fila, BEFORE,
  --    UPDATE y DELETE (tgtype = 1 fila + 2 before + 8 delete + 16 update = 27)
  --    y llama a la función esperada.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger t
     WHERE t.tgrelid = 'public.registros_precio'::regclass
       AND t.tgname = 'trg_registros_precio_inmutable'
       AND NOT t.tgisinternal
       AND t.tgenabled = 'O'
       AND t.tgtype = 27
       AND t.tgfoid = v_fn_trigger::oid
  ) THEN
    RAISE EXCEPTION 'TRIGGER_INCORRECTO: falta trg_registros_precio_inmutable (BEFORE UPDATE OR DELETE, por fila, habilitado) en registros_precio';
  END IF;

  -- D2. Trigger de TRUNCATE: BEFORE TRUNCATE por sentencia.
  --     tgtype = TRIGGER_TYPE_BEFORE (2) + TRIGGER_TYPE_TRUNCATE (32) = 34;
  --     sin el bit ROW (1), es por sentencia.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger t
     WHERE t.tgrelid = 'public.registros_precio'::regclass
       AND t.tgname = 'trg_registros_precio_sin_truncate'
       AND NOT t.tgisinternal
       AND t.tgenabled = 'O'
       AND t.tgtype = 34
       AND t.tgfoid = v_fn_trigger::oid
  ) THEN
    RAISE EXCEPTION 'TRIGGER_INCORRECTO: falta trg_registros_precio_sin_truncate (BEFORE TRUNCATE, por sentencia, habilitado) en registros_precio';
  END IF;
END
$guard_funciones$;


-- Recarga el esquema de PostgREST para exponer las funciones nuevas.
NOTIFY pgrst, 'reload schema';

COMMIT;
