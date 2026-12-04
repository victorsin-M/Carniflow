-- =============================================================================
-- Diagnósticos previos de solo lectura para la migración 006 (Catálogo)
--
-- NO EJECUTAR sin autorización expresa de la usuaria.
--
-- Paso (1) del procedimiento de integración:
--   (1) diagnósticos previos (este archivo)      (6) asignar primer administrador
--   (2) aplicar 006                              (7) crear usuarios/negocios de prueba
--   (3) verificación de solo lectura (Parte A)   (8) pruebas de comportamiento (Parte B),
--   (4) aplicar 007                                  aislamiento y concurrencia
--   (5) verificación de solo lectura (Parte A)   (9) regresión de Pedidos
--                                                (10) validación manual del Catálogo
--
-- Este archivo contiene EXCLUSIVAMENTE consultas de solo lectura (SELECT).
-- No modifica datos, esquema ni privilegios; no usa transacciones ni bloques
-- procedurales; no cambia ninguna configuración de la sesión; no invoca
-- funciones del Catálogo (que aún pueden no existir): la existencia de tablas y
-- funciones se comprueba con to_regclass y to_regprocedure, que devuelven NULL
-- en lugar de fallar.
--
-- Privacidad: ninguna consulta muestra datos personales ni secretos. Solo hay
-- conteos, nombres de roles de PostgreSQL, nombres de objetos, booleanos y
-- hashes. No se muestran correos, nombres de clientes, teléfonos, direcciones,
-- UUID de usuarios ni identificadores de negocio (P3 usa un número ordinal).
--
-- Cada sentencia es independiente de las demás: si una falla, las otras se
-- pueden ejecutar igualmente. En el SQL Editor de Supabase se puede ejecutar el
-- archivo completo, pero el editor solo muestra el resultado de la ÚLTIMA
-- consulta (B1); para ver cada resultado, seleccionar y ejecutar una consulta
-- por vez (por bloques P1, P2, ... ). Registrar cada resultado con fecha y
-- proyecto.
--
-- Bloques:
--   P1  La columna 'rol' aún no existe en empleados_negocios
--   P2  Las tablas del Catálogo aún no existen
--   P3  Conteo de membresías (total y por negocio, sin identificar el negocio)
--   P4  gen_random_uuid() está disponible
--   P5  Propietario de crear_pedido / editar_pedido (debe tener BYPASSRLS)
--   P6  Detección de re-ejecución: funciones, índices, políticas y trigger del
--       Catálogo que ya existan
--   P7  Roles de PostgreSQL y esquema de autenticación requeridos
--   D1  Propietario, rolsuper/rolbypassrls, SECURITY DEFINER y search_path
--       (proconfig) de cada función de Pedidos y del Catálogo
--   D2  EXECUTE efectivo (has_function_privilege) para anon, authenticated y
--       service_role en cada función
--   D3  RLS activo y FORCE por tabla, con propietario de la tabla
--   D4  Privilegios efectivos sobre empleados_negocios por rol, más lista de
--       privilegios concedidos (ACL)
--   D5  Columnas y restricciones actuales de empleados_negocios
--   D6  Políticas RLS existentes de las tablas de Pedidos
--   B1  Línea base de pedidos ANTES: conteo y hash. La consulta es IDÉNTICA a
--       V1 y a C2 de 006_verificacion_posterior.sql, y sus resultados deben
--       coincidir con los de esas dos.
--
-- Nota: los nombres de los privilegios de escritura en D4 se arman por
-- concatenación para que este archivo no contenga ninguna palabra de
-- instrucciones de escritura o de esquema.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- P1. ¿Existe ya la columna 'rol' en empleados_negocios?
--     Esperado antes de 006: 0 filas.
-- -----------------------------------------------------------------------------
SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.column_default
  FROM information_schema.columns c
 WHERE c.table_schema = 'public'
   AND c.table_name   = 'empleados_negocios'
   AND c.column_name  = 'rol';


-- -----------------------------------------------------------------------------
-- P2. ¿Existen ya las tablas del Catálogo?
--     Esperado antes de 006: existe = false en las tres.
-- -----------------------------------------------------------------------------
SELECT t.nombre,
       to_regclass('public.' || t.nombre) IS NOT NULL AS existe
  FROM (VALUES ('categorias'), ('productos'), ('registros_precio')) AS t(nombre)
 ORDER BY t.nombre;


-- -----------------------------------------------------------------------------
-- P3. Conteo de membresías existentes.
--     Todas recibirán rol 'empleado' al aplicar 006. Sin identificadores.
-- -----------------------------------------------------------------------------

-- P3a. Totales.
SELECT count(*) AS membresias_total,
       count(DISTINCT en.negocio_id) AS negocios_con_membresia
  FROM public.empleados_negocios en;

-- P3b. Membresías por negocio, con número ordinal en lugar del identificador
--      (negocio 1 = el que tiene más membresías). No muestra user_id ni
--      negocio_id.
SELECT row_number() OVER (ORDER BY g.membresias DESC, g.negocio_id) AS negocio_n,
       g.membresias
  FROM (SELECT en.negocio_id, count(*) AS membresias
          FROM public.empleados_negocios en
         GROUP BY en.negocio_id) AS g
 ORDER BY negocio_n;


-- -----------------------------------------------------------------------------
-- P4. Disponibilidad de gen_random_uuid() (la usa 001 en sus valores por
--     defecto). Solo consulta el catálogo del sistema; no invoca la función.
--     Esperado: al menos una fila (función integrada en pg_catalog).
-- -----------------------------------------------------------------------------
SELECT p.oid::regprocedure AS funcion,
       n.nspname           AS esquema,
       p.provolatile
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
 WHERE p.proname = 'gen_random_uuid';


-- -----------------------------------------------------------------------------
-- P5. Propietario de crear_pedido y editar_pedido.
--     Debe ser un rol administrativo (p. ej. postgres) con rolbypassrls o
--     rolsuper = true, porque 006 usa FORCE ROW LEVEL SECURITY.
--     Las funciones nuevas deberán tener el mismo propietario.
-- -----------------------------------------------------------------------------
SELECT p.oid::regprocedure AS funcion,
       r.rolname           AS propietario,
       r.rolsuper,
       r.rolbypassrls,
       (r.rolsuper OR r.rolbypassrls) AS omite_rls
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_roles r      ON r.oid = p.proowner
  JOIN pg_catalog.pg_namespace n  ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('crear_pedido', 'editar_pedido')
 ORDER BY p.proname;


-- -----------------------------------------------------------------------------
-- P6. Detección de re-ejecución: objetos del Catálogo que ya existan.
--     Antes de la primera aplicación de 006 se espera 0 filas en cada consulta.
--     Si aparece alguna, 006 ya se ejecutó (total o parcialmente).
-- -----------------------------------------------------------------------------

-- P6a. Funciones del Catálogo (cualquier firma). membresia_actual y
--      es_administrador también pertenecen al Catálogo.
SELECT p.oid::regprocedure AS funcion,
       r.rolname           AS propietario
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_roles r      ON r.oid = p.proowner
  JOIN pg_catalog.pg_namespace n  ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('normalizar_texto_catalogo',
                     'membresia_actual',
                     'es_administrador',
                     'crear_producto',
                     'editar_producto',
                     'cambiar_precio_producto',
                     'cambiar_estado_producto',
                     'crear_categoria',
                     'renombrar_categoria',
                     'historial_precios_producto',
                     'rechazar_modificacion_registro_precio')
 ORDER BY p.proname;

-- P6b. Índices del Catálogo.
SELECT i.schemaname, i.tablename, i.indexname
  FROM pg_catalog.pg_indexes i
 WHERE i.schemaname = 'public'
   AND i.indexname IN ('idx_productos_negocio',
                       'idx_productos_nombre_unico_activo',
                       'idx_productos_sku_unico',
                       'idx_categorias_nombre_unico',
                       'idx_registros_precio_producto_secuencia',
                       'idx_registros_precio_producto_fecha')
 ORDER BY i.indexname;
-- (idx_registros_precio_producto_fecha es el nombre anterior; 006 lo retira si
--  existe y crea idx_registros_precio_producto_secuencia.)

-- P6c. Políticas RLS del Catálogo.
SELECT pol.schemaname, pol.tablename, pol.policyname, pol.cmd
  FROM pg_catalog.pg_policies pol
 WHERE pol.schemaname = 'public'
   AND pol.policyname IN ('lee_categorias_de_su_negocio',
                          'empleado_lee_productos_activos',
                          'administrador_lee_historial_de_su_negocio')
 ORDER BY pol.policyname;

-- P6d. Triggers de inmutabilidad del historial: por fila (UPDATE, DELETE) y
--      por sentencia (TRUNCATE). Consulta solo el catálogo del sistema; no
--      falla si la tabla no existe.
SELECT tg.tgname, tg.tgrelid::regclass AS tabla, tg.tgenabled
  FROM pg_catalog.pg_trigger tg
 WHERE NOT tg.tgisinternal
   AND tg.tgname IN ('trg_registros_precio_inmutable',
                     'trg_registros_precio_sin_truncate')
 ORDER BY tg.tgname;


-- -----------------------------------------------------------------------------
-- P7. Roles de PostgreSQL y esquema de autenticación que 006 necesita.
--     Esperado: anon, authenticated y service_role existen; auth.users existe.
-- -----------------------------------------------------------------------------
SELECT r.nombre,
       EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = r.nombre) AS existe
  FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(nombre)
 ORDER BY r.nombre;

SELECT to_regclass('auth.users') IS NOT NULL AS auth_users_existe;


-- -----------------------------------------------------------------------------
-- D1. Propietario, SECURITY DEFINER y search_path de cada función de Pedidos
--     y del Catálogo (las del Catálogo solo aparecen si ya existen).
--     Registrar el propietario de negocio_del_empleado: la migración 007 lo
--     compara con el valor previo.
--     proconfig NULL = sin search_path fijado (riesgo en SECURITY DEFINER).
-- -----------------------------------------------------------------------------
SELECT p.oid::regprocedure                 AS funcion,
       r.rolname                           AS propietario,
       r.rolsuper,
       r.rolbypassrls,
       p.prosecdef                         AS security_definer,
       p.proconfig                         AS configuracion,
       (p.proconfig IS NOT NULL
        AND EXISTS (SELECT 1
                      FROM unnest(p.proconfig) AS cfg(valor)
                     WHERE cfg.valor LIKE 'search_path=%')) AS tiene_search_path
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_roles r      ON r.oid = p.proowner
  JOIN pg_catalog.pg_namespace n  ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('negocio_del_empleado',
                     'crear_pedido',
                     'editar_pedido',
                     'marcar_pedido_preparado',
                     'normalizar_texto_catalogo',
                     'membresia_actual',
                     'es_administrador',
                     'crear_producto',
                     'editar_producto',
                     'cambiar_precio_producto',
                     'cambiar_estado_producto',
                     'crear_categoria',
                     'renombrar_categoria',
                     'historial_precios_producto',
                     'rechazar_modificacion_registro_precio')
 ORDER BY p.proname, p.oid::regprocedure::text;


-- -----------------------------------------------------------------------------
-- D2. EXECUTE efectivo por rol y función (incluye lo heredado de PUBLIC).
--     Esperado en las funciones de Pedidos: solo authenticated = true.
--     negocio_del_empleado puede diferir (se revisa en 007).
-- -----------------------------------------------------------------------------
SELECT p.oid::regprocedure AS funcion,
       has_function_privilege('anon',          p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       has_function_privilege('service_role',  p.oid, 'EXECUTE') AS service_role
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('negocio_del_empleado',
                     'crear_pedido',
                     'editar_pedido',
                     'marcar_pedido_preparado',
                     'normalizar_texto_catalogo',
                     'membresia_actual',
                     'es_administrador',
                     'crear_producto',
                     'editar_producto',
                     'cambiar_precio_producto',
                     'cambiar_estado_producto',
                     'crear_categoria',
                     'renombrar_categoria',
                     'historial_precios_producto',
                     'rechazar_modificacion_registro_precio')
 ORDER BY p.proname, p.oid::regprocedure::text;


-- -----------------------------------------------------------------------------
-- D3. Estado de RLS por tabla (existentes y del Catálogo si ya existen).
--     relrowsecurity = RLS activo; relforcerowsecurity = FORCE.
--     Se incluye el propietario de cada tabla.
-- -----------------------------------------------------------------------------
SELECT c.oid::regclass          AS tabla,
       r.rolname                AS propietario,
       c.relrowsecurity         AS rls_activo,
       c.relforcerowsecurity    AS rls_forzado
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r      ON r.oid = c.relowner
  JOIN pg_catalog.pg_namespace n  ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'r'
   AND c.relname IN ('pedidos', 'empleados_negocios', 'negocios',
                     'productos', 'categorias', 'registros_precio')
 ORDER BY c.relname;


-- -----------------------------------------------------------------------------
-- D4. Privilegios de empleados_negocios.
--     006 añade la columna 'rol'; ningún rol de cliente debe poder escribir en
--     la tabla, o cualquiera podría otorgarse el rol 'administrador'.
--     Muestra solo nombres de roles y booleanos.
-- -----------------------------------------------------------------------------

-- D4a. Privilegios EFECTIVOS por rol (incluye PUBLIC heredado).
--      Esperado: solo SELECT puede ser true; las demás columnas, false.
SELECT roles.rol,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'SELECT')       AS puede_select,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'INS' || 'ERT') AS puede_escritura_a,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'UPD' || 'ATE') AS puede_escritura_b,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'DEL' || 'ETE') AS puede_escritura_c,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'TRUNCATE')     AS puede_truncate,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'REFERENCES')   AS puede_references,
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'TRIGGER')      AS puede_trigger,
       -- MAINTAIN existe solo desde PostgreSQL 17 (en versiones anteriores esta
       -- consulta falla con "unrecognized privilege type").
       has_table_privilege(roles.rol::name, to_regclass('public.empleados_negocios')::oid, 'MAINTAIN')     AS puede_maintain
  FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS roles(rol)
 ORDER BY roles.rol;

-- D4b. Privilegios concedidos según la lista de control de acceso (ACL).
--      grantee = 0 significa PUBLIC.
SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC'
            ELSE a.grantee::regrole::text END AS beneficiario,
       a.privilege_type,
       a.is_grantable
  FROM pg_catalog.pg_class c
 CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) AS a
 WHERE c.oid = to_regclass('public.empleados_negocios')
 ORDER BY beneficiario, a.privilege_type;

-- D4c. Privilegios por columna (columnas con ACL propia). 0 filas = ninguno.
SELECT att.attname AS columna,
       CASE WHEN a.grantee = 0 THEN 'PUBLIC'
            ELSE a.grantee::regrole::text END AS beneficiario,
       a.privilege_type
  FROM pg_catalog.pg_attribute att
 CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) AS a
 WHERE att.attrelid = to_regclass('public.empleados_negocios')
   AND att.attnum > 0
   AND NOT att.attisdropped
   AND att.attacl IS NOT NULL
 ORDER BY att.attname, beneficiario, a.privilege_type;


-- -----------------------------------------------------------------------------
-- D5. Columnas actuales de empleados_negocios (orden, tipo, nulabilidad y
--     valor por defecto).
-- -----------------------------------------------------------------------------
SELECT c.ordinal_position, c.column_name, c.data_type, c.is_nullable, c.column_default
  FROM information_schema.columns c
 WHERE c.table_schema = 'public'
   AND c.table_name   = 'empleados_negocios'
 ORDER BY c.ordinal_position;

-- Restricciones actuales de la misma tabla (UNIQUE (user_id), claves, CHECK).
SELECT con.conname, con.contype, pg_catalog.pg_get_constraintdef(con.oid) AS definicion
  FROM pg_catalog.pg_constraint con
 WHERE con.conrelid = to_regclass('public.empleados_negocios')
 ORDER BY con.conname;


-- -----------------------------------------------------------------------------
-- D6. Políticas RLS actuales de las tablas existentes (expresiones de las
--     políticas, sin datos de filas).
-- -----------------------------------------------------------------------------
SELECT pol.tablename, pol.policyname, pol.cmd, pol.roles, pol.qual, pol.with_check
  FROM pg_catalog.pg_policies pol
 WHERE pol.schemaname = 'public'
   AND pol.tablename IN ('pedidos', 'empleados_negocios', 'negocios')
 ORDER BY pol.tablename, pol.policyname;


-- -----------------------------------------------------------------------------
-- B1. Línea base de pedidos ANTES de aplicar 006.
--     Conservar la salida (conteo y hash) con fecha y proyecto. La misma
--     consulta, idéntica, se ejecuta en V1 y en C2 de
--     006_verificacion_posterior.sql, y los tres resultados deben coincidir.
--     to_jsonb(p) incluye TODAS las columnas de cada fila y el orden por id es
--     determinista. Solo se muestra un conteo y un hash: ningún dato personal.
--     Limitaciones: si se añade una columna nueva a pedidos entre este
--     diagnóstico y la verificación, el hash cambia (006 y 007 no añaden
--     columnas a pedidos); y los timestamptz se serializan en la zona horaria
--     de la sesión, así que conviene usar el mismo cliente y la misma
--     configuración en las tres ejecuciones (el SQL Editor de Supabase usa UTC).
--     Si pedidos está vacía, el hash es el md5 de la cadena vacía.
-- -----------------------------------------------------------------------------
SELECT count(*) AS total,
       md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS hash
  FROM public.pedidos p;
