-- =============================================================================
-- Verificación posterior a las migraciones 006 y 007 (Catálogo)
--
-- NO EJECUTAR sin autorización expresa de la usuaria. Este archivo no se ha
-- ejecutado contra ninguna base de datos.
--
-- Orden del procedimiento de integración (design.md, tasks.md 4.2 a 4.8):
--   (1) diagnósticos previos de solo lectura (006_diagnosticos_previos.sql);
--   (2) aplicación individual de 006;
--   (3) verificación de solo lectura: PARTE A de este archivo;
--   (4) aplicación individual de 007;
--   (5) verificación de solo lectura: PARTE A otra vez;
--   (6) asignación autorizada del primer administrador;
--   (7) creación autorizada de usuarios y negocios de prueba;
--   (8) pruebas de comportamiento: PARTE B (y PARTE C), aislamiento y
--       concurrencia;
--   (9) regresión de Pedidos;
--   (10) validación manual del Catálogo.
--
-- Partes:
--   PARTE A  SOLO LECTURA (V1 a V9). No requiere usuarios de prueba. Se ejecuta
--            tras 006 (paso 3) y otra vez tras 007 (paso 5). Las comprobaciones
--            que dependen de 007 (EXECUTE de negocio_del_empleado y su
--            search_path) muestran "pendiente hasta 007" en el paso 3 en lugar
--            de fallar; en el paso 5 deben mostrar "ok".
--   PARTE B  Pruebas de comportamiento. REQUIERE usuarios de prueba (paso 7).
--            SÍ intentan escrituras, pero todas dentro de un único BEGIN; ...
--            ROLLBACK; explícito. Nada de lo que hacen persiste. Usan
--            set_config('request.jwt.claims', ..., true) y SET LOCAL ROLE para
--            actuar como un usuario autenticado. Requiere 006 y 007 aplicadas.
--   PARTE C  Comprobación posterior al ROLLBACK de la Parte B (solo lectura,
--            C1 a C5; C5 resume el estado completo esperado de la base).
--
-- Esta verificación NO crea usuarios ni negocios y NO modifica membresías ni
-- pedidos. Las pruebas de la Parte B usan usuarios que YA EXISTEN y que la
-- usuaria haya autorizado como cuentas de prueba (ver "Parámetros").
--
-- Parte A en el SQL Editor de Supabase: solo muestra el resultado de la última
-- consulta al ejecutar el archivo completo; ejecutar la Parte A consulta por
-- consulta (seleccionar una y ejecutar) para ver cada V.
--
-- Parámetros a rellenar en la Parte B (marcadores sin valores reales):
--   <UUID_ADMIN_NEGOCIO_A>     user_id de un administrador del negocio A
--   <UUID_EMPLEADO_NEGOCIO_A>  user_id de un empleado del MISMO negocio A
--   <UUID_ADMIN_NEGOCIO_B>     user_id de un administrador de OTRO negocio B
-- Sustituir los tres marcadores (con las comillas simples ya escritas) en el
-- primer SELECT set_config de la Parte B. Si queda un marcador sin sustituir, el
-- bloque de validación falla con FALLO PARAMETROS y no se prueba nada.
-- Las pruebas crean filas temporales con nombre que empieza por 'ZZ Verif'
-- (dentro del ROLLBACK). Si el negocio ya tuviera productos con ese nombre, los
-- resultados de la Parte B no serían fiables: la Parte C lo comprueba.
--
-- Asignación propuesta para la tarea 4.5 (design.md, "Verificación real del
-- aislamiento"): negocio A = negocio de prueba "ZZ Prueba A" con Administrador A
-- y Empleado A (cuentas de prueba, supabase/pruebas/4_5_crear_datos_prueba.sql);
-- negocio B = el negocio real, con su administrador real como Administrador B.
-- Es seguro porque las escrituras de la Parte B se descartan con ROLLBACK, las
-- lecturas del negocio B solo cuentan filas ajenas y la Parte B no llama a
-- funciones de Pedidos. Las secuencias (identidad "secuencia" de
-- registros_precio) avanzan aunque haya ROLLBACK: quedan huecos inocuos.
-- Cubre (Parte B):
--   B0/B0b  parámetros, exactamente 1 membresía por cuenta e instantánea
--           inicial (membresías, negocios y roles) para B11;
--   B1      datos de prueba; B2/B2a escritura directa prohibida (INSERT,
--           UPDATE, DELETE y TRUNCATE; incluye empleados_negocios y anon);
--   B3      permisos de empleado (CF102); B4/B4c aislamiento de escritura en
--           ambos sentidos; B4b aislamiento de lectura entre negocios;
--   B5      precios inválidos (CF113); B6 precio sin cambios (CF115) con control
--           positivo de 2 registros; B7 producto inactivo (CF117);
--   B7b     visibilidad de productos inactivos por rol (el administrador los ve,
--           el empleado no);
--   B8      reactivación con conflicto (CF107); B9 atomicidad (CF106/CF109) con
--           conteos completos del negocio A;
--   B10     historial inmutable (triggers); B10b cadena de precios por
--           secuencia y RPC del historial (como Administrador A);
--   B11     control final como propietario contra la instantánea (membresías,
--           negocios, precio del negocio B y pedidos);
--   B12     verifica que todos los bloques B0b a B11 (incluido B7b) dejaron su
--           marca de aprobación y emite 'OK B12: PARTE B APROBADA'.
-- Las pruebas por REST real se hacen aparte
-- (supabase/pruebas/4_5_pruebas_rest.md).
--
-- Cómo ejecutar la Parte B: pegar desde BEGIN; hasta ROLLBACK; y ejecutarla de
-- una sola vez. Cada prueba imprime NOTICE 'OK ...' o aborta con
-- EXCEPTION 'FALLO ...'. La aprobación completa se reconoce porque no hubo
-- ningún error y aparece el NOTICE 'OK B12: PARTE B APROBADA (todas las
-- comprobaciones)' (el SELECT 'PARTE B APROBADA' final solo es visible si el
-- cliente muestra ese resultado). Si el script se detiene por un FALLO o por un
-- error, la transacción queda abierta o abortada: ejecutar ROLLBACK;
-- manualmente antes de seguir. Los mensajes NOTICE se ven en la pestaña de
-- mensajes del cliente.
--
-- No cubierto aquí: la concurrencia entre dos sesiones (dos altas o
-- reactivaciones simultáneas con el mismo nombre, dos cambios de precio
-- simultáneos) requiere dos conexiones y se prueba aparte en la tarea 4.6.
--
-- Idempotencia de 006 (comprobación manual, con autorización aparte): volver a
-- ejecutar 006_catalogo.sql completo y comprobar que (1) termina sin error,
-- (2) los resultados de V1 (conteo y hash de pedidos) y V2 (membresías) no
-- cambian, y (3) los resultados de V3 a V8 son idénticos a los de antes de la
-- reejecución. Lo mismo para 007.
--
-- Nota de privilegios: la migración no modifica los privilegios de service_role
-- (no es una credencial de cliente). V3 los muestra solo como información; las
-- columnas "ok" evalúan únicamente a anon y authenticated.
-- =============================================================================

-- #############################################################################
-- PARTE A. CONSULTAS DE SOLO LECTURA
-- #############################################################################

-- -----------------------------------------------------------------------------
-- V1. Pedidos: conteo y hash. Consulta IDÉNTICA a la del bloque B1 de
--     006_diagnosticos_previos.sql y a la repetición C2 de la Parte C. Los dos
--     valores deben coincidir con los capturados ANTES de aplicar 006.
--     to_jsonb(p) incluye TODAS las columnas de cada fila y el orden por id es
--     determinista. Solo muestra un conteo y un hash: ningún dato personal.
--     Limitaciones: una columna nueva añadida a pedidos entre el diagnóstico y
--     esta verificación cambiaría el hash (006 y 007 no añaden columnas a
--     pedidos); y los timestamptz se serializan en la zona horaria de la sesión,
--     por lo que las dos capturas deben hacerse con el mismo cliente y la misma
--     configuración (el SQL Editor de Supabase usa UTC).
-- -----------------------------------------------------------------------------
SELECT count(*) AS total,
       md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS hash
  FROM public.pedidos p;


-- -----------------------------------------------------------------------------
-- V2. Membresías y roles.
--     Esperado: todas con rol = 'empleado', salvo las asignadas DESPUÉS con
--     autorización expresa de la usuaria (procedimiento de la tarea 1.6).
--     El total debe coincidir con el conteo P3 de los diagnósticos previos.
-- -----------------------------------------------------------------------------

-- V2a. Total y distribución por rol.
SELECT en.rol,
       count(*) AS membresias,
       count(DISTINCT en.negocio_id) AS negocios
  FROM public.empleados_negocios en
 GROUP BY en.rol
 ORDER BY en.rol;

-- V2b. Membresías por negocio (número ordinal, sin identificadores) y rol.
--      Comparar con P3 de los diagnósticos previos: cada negocio conserva el
--      mismo número de membresías y, antes del paso (6), todas son 'empleado'.
SELECT dense_rank() OVER (ORDER BY en.negocio_id) AS negocio_n,
       en.rol,
       count(*) AS membresias
  FROM public.empleados_negocios en
 GROUP BY en.negocio_id, en.rol
 ORDER BY negocio_n, en.rol;

-- V2c. Membresías con rol distinto de 'empleado' (solo el conteo). Cada una debe
--      corresponder a una asignación autorizada por la usuaria; antes del paso
--      (6) se espera 0.
SELECT count(*) AS membresias_no_empleado
  FROM public.empleados_negocios en
 WHERE en.rol IS DISTINCT FROM 'empleado';


-- -----------------------------------------------------------------------------
-- V3. Privilegios EFECTIVOS de tablas (incluyen lo heredado de PUBLIC).
--     Esperado para anon y authenticated: sin escritura, TRUNCATE, REFERENCES
--     TRIGGER ni MAINTAIN (PostgreSQL 17) en ninguna de las cuatro tablas;
--     SELECT solo para authenticated (empleados_negocios y las tres del
--     catálogo).
--     Las columnas de service_role son informativas y quedan excluidas de ok:
--     service_role conserva TRUNCATE, REFERENCES, TRIGGER y MAINTAIN sobre
--     empleados_negocios por los privilegios por defecto de Supabase y omite
--     RLS; su protección es no exponer la clave (el frontend bloquea
--     sb_secret_ / service_role). Revocarlos es un posible endurecimiento
--     futuro con autorización.
-- -----------------------------------------------------------------------------
SELECT t.tabla,
       r.rol,
       has_table_privilege(r.rol, t.tabla, 'SELECT')     AS puede_select,
       has_table_privilege(r.rol, t.tabla, 'INS' || 'ERT') AS puede_escritura_a,
       has_table_privilege(r.rol, t.tabla, 'UPD' || 'ATE') AS puede_escritura_b,
       has_table_privilege(r.rol, t.tabla, 'DEL' || 'ETE') AS puede_escritura_c,
       has_table_privilege(r.rol, t.tabla, 'TRUNCATE')   AS puede_truncate,
       has_table_privilege(r.rol, t.tabla, 'REFERENCES') AS puede_references,
       has_table_privilege(r.rol, t.tabla, 'TRIGGER')    AS puede_trigger,
       has_table_privilege(r.rol, t.tabla, 'MAINTAIN')   AS puede_maintain,
       CASE
         WHEN r.rol = 'service_role' THEN NULL
         ELSE (NOT has_table_privilege(r.rol, t.tabla, 'INS' || 'ERT')
               AND NOT has_table_privilege(r.rol, t.tabla, 'UPD' || 'ATE')
               AND NOT has_table_privilege(r.rol, t.tabla, 'DEL' || 'ETE')
               AND NOT has_table_privilege(r.rol, t.tabla, 'TRUNCATE')
               AND NOT has_table_privilege(r.rol, t.tabla, 'REFERENCES')
               AND NOT has_table_privilege(r.rol, t.tabla, 'TRIGGER')
               AND NOT has_table_privilege(r.rol, t.tabla, 'MAINTAIN')
               AND has_table_privilege(r.rol, t.tabla, 'SELECT') = (r.rol = 'authenticated'))
       END AS ok
  FROM (VALUES ('public.categorias'), ('public.productos'),
               ('public.registros_precio'), ('public.empleados_negocios'))
         AS t(tabla)
 CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rol)
 ORDER BY t.tabla, r.rol;

-- V3b. Privilegios por columna (UPDATE/INSERT/REFERENCES) de anon y
--      authenticated en las cuatro tablas, columna por columna, incluida
--      empleados_negocios.rol. Esperado: 0 filas.
SELECT t.tabla, a.attname AS columna, r.rol, p.privilegio
  FROM (VALUES ('public.categorias'), ('public.productos'),
               ('public.registros_precio'), ('public.empleados_negocios'))
         AS t(tabla)
 CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rol)
 CROSS JOIN (VALUES ('INS' || 'ERT'), ('UPD' || 'ATE'), ('REFERENCES')) AS p(privilegio)
  JOIN pg_catalog.pg_attribute a
    ON a.attrelid = t.tabla::regclass AND a.attnum > 0 AND NOT a.attisdropped
 WHERE has_column_privilege(r.rol, t.tabla, a.attname::text, p.privilegio)
 ORDER BY t.tabla, a.attname, r.rol, p.privilegio;


-- -----------------------------------------------------------------------------
-- V4. Privilegios EXECUTE efectivos de las funciones (firma exacta).
--     Esperado:
--       - Funciones que usa el cliente (RPC, auxiliares de membresía y
--         negocio_del_empleado): anon = false, authenticated = true,
--         service_role = false.
--       - normalizar_texto_catalogo y la función del trigger: las tres false.
--     La columna "resultado" compara con lo esperado para cada fila: 'ok',
--     'FALLO', 'FALTA LA FUNCION' o 'pendiente hasta 007' (negocio_del_empleado
--     antes de aplicar 007; no es un fallo en el paso (3)).
-- -----------------------------------------------------------------------------
SELECT f.firma,
       to_regprocedure(f.firma) IS NOT NULL AS firma_existe,
       has_function_privilege('anon',          to_regprocedure(f.firma), 'EXECUTE') AS anon,
       has_function_privilege('authenticated', to_regprocedure(f.firma), 'EXECUTE') AS authenticated,
       has_function_privilege('service_role',  to_regprocedure(f.firma), 'EXECUTE') AS service_role,
       f.cliente AS esperado_authenticated,
       CASE
         WHEN to_regprocedure(f.firma) IS NULL THEN 'FALTA LA FUNCION'
         -- negocio_del_empleado() solo queda endurecida (EXECUTE solo para
         -- authenticated y search_path vacío) al aplicar 007.
         WHEN f.firma = 'public.negocio_del_empleado()'
              AND NOT coalesce((SELECT pr.proconfig @> ARRAY['search_path=""']
                                  FROM pg_catalog.pg_proc pr
                                 WHERE pr.oid = to_regprocedure(f.firma)), false)
           THEN 'pendiente hasta 007'
         WHEN (has_function_privilege('anon',          to_regprocedure(f.firma), 'EXECUTE') = false
               AND has_function_privilege('service_role', to_regprocedure(f.firma), 'EXECUTE') = false
               AND has_function_privilege('authenticated', to_regprocedure(f.firma), 'EXECUTE') = f.cliente)
           THEN 'ok'
         ELSE 'FALLO'
       END AS resultado
  FROM (VALUES
    ('public.crear_producto(text,text,text,uuid,text,text)',   true),
    ('public.editar_producto(uuid,text,uuid,text,text)',       true),
    ('public.cambiar_precio_producto(uuid,text,text)',         true),
    ('public.cambiar_estado_producto(uuid,text)',              true),
    ('public.crear_categoria(text)',                           true),
    ('public.renombrar_categoria(uuid,text)',                  true),
    ('public.historial_precios_producto(uuid)',                true),
    ('public.membresia_actual()',                              true),
    ('public.es_administrador()',                              true),
    ('public.negocio_del_empleado()',                          true),
    ('public.normalizar_texto_catalogo(text)',                 false),
    ('public.rechazar_modificacion_registro_precio()',         false)
  ) AS f(firma, cliente)
 ORDER BY f.firma;


-- -----------------------------------------------------------------------------
-- V5. RLS y FORCE de las tablas, propietario y BYPASSRLS; propietario,
--     SECURITY DEFINER y search_path de cada función.
--     Esperado: rls_activo y rls_forzado = true en las tres tablas del catálogo;
--     omite_rls = true y propietario distinto de anon, authenticated,
--     authenticator y service_role. Las funciones SECURITY DEFINER llevan
--     proconfig = {search_path=""}.
-- -----------------------------------------------------------------------------
SELECT c.oid::regclass       AS tabla,
       r.rolname             AS propietario,
       r.rolsuper,
       r.rolbypassrls,
       (r.rolsuper OR r.rolbypassrls) AS omite_rls,
       c.relrowsecurity      AS rls_activo,
       c.relforcerowsecurity AS rls_forzado,
       (c.relrowsecurity AND c.relforcerowsecurity
        AND (r.rolsuper OR r.rolbypassrls)
        AND r.rolname NOT IN ('anon', 'authenticated', 'authenticator', 'service_role')) AS ok
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
 WHERE c.relnamespace = 'public'::regnamespace
   AND c.relname IN ('categorias', 'productos', 'registros_precio')
 ORDER BY c.relname;

SELECT p.oid::regprocedure AS funcion,
       r.rolname           AS propietario,
       (r.rolsuper OR r.rolbypassrls) AS omite_rls,
       p.prosecdef         AS security_definer,
       p.proconfig         AS configuracion,
       CASE
         WHEN p.proconfig @> ARRAY['search_path=""'] THEN 'ok'
         WHEN p.proname = 'negocio_del_empleado' THEN 'pendiente hasta 007'
         ELSE 'FALLO'
       END AS search_path_vacio
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('crear_producto', 'editar_producto',
                     'cambiar_precio_producto', 'cambiar_estado_producto',
                     'crear_categoria', 'renombrar_categoria',
                     'historial_precios_producto', 'membresia_actual',
                     'es_administrador', 'negocio_del_empleado',
                     'normalizar_texto_catalogo',
                     'rechazar_modificacion_registro_precio')
 ORDER BY p.proname;


-- -----------------------------------------------------------------------------
-- V6. Índices únicos parciales válidos.
--     Esperado: idx_productos_nombre_unico_activo e idx_productos_sku_unico
--     únicos, válidos, listos y con predicado; idx_categorias_nombre_unico
--     único y válido (de expresión, sin predicado).
-- -----------------------------------------------------------------------------
SELECT c.relname AS indice,
       i.indrelid::regclass AS tabla,
       i.indisunique AS unico,
       i.indisvalid  AS valido,
       i.indisready  AS listo,
       (i.indpred IS NOT NULL) AS parcial,
       pg_catalog.pg_get_indexdef(i.indexrelid) AS definicion
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
 WHERE c.relnamespace = 'public'::regnamespace
   AND c.relname IN ('idx_productos_nombre_unico_activo',
                     'idx_productos_sku_unico',
                     'idx_categorias_nombre_unico',
                     'idx_productos_negocio',
                     'idx_registros_precio_producto_secuencia',
                     'idx_registros_precio_producto_fecha')
 ORDER BY c.relname;
-- Esperado: idx_registros_precio_producto_secuencia presente, válido y con
-- definición (producto_id, secuencia DESC); idx_registros_precio_producto_fecha
-- ya no debe aparecer.


-- -----------------------------------------------------------------------------
-- V7. Triggers de inmutabilidad de registros_precio.
--     Esperado: dos filas, ambas con tgenabled = 'O' (habilitado), tipo_ok =
--     true y funcion = la de rechazo:
--       - trg_registros_precio_inmutable: por fila, BEFORE, UPDATE y DELETE
--         (tgtype = 1 + 2 + 8 + 16 = 27).
--       - trg_registros_precio_sin_truncate: por sentencia, BEFORE, TRUNCATE
--         (tgtype = 2 + 32 = 34).
-- -----------------------------------------------------------------------------
SELECT tg.tgname,
       tg.tgrelid::regclass AS tabla,
       tg.tgenabled,
       tg.tgtype,
       (tg.tgenabled = 'O') AS habilitado,
       CASE tg.tgname
         WHEN 'trg_registros_precio_inmutable'   THEN tg.tgtype = 27
         WHEN 'trg_registros_precio_sin_truncate' THEN tg.tgtype = 34
       END AS tipo_ok,
       tg.tgfoid::regproc AS funcion
  FROM pg_catalog.pg_trigger tg
 WHERE NOT tg.tgisinternal
   AND tg.tgname IN ('trg_registros_precio_inmutable',
                     'trg_registros_precio_sin_truncate')
 ORDER BY tg.tgname;


-- -----------------------------------------------------------------------------
-- V8. Políticas RLS y restricciones.
--     Esperado: solo políticas de lectura (cmd = SELECT) en las tres tablas del
--     catálogo y en empleados_negocios; todas las restricciones validadas.
-- -----------------------------------------------------------------------------
SELECT pol.tablename, pol.policyname, pol.cmd, pol.roles
  FROM pg_catalog.pg_policies pol
 WHERE pol.schemaname = 'public'
   AND pol.tablename IN ('categorias', 'productos', 'registros_precio',
                         'empleados_negocios')
 ORDER BY pol.tablename, pol.policyname;

SELECT con.conrelid::regclass AS tabla, con.conname, con.contype, con.convalidated
  FROM pg_catalog.pg_constraint con
 WHERE con.conrelid IN ('public.categorias'::regclass,
                        'public.productos'::regclass,
                        'public.registros_precio'::regclass,
                        'public.empleados_negocios'::regclass)
   AND NOT con.convalidated;
-- (la segunda consulta debe devolver 0 filas)


-- -----------------------------------------------------------------------------
-- V9. public.normalizar_texto_catalogo(entrada) contra el resultado esperado.
--     Los casos son los de src/utils/casosNormalizacionCatalogo.js (tarea 2.5),
--     copiados como VALUES; si cambia uno, cambiar el otro. Solo SELECT: no
--     escribe nada. La funcion no tiene EXECUTE para roles de cliente: ejecutar
--     como propietario (SQL Editor). Esperado: ok = true en todas las filas.
SELECT c.n,
       c.entrada,
       c.esperado,
       public.normalizar_texto_catalogo(c.entrada)                                 AS obtenido,
       public.normalizar_texto_catalogo(c.entrada) IS NOT DISTINCT FROM c.esperado AS ok
  FROM (VALUES
    ( 1, E'', E''),
    ( 2, E'   ', E''),
    ( 3, E'\t \u00a0 \n', E''),
    ( 4, E'áéíóú', E'aeiou'),
    ( 5, E'ÁÉÍÓÚ', E'aeiou'),
    ( 6, E'àèìòù', E'aeiou'),
    ( 7, E'ÀÈÌÒÙ', E'aeiou'),
    ( 8, E'äëïöü', E'aeiou'),
    ( 9, E'ÄËÏÖÜ', E'aeiou'),
    (10, E'âêîôû', E'aeiou'),
    (11, E'ÂÊÎÔÛ', E'aeiou'),
    (12, E'ãõ', E'ao'),
    (13, E'ÃÕ', E'ao'),
    (14, E'Pingüino', E'pinguino'),
    (15, E'PINGÜINO', E'pinguino'),
    (16, E'Çá', E'ca'),
    (17, E'ç', E'c'),
    (18, E'Peña', E'peña'),
    (19, E'PEÑA', E'peña'),
    (20, E'Pen\u0303a', E'peña'),
    (21, E'PEN\u0303A', E'peña'),
    (22, E'Pena', E'pena'),
    (23, E'ÑANDÚ', E'ñandu'),
    (24, E'a\u0301', E'a'),
    (25, E'U\u0308', E'u'),
    (26, E'Jose\u0301', E'jose'),
    (27, E'LONGANIZA 500 G', E'longaniza 500 g'),
    (28, E'Costilla 2da', E'costilla 2da'),
    (29, E'  Jamón   Serrano  ', E'jamon serrano'),
    (30, E'  ÁRBOL   Peña ', E'arbol peña'),
    (31, E'a\u00a0b', E'a b'),
    (32, E'a\tb', E'a b'),
    (33, E'a\nb', E'a b'),
    (34, E'a\u00a0\tb', E'a b'),
    (35, E'\t a \u00a0\t b \n', E'a b'),
    (36, E'\u00a0Ñu\u00a0', E'ñu')
  ) AS c(n, entrada, esperado)
 ORDER BY c.n;


-- #############################################################################
-- PARTE B. PRUEBAS DE COMPORTAMIENTO (TODO DENTRO DE BEGIN ... ROLLBACK)
-- #############################################################################

BEGIN;

-- -----------------------------------------------------------------------------
-- B0. Parámetros. SUSTITUIR los tres marcadores por UUID reales de cuentas de
--     prueba autorizadas (usuarias/usuarios que ya existen). No hay valores
--     reales en este archivo.
-- -----------------------------------------------------------------------------
SELECT set_config('carniflow.t_admin_a',    '<UUID_ADMIN_NEGOCIO_A>',    true),
       set_config('carniflow.t_empleado_a', '<UUID_EMPLEADO_NEGOCIO_A>', true),
       set_config('carniflow.t_admin_b',    '<UUID_ADMIN_NEGOCIO_B>',    true);

-- -----------------------------------------------------------------------------
-- B0b. Validación de parámetros e instantánea inicial. Corre con el rol de
--      sesión (propietario, que omite RLS), por lo que ve todas las membresías.
--      Exige que cada una de las tres cuentas tenga exactamente UNA membresía
--      y guarda, solo dentro de la transacción (set_config con true), una
--      instantánea que B11 compara al final: conteo y md5 de
--      empleados_negocios y de negocios (to_jsonb ordenado por id) y el
--      negocio_id y el rol de cada cuenta. No se muestran datos.
-- -----------------------------------------------------------------------------
DO $b0$
DECLARE
  v_admin_a    uuid;
  v_empleado_a uuid;
  v_admin_b    uuid;
  v_negocio_a  uuid;
  v_negocio_a2 uuid;
  v_negocio_b  uuid;
  v_rol_a      text;
  v_rol_e      text;
  v_rol_b      text;
  v_cuenta     uuid;
  v_membresias int;
  v_en_n       bigint;
  v_en_md5     text;
  v_neg_n      bigint;
  v_neg_md5    text;
BEGIN
  BEGIN
    v_admin_a    := current_setting('carniflow.t_admin_a')::uuid;
    v_empleado_a := current_setting('carniflow.t_empleado_a')::uuid;
    v_admin_b    := current_setting('carniflow.t_admin_b')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'FALLO PARAMETROS: sustituye los tres marcadores <UUID_...> por UUID válidos';
  END;

  FOREACH v_cuenta IN ARRAY ARRAY[v_admin_a, v_empleado_a, v_admin_b] LOOP
    SELECT count(*) INTO v_membresias
      FROM public.empleados_negocios en WHERE en.user_id = v_cuenta;
    IF v_membresias IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'FALLO PARAMETROS: cada cuenta de prueba debe tener exactamente 1 membresía (obtenidas %)', v_membresias;
    END IF;
  END LOOP;

  SELECT en.negocio_id, en.rol INTO v_negocio_a,  v_rol_a
    FROM public.empleados_negocios en WHERE en.user_id = v_admin_a;
  SELECT en.negocio_id, en.rol INTO v_negocio_a2, v_rol_e
    FROM public.empleados_negocios en WHERE en.user_id = v_empleado_a;
  SELECT en.negocio_id, en.rol INTO v_negocio_b,  v_rol_b
    FROM public.empleados_negocios en WHERE en.user_id = v_admin_b;

  IF v_rol_a IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'FALLO PARAMETROS: t_admin_a no existe o no es administrador';
  END IF;
  IF v_rol_e IS DISTINCT FROM 'empleado' OR v_negocio_a2 IS DISTINCT FROM v_negocio_a THEN
    RAISE EXCEPTION 'FALLO PARAMETROS: t_empleado_a debe ser empleado del mismo negocio que t_admin_a';
  END IF;
  IF v_rol_b IS DISTINCT FROM 'administrador'
     OR v_negocio_b IS NULL OR v_negocio_b IS NOT DISTINCT FROM v_negocio_a THEN
    RAISE EXCEPTION 'FALLO PARAMETROS: t_admin_b debe ser administrador de un negocio distinto al de t_admin_a';
  END IF;

  -- Identificadores de los dos negocios, para las comprobaciones de lectura
  -- aislada de B4b y B9 (solo dentro de la transacción; no se muestran).
  PERFORM set_config('carniflow.t_negocio_a', v_negocio_a::text, true);
  PERFORM set_config('carniflow.t_negocio_b', v_negocio_b::text, true);

  -- Instantánea para B11.
  SELECT count(*), md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
    INTO v_en_n, v_en_md5
    FROM public.empleados_negocios en;
  SELECT count(*), md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
    INTO v_neg_n, v_neg_md5
    FROM public.negocios n;
  PERFORM set_config('carniflow.s_en_n',      v_en_n::text,       true);
  PERFORM set_config('carniflow.s_en_md5',    v_en_md5,           true);
  PERFORM set_config('carniflow.s_neg_n',     v_neg_n::text,      true);
  PERFORM set_config('carniflow.s_neg_md5',   v_neg_md5,          true);
  PERFORM set_config('carniflow.s_admin_a_negocio', v_negocio_a::text,  true);
  PERFORM set_config('carniflow.s_admin_a_rol',     v_rol_a,            true);
  PERFORM set_config('carniflow.s_empleado_a_negocio', v_negocio_a2::text, true);
  PERFORM set_config('carniflow.s_empleado_a_rol',     v_rol_e,            true);
  PERFORM set_config('carniflow.s_admin_b_negocio', v_negocio_b::text,  true);
  PERFORM set_config('carniflow.s_admin_b_rol',     v_rol_b,            true);

  RAISE NOTICE 'OK B0: parámetros válidos (negocio A y negocio B distintos) e instantánea guardada';
  PERFORM set_config('carniflow.ok_b0b', '1', true);
END
$b0$;


-- Todo lo que sigue (hasta B10) se ejecuta como un usuario autenticado, sin
-- privilegios de propietario.
SET LOCAL ROLE authenticated;


-- -----------------------------------------------------------------------------
-- B1. Datos de prueba (dentro del ROLLBACK), creados con las funciones reales.
--     Negocio B: una categoría y un producto. Negocio A: UNA categoría, un
--     producto con SKU (A1) y otro sin SKU (A2).
-- -----------------------------------------------------------------------------
DO $b1$
DECLARE
  v_n int;
  v_ant text;
BEGIN
  -- Negocio B
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_b'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_b'), true);

  PERFORM set_config('carniflow.t_cat_b',
    (public.crear_categoria('ZZ Verif Categoria B')).id::text, true);
  PERFORM set_config('carniflow.t_prod_b',
    (public.crear_producto('ZZ Verif Producto B', 'pieza', '50.00',
                           current_setting('carniflow.t_cat_b')::uuid)).id::text, true);

  -- Negocio A
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  PERFORM set_config('carniflow.t_cat_a',
    (public.crear_categoria('ZZ Verif Categoria A')).id::text, true);
  PERFORM set_config('carniflow.t_prod_a',
    (public.crear_producto('ZZ Verif Producto A1', 'kilogramo', '100.00',
                           current_setting('carniflow.t_cat_a')::uuid,
                           'prueba', 'ZZVERIF-A1')).id::text, true);
  PERFORM set_config('carniflow.t_prod_a2',
    (public.crear_producto('ZZ Verif Producto A2', 'pieza', '80.00')).id::text, true);

  -- El alta registra el precio inicial (precio_anterior NULL) en el historial.
  SELECT count(*), max(rp.precio_nuevo::text)
    INTO v_n, v_ant
    FROM public.registros_precio rp
   WHERE rp.producto_id = current_setting('carniflow.t_prod_a')::uuid
     AND rp.precio_anterior IS NULL;
  IF v_n IS DISTINCT FROM 1 OR v_ant IS DISTINCT FROM '100.00' THEN
    RAISE EXCEPTION 'FALLO B1: el alta no dejó exactamente un registro de precio inicial (registros=%, precio=%)', v_n, v_ant;
  END IF;

  RAISE NOTICE 'OK B1: datos de prueba creados (se descartan con ROLLBACK)';
  PERFORM set_config('carniflow.ok_b1', '1', true);
END
$b1$;


-- -----------------------------------------------------------------------------
-- B2. Escritura directa rechazada: INSERT, UPDATE y DELETE en las tres tablas
--     del catálogo y en empleados_negocios (incluido UPDATE del rol), más
--     TRUNCATE de las cuatro tablas. Se prueba como administrador y como
--     empleado (16 sentencias por cuenta). Esperado: SQLSTATE 42501
--     (insufficient_privilege) en cada sentencia. La lectura/escritura de anon
--     se prueba en B2a.
-- -----------------------------------------------------------------------------
DO $b2$
DECLARE
  v_clave   text;
  v_sql     text;
  v_estado  text;
  v_sents   text[];
BEGIN
  FOREACH v_clave IN ARRAY ARRAY['carniflow.t_admin_a', 'carniflow.t_empleado_a'] LOOP
    PERFORM set_config('request.jwt.claims',
      jsonb_build_object('sub', current_setting(v_clave),
                         'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', current_setting(v_clave), true);

    v_sents := ARRAY[
      'INSERT INTO public.categorias (negocio_id, nombre) VALUES (public.negocio_del_empleado(), ''ZZ directo'')',
      'UPDATE public.categorias SET nombre = ''ZZ directo'' WHERE negocio_id = public.negocio_del_empleado()',
      'DELETE FROM public.categorias WHERE negocio_id = public.negocio_del_empleado()',
      'INSERT INTO public.productos (negocio_id, nombre, unidad_venta, precio_vigente) VALUES (public.negocio_del_empleado(), ''ZZ directo'', ''pieza'', 1)',
      format('UPDATE public.productos SET precio_vigente = 1 WHERE id = %L::uuid', current_setting('carniflow.t_prod_a')),
      format('DELETE FROM public.productos WHERE id = %L::uuid', current_setting('carniflow.t_prod_a')),
      format('INSERT INTO public.registros_precio (negocio_id, producto_id, precio_nuevo) VALUES (public.negocio_del_empleado(), %L::uuid, 1)', current_setting('carniflow.t_prod_a')),
      format('UPDATE public.registros_precio SET motivo = ''x'' WHERE producto_id = %L::uuid', current_setting('carniflow.t_prod_a')),
      format('DELETE FROM public.registros_precio WHERE producto_id = %L::uuid', current_setting('carniflow.t_prod_a')),
      'UPDATE public.empleados_negocios SET rol = ''administrador'' WHERE user_id = auth.uid()',
      'INSERT INTO public.empleados_negocios (user_id, negocio_id, rol) VALUES (gen_random_uuid(), public.negocio_del_empleado(), ''administrador'')',
      'DELETE FROM public.empleados_negocios WHERE user_id = auth.uid()',
      'TRUNCATE TABLE public.categorias',
      'TRUNCATE TABLE public.productos',
      'TRUNCATE TABLE public.registros_precio',
      'TRUNCATE TABLE public.empleados_negocios'
    ];

    FOREACH v_sql IN ARRAY v_sents LOOP
      v_estado := 'sin_error';
      BEGIN
        EXECUTE v_sql;
      EXCEPTION WHEN OTHERS THEN
        v_estado := SQLSTATE;
      END;
      IF v_estado IS NOT DISTINCT FROM '42501' THEN
        RAISE NOTICE 'OK B2 (%): rechazada con 42501: %', v_clave, v_sql;
      ELSE
        RAISE EXCEPTION 'FALLO B2 (%): esperado 42501, obtenido % en: %', v_clave, v_estado, v_sql;
      END IF;
    END LOOP;
  END LOOP;

  PERFORM set_config('carniflow.ok_b2', '1', true);
END
$b2$;

-- anon: ni lectura ni escritura de las tablas del catálogo.
SET LOCAL ROLE anon;

DO $b2a$
DECLARE
  v_sql    text;
  v_estado text;
BEGIN
  FOREACH v_sql IN ARRAY ARRAY[
    'SELECT count(*) FROM public.productos',
    'SELECT count(*) FROM public.categorias',
    'SELECT count(*) FROM public.registros_precio',
    'INSERT INTO public.categorias (negocio_id, nombre) VALUES (gen_random_uuid(), ''ZZ anon'')',
    'UPDATE public.productos SET precio_vigente = 1',
    'DELETE FROM public.registros_precio',
    'TRUNCATE TABLE public.registros_precio'
  ] LOOP
    v_estado := 'sin_error';
    BEGIN
      EXECUTE v_sql;
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS NOT DISTINCT FROM '42501' THEN
      RAISE NOTICE 'OK B2a (anon): rechazada con 42501: %', v_sql;
    ELSE
      RAISE EXCEPTION 'FALLO B2a (anon): esperado 42501, obtenido % en: %', v_estado, v_sql;
    END IF;
  END LOOP;

  PERFORM set_config('carniflow.ok_b2a', '1', true);
END
$b2a$;

SET LOCAL ROLE authenticated;


-- -----------------------------------------------------------------------------
-- B3. Empleado rechazado en todas las funciones de administrador (CF102).
-- -----------------------------------------------------------------------------
DO $b3$
DECLARE
  v_sql    text;
  v_estado text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_empleado_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_empleado_a'), true);

  FOREACH v_sql IN ARRAY ARRAY[
    format('SELECT public.crear_producto(%L, %L, %L)', 'ZZ Verif Empleado', 'pieza', '10.00'),
    format('SELECT public.editar_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), 'ZZ Verif Empleado'),
    format('SELECT public.cambiar_precio_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), '120.00'),
    format('SELECT public.cambiar_estado_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), 'inactivo'),
    format('SELECT public.crear_categoria(%L)', 'ZZ Verif Empleado'),
    format('SELECT public.renombrar_categoria(%L::uuid, %L)', current_setting('carniflow.t_cat_a'), 'ZZ Verif Empleado'),
    format('SELECT * FROM public.historial_precios_producto(%L::uuid)', current_setting('carniflow.t_prod_a'))
  ] LOOP
    v_estado := 'sin_error';
    BEGIN
      EXECUTE v_sql;
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS NOT DISTINCT FROM 'CF102' THEN
      RAISE NOTICE 'OK B3: empleado rechazado con CF102: %', v_sql;
    ELSE
      RAISE EXCEPTION 'FALLO B3: esperado CF102, obtenido % en: %', v_estado, v_sql;
    END IF;
  END LOOP;

  PERFORM set_config('carniflow.ok_b3', '1', true);
END
$b3$;


-- -----------------------------------------------------------------------------
-- B4. Recurso de otro negocio: producto = CF103, categoría = CF104. Se prueba
--     con el administrador del negocio A sobre recursos reales del negocio B y
--     con un UUID inexistente (la respuesta debe ser la misma).
-- -----------------------------------------------------------------------------
DO $b4$
DECLARE
  v_caso     record;
  v_estado   text;
  v_inexist  text := gen_random_uuid()::text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  FOR v_caso IN
    SELECT * FROM (VALUES
      (format('SELECT public.editar_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_b'), 'ZZ Verif Ajeno'), 'CF103'),
      (format('SELECT public.cambiar_precio_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_b'), '60.00'), 'CF103'),
      (format('SELECT public.cambiar_estado_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_b'), 'inactivo'), 'CF103'),
      (format('SELECT * FROM public.historial_precios_producto(%L::uuid)', current_setting('carniflow.t_prod_b')), 'CF103'),
      (format('SELECT public.editar_producto(%L::uuid, %L)', v_inexist, 'ZZ Verif Inexistente'), 'CF103'),
      (format('SELECT public.renombrar_categoria(%L::uuid, %L)', current_setting('carniflow.t_cat_b'), 'ZZ Verif Ajena'), 'CF104'),
      (format('SELECT public.renombrar_categoria(%L::uuid, %L)', v_inexist, 'ZZ Verif Inexistente'), 'CF104'),
      (format('SELECT public.crear_producto(%L, %L, %L, %L::uuid)', 'ZZ Verif Cat Ajena', 'pieza', '10.00', current_setting('carniflow.t_cat_b')), 'CF104'),
      (format('SELECT public.editar_producto(%L::uuid, %L, %L::uuid)', current_setting('carniflow.t_prod_a'), 'ZZ Verif Producto A1', current_setting('carniflow.t_cat_b')), 'CF104')
    ) AS t(sentencia, esperado)
  LOOP
    v_estado := 'sin_error';
    BEGIN
      EXECUTE v_caso.sentencia;
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS NOT DISTINCT FROM v_caso.esperado THEN
      RAISE NOTICE 'OK B4: % en: %', v_estado, v_caso.sentencia;
    ELSE
      RAISE EXCEPTION 'FALLO B4: esperado %, obtenido % en: %', v_caso.esperado, v_estado, v_caso.sentencia;
    END IF;
  END LOOP;

  PERFORM set_config('carniflow.ok_b4', '1', true);
END
$b4$;


-- -----------------------------------------------------------------------------
-- B4b. Lectura aislada entre negocios (RLS). Para cada actor (empleado A,
--      administrador A y administrador B) se lee, con el rol authenticated:
--        - filas de OTRO negocio en las tres tablas: deben ser 0 (o rechazo
--          42501, que también cuenta como aislamiento);
--        - controles positivos, para que el 0 no sea vacío: el actor ve filas de
--          productos y categorías de su propio negocio; el administrador ve
--          registros_precio propios; el empleado ve 0 registros_precio (o
--          rechazo).
--      El empleado también debe ver 0 productos inactivos, pero en este punto
--      AÚN NO existe ningún producto inactivo (A2 se desactiva en B7): esa
--      comprobación aquí es solo un control previo. La prueba real de que el
--      empleado no ve inactivos (y de que el administrador sí) está en B7b.
--      No se muestran datos: solo conteos.
-- -----------------------------------------------------------------------------
DO $b4b$
DECLARE
  v_actor    record;
  v_tabla    text;
  v_propio   uuid;
  v_n        bigint;
  v_negocio_a uuid := current_setting('carniflow.t_negocio_a')::uuid;
  v_negocio_b uuid := current_setting('carniflow.t_negocio_b')::uuid;
BEGIN
  FOR v_actor IN
    SELECT * FROM (VALUES
      ('carniflow.t_empleado_a', 'empleado',      'A'),
      ('carniflow.t_admin_a',    'administrador', 'A'),
      ('carniflow.t_admin_b',    'administrador', 'B')
    ) AS t(clave, rol, negocio)
  LOOP
    PERFORM set_config('request.jwt.claims',
      jsonb_build_object('sub', current_setting(v_actor.clave),
                         'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', current_setting(v_actor.clave), true);

    v_propio := CASE WHEN v_actor.negocio = 'A' THEN v_negocio_a ELSE v_negocio_b END;

    FOREACH v_tabla IN ARRAY ARRAY['productos', 'categorias', 'registros_precio'] LOOP
      -- Filas de cualquier otro negocio: 0 o rechazo.
      BEGIN
        EXECUTE format('SELECT count(*) FROM public.%I WHERE negocio_id IS DISTINCT FROM %L::uuid', v_tabla, v_propio)
          INTO v_n;
      EXCEPTION WHEN insufficient_privilege THEN
        v_n := 0;
      END;
      IF v_n IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'FALLO B4b (% %): % filas de otro negocio visibles en %',
          v_actor.rol, v_actor.negocio, v_n, v_tabla;
      END IF;
      RAISE NOTICE 'OK B4b (% %): 0 filas de otro negocio en %', v_actor.rol, v_actor.negocio, v_tabla;
    END LOOP;

    -- Controles positivos sobre el propio negocio.
    SELECT count(*) INTO v_n FROM public.productos p WHERE p.negocio_id = v_propio;
    IF v_n IS NOT DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'FALLO B4b (% %): el actor no ve los productos de su propio negocio', v_actor.rol, v_actor.negocio;
    END IF;
    SELECT count(*) INTO v_n FROM public.categorias c WHERE c.negocio_id = v_propio;
    IF v_n IS NOT DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'FALLO B4b (% %): el actor no ve las categorías de su propio negocio', v_actor.rol, v_actor.negocio;
    END IF;

    BEGIN
      SELECT count(*) INTO v_n FROM public.registros_precio rp WHERE rp.negocio_id = v_propio;
    EXCEPTION WHEN insufficient_privilege THEN
      v_n := 0;
    END;
    IF v_actor.rol IS NOT DISTINCT FROM 'administrador' AND v_n IS NOT DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'FALLO B4b (% %): el administrador no ve el historial de su propio negocio', v_actor.rol, v_actor.negocio;
    END IF;
    IF v_actor.rol IS NOT DISTINCT FROM 'empleado' THEN
      IF v_n IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'FALLO B4b: el empleado ve % registros_precio de su negocio (esperado 0)', v_n;
      END IF;
      -- Control previo: aún no hay inactivos (la prueba real está en B7b).
      SELECT count(*) INTO v_n FROM public.productos p WHERE p.estado IS NOT DISTINCT FROM 'inactivo';
      IF v_n IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'FALLO B4b: el empleado ve % productos inactivos (esperado 0)', v_n;
      END IF;
    END IF;
    RAISE NOTICE 'OK B4b (% %): controles positivos del propio negocio', v_actor.rol, v_actor.negocio;
  END LOOP;

  PERFORM set_config('carniflow.ok_b4b', '1', true);
END
$b4b$;


-- -----------------------------------------------------------------------------
-- B4c. Sentido inverso de B4: el administrador del negocio B intenta usar
--      recursos reales del negocio A. Producto = CF103, categoría = CF104. Además
--      el mensaje de error de un id ajeno debe ser idéntico al de un id
--      inexistente (no se distingue "existe en otro negocio" de "no existe").
-- -----------------------------------------------------------------------------
DO $b4c$
DECLARE
  v_caso     record;
  v_estado   text;
  v_inexist  text := gen_random_uuid()::text;
  v_msg_ajeno    text;
  v_msg_inexist  text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_b'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_b'), true);

  FOR v_caso IN
    SELECT * FROM (VALUES
      (format('SELECT public.editar_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), 'ZZ Verif Ajeno'), 'CF103'),
      (format('SELECT public.cambiar_precio_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), '60.00'), 'CF103'),
      (format('SELECT public.cambiar_estado_producto(%L::uuid, %L)', current_setting('carniflow.t_prod_a'), 'inactivo'), 'CF103'),
      (format('SELECT * FROM public.historial_precios_producto(%L::uuid)', current_setting('carniflow.t_prod_a')), 'CF103'),
      (format('SELECT public.renombrar_categoria(%L::uuid, %L)', current_setting('carniflow.t_cat_a'), 'ZZ Verif Ajena'), 'CF104'),
      (format('SELECT public.crear_producto(%L, %L, %L, %L::uuid)', 'ZZ Verif Cat Ajena B', 'pieza', '10.00', current_setting('carniflow.t_cat_a')), 'CF104'),
      (format('SELECT public.editar_producto(%L::uuid, %L, %L::uuid)', current_setting('carniflow.t_prod_b'), 'ZZ Verif Producto B', current_setting('carniflow.t_cat_a')), 'CF104')
    ) AS t(sentencia, esperado)
  LOOP
    v_estado := 'sin_error';
    BEGIN
      EXECUTE v_caso.sentencia;
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS NOT DISTINCT FROM v_caso.esperado THEN
      RAISE NOTICE 'OK B4c: % en: %', v_estado, v_caso.sentencia;
    ELSE
      RAISE EXCEPTION 'FALLO B4c: esperado %, obtenido % en: %', v_caso.esperado, v_estado, v_caso.sentencia;
    END IF;
  END LOOP;

  -- Indistinguible: mismo SQLSTATE y mismo mensaje para un id ajeno y uno inexistente.
  BEGIN
    PERFORM public.cambiar_precio_producto(current_setting('carniflow.t_prod_a')::uuid, '60.00');
  EXCEPTION WHEN OTHERS THEN
    v_msg_ajeno := SQLSTATE || '|' || SQLERRM;
  END;
  BEGIN
    PERFORM public.cambiar_precio_producto(v_inexist::uuid, '60.00');
  EXCEPTION WHEN OTHERS THEN
    v_msg_inexist := SQLSTATE || '|' || SQLERRM;
  END;
  IF v_msg_ajeno IS NULL OR v_msg_inexist IS NULL OR v_msg_ajeno IS DISTINCT FROM v_msg_inexist THEN
    RAISE EXCEPTION 'FALLO B4c: la respuesta para un id ajeno difiere de la de un id inexistente (%, %)',
      v_msg_ajeno, v_msg_inexist;
  END IF;
  RAISE NOTICE 'OK B4c: id ajeno e id inexistente dan la misma respuesta (%)', v_msg_ajeno;

  PERFORM set_config('carniflow.ok_b4c', '1', true);
END
$b4c$;


-- -----------------------------------------------------------------------------
-- B5. Precio inválido (CF113): 3 decimales, negativo, NaN, exponente y otros
--     formatos. Sin redondeo: tras los intentos, el producto conserva su precio
--     y no hay registros nuevos ni productos nuevos.
-- -----------------------------------------------------------------------------
DO $b5$
DECLARE
  v_valor    text;
  v_estado   text;
  v_precio   text;
  v_registros int;
  v_nuevos   int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  FOREACH v_valor IN ARRAY ARRAY[
    '10.005', '10.001', '99.999', '-1', '-0.01', 'NaN', 'Infinity', '-Infinity',
    '1e3', '1E3', '1e-2', '1,000.00', '1 000', '10.', '.5', 'abc', '0', '0.00',
    '', ' ', '10000000.00', '123456789', '+5', NULL
  ] LOOP
    -- Cambio de precio sobre el producto A1.
    v_estado := 'sin_error';
    BEGIN
      PERFORM public.cambiar_precio_producto(
        current_setting('carniflow.t_prod_a')::uuid, v_valor);
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS DISTINCT FROM 'CF113' THEN
      RAISE EXCEPTION 'FALLO B5: cambiar_precio_producto con % esperado CF113, obtenido %',
        coalesce(quote_literal(v_valor), 'NULL'), v_estado;
    END IF;

    -- Alta con el mismo precio inválido.
    v_estado := 'sin_error';
    BEGIN
      PERFORM public.crear_producto('ZZ Verif Precio Invalido', 'pieza', v_valor);
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS DISTINCT FROM 'CF113' THEN
      RAISE EXCEPTION 'FALLO B5: crear_producto con % esperado CF113, obtenido %',
        coalesce(quote_literal(v_valor), 'NULL'), v_estado;
    END IF;

    RAISE NOTICE 'OK B5: precio % rechazado con CF113', coalesce(quote_literal(v_valor), 'NULL');
  END LOOP;

  -- Sin redondeo y sin efectos secundarios.
  SELECT p.precio_vigente::text INTO v_precio
    FROM public.productos p
   WHERE p.id = current_setting('carniflow.t_prod_a')::uuid;
  SELECT count(*) INTO v_registros
    FROM public.registros_precio rp
   WHERE rp.producto_id = current_setting('carniflow.t_prod_a')::uuid;
  SELECT count(*) INTO v_nuevos
    FROM public.productos p
   WHERE p.nombre = 'ZZ Verif Precio Invalido';

  IF v_precio IS DISTINCT FROM '100.00' OR v_registros IS DISTINCT FROM 1
     OR v_nuevos IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'FALLO B5: efectos tras precios inválidos (precio=%, registros=%, productos nuevos=%); se esperaba 100.00, 1 y 0',
      v_precio, v_registros, v_nuevos;
  END IF;
  RAISE NOTICE 'OK B5: sin redondeo; precio sigue en %, sin registros ni productos nuevos', v_precio;

  PERFORM set_config('carniflow.ok_b5', '1', true);
END
$b5$;


-- -----------------------------------------------------------------------------
-- B6. Precio sin cambios (CF115) sin registro. Primero un cambio válido como
--     control positivo: 100.00 -> 110.50 debe dejar A1 con EXACTAMENTE 2
--     registros (el alta y el cambio), el registro de 110.50 con
--     precio_anterior 100.00 y precio_vigente 110.50. Después el mismo precio,
--     en tres formas de escribirlo, debe dar CF115 y dejar exactamente 2
--     registros, el mismo precio vigente y actualizado_en sin cambios.
-- -----------------------------------------------------------------------------
DO $b6$
DECLARE
  v_id       uuid := current_setting('carniflow.t_prod_a')::uuid;
  v_valor    text;
  v_estado   text;
  v_antes    int;
  v_despues  int;
  v_n110     int;
  v_act_ant  timestamptz;
  v_act_des  timestamptz;
  v_anterior text;
  v_vigente  text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  PERFORM public.cambiar_precio_producto(v_id, '110.50', 'ZZ Verif control');

  SELECT count(*) INTO v_antes FROM public.registros_precio rp WHERE rp.producto_id = v_id;
  SELECT count(*), max(rp.precio_anterior::text)
    INTO v_n110, v_anterior
    FROM public.registros_precio rp
   WHERE rp.producto_id = v_id AND rp.precio_nuevo = 110.50;
  SELECT p.precio_vigente::text, p.actualizado_en
    INTO v_vigente, v_act_ant
    FROM public.productos p WHERE p.id = v_id;

  IF v_antes IS DISTINCT FROM 2 OR v_n110 IS DISTINCT FROM 1
     OR v_anterior IS DISTINCT FROM '100.00' OR v_vigente IS DISTINCT FROM '110.50' THEN
    RAISE EXCEPTION 'FALLO B6: el cambio válido no dejó 2 registros con precio_anterior 100.00 y vigente 110.50 (registros=%, de 110.50=%, anterior=%, vigente=%)',
      v_antes, v_n110, v_anterior, v_vigente;
  END IF;

  FOREACH v_valor IN ARRAY ARRAY['110.50', '110.5', ' 110.50 '] LOOP
    v_estado := 'sin_error';
    BEGIN
      PERFORM public.cambiar_precio_producto(v_id, v_valor);
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS DISTINCT FROM 'CF115' THEN
      RAISE EXCEPTION 'FALLO B6: precio igual % esperado CF115, obtenido %', quote_literal(v_valor), v_estado;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_despues FROM public.registros_precio rp WHERE rp.producto_id = v_id;
  SELECT p.precio_vigente::text, p.actualizado_en
    INTO v_vigente, v_act_des
    FROM public.productos p WHERE p.id = v_id;

  IF v_despues IS DISTINCT FROM 2 OR v_act_des IS DISTINCT FROM v_act_ant
     OR v_vigente IS DISTINCT FROM '110.50' THEN
    RAISE EXCEPTION 'FALLO B6: CF115 dejó efectos (registros % -> %, actualizado_en % -> %, vigente=%)',
      v_antes, v_despues, v_act_ant, v_act_des, v_vigente;
  END IF;
  RAISE NOTICE 'OK B6: CF115 sin registro nuevo ni cambio en actualizado_en (registros = %)', v_despues;

  PERFORM set_config('carniflow.ok_b6', '1', true);
END
$b6$;


-- -----------------------------------------------------------------------------
-- B7. Producto inactivo: cambiar su precio es CF117 y no deja registro.
-- -----------------------------------------------------------------------------
DO $b7$
DECLARE
  v_id       uuid := current_setting('carniflow.t_prod_a2')::uuid;
  v_estado   text := 'sin_error';
  v_antes    int;
  v_despues  int;
  v_precio   text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  PERFORM public.cambiar_estado_producto(v_id, 'inactivo');
  SELECT count(*) INTO v_antes FROM public.registros_precio rp WHERE rp.producto_id = v_id;

  BEGIN
    PERFORM public.cambiar_precio_producto(v_id, '90.00');
  EXCEPTION WHEN OTHERS THEN
    v_estado := SQLSTATE;
  END;

  SELECT count(*) INTO v_despues FROM public.registros_precio rp WHERE rp.producto_id = v_id;
  SELECT p.precio_vigente::text INTO v_precio FROM public.productos p WHERE p.id = v_id;

  IF v_estado IS DISTINCT FROM 'CF117' OR v_despues IS DISTINCT FROM v_antes
     OR v_precio IS DISTINCT FROM '80.00' THEN
    RAISE EXCEPTION 'FALLO B7: esperado CF117 sin cambios (estado=%, registros % -> %, precio=%)',
      v_estado, v_antes, v_despues, v_precio;
  END IF;
  RAISE NOTICE 'OK B7: producto inactivo rechazado con CF117, precio y registros intactos';

  PERFORM set_config('carniflow.ok_b7', '1', true);
END
$b7$;


-- -----------------------------------------------------------------------------
-- B7b. Visibilidad de productos inactivos por rol (RLS), ya con A2 inactivo
--      (B7). Se ejecuta como authenticated:
--        - Administrador A: ve exactamente 1 fila con id = A2 y su estado es
--          'inactivo'; control positivo: ve también A1 (activo).
--        - Empleado A: ve 0 filas con id = A2 y 0 productos inactivos; control
--          positivo: ve exactamente 1 fila con id = A1 (activo).
--      Solo conteos y estados: no se muestran datos.
-- -----------------------------------------------------------------------------
DO $b7b$
DECLARE
  v_a1      uuid := current_setting('carniflow.t_prod_a')::uuid;
  v_a2      uuid := current_setting('carniflow.t_prod_a2')::uuid;
  v_n_a2    bigint;
  v_n_a1    bigint;
  v_n_inact bigint;
  v_estado  text;
BEGIN
  IF current_user IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'FALLO B7b: se esperaba el rol authenticated y el rol actual es %', current_user;
  END IF;

  -- (a) Administrador A.
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  SELECT count(*) INTO v_n_a2 FROM public.productos p WHERE p.id = v_a2;
  SELECT p.estado INTO v_estado FROM public.productos p WHERE p.id = v_a2;
  SELECT count(*) INTO v_n_a1 FROM public.productos p
   WHERE p.id = v_a1 AND p.estado IS NOT DISTINCT FROM 'activo';
  IF v_n_a2 IS DISTINCT FROM 1 OR v_estado IS DISTINCT FROM 'inactivo'
     OR v_n_a1 IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FALLO B7b (administrador A): debe ver A2 inactivo y A1 activo (filas A2=%, estado A2=%, filas A1 activo=%)',
      v_n_a2, v_estado, v_n_a1;
  END IF;
  RAISE NOTICE 'OK B7b (administrador A): ve el producto inactivo A2 y el activo A1';

  -- (b) Empleado A.
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_empleado_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_empleado_a'), true);

  SELECT count(*) INTO v_n_a2 FROM public.productos p WHERE p.id = v_a2;
  SELECT count(*) INTO v_n_inact FROM public.productos p
   WHERE p.estado IS NOT DISTINCT FROM 'inactivo';
  SELECT count(*) INTO v_n_a1 FROM public.productos p
   WHERE p.id = v_a1 AND p.estado IS NOT DISTINCT FROM 'activo';
  IF v_n_a2 IS DISTINCT FROM 0 OR v_n_inact IS DISTINCT FROM 0
     OR v_n_a1 IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FALLO B7b (empleado A): no debe ver inactivos y sí A1 activo (filas A2=%, inactivos=%, filas A1 activo=%)',
      v_n_a2, v_n_inact, v_n_a1;
  END IF;
  RAISE NOTICE 'OK B7b (empleado A): no ve productos inactivos y sí el activo A1';

  PERFORM set_config('carniflow.ok_b7b', '1', true);
END
$b7b$;


-- -----------------------------------------------------------------------------
-- B8. Reactivación con conflicto de nombre (CF107). A2 está inactivo (B7); se
--     crea un producto activo con el mismo nombre normalizado (otra
--     capitalización, espacios y sin tildes relevantes) y se intenta
--     reactivar A2. A2 debe seguir inactivo.
-- -----------------------------------------------------------------------------
DO $b8$
DECLARE
  v_id      uuid := current_setting('carniflow.t_prod_a2')::uuid;
  v_estado  text := 'sin_error';
  v_estado_prod text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  -- Un nombre inactivo no bloquea el alta de otro activo con ese nombre.
  PERFORM public.crear_producto('zz  VERIF producto   a2', 'pieza', '85.00');

  BEGIN
    PERFORM public.cambiar_estado_producto(v_id, 'activo');
  EXCEPTION WHEN OTHERS THEN
    v_estado := SQLSTATE;
  END;

  SELECT p.estado INTO v_estado_prod FROM public.productos p WHERE p.id = v_id;
  IF v_estado IS DISTINCT FROM 'CF107' OR v_estado_prod IS DISTINCT FROM 'inactivo' THEN
    RAISE EXCEPTION 'FALLO B8: esperado CF107 con producto inactivo (estado=%, producto=%)', v_estado, v_estado_prod;
  END IF;
  RAISE NOTICE 'OK B8: reactivación con nombre en conflicto rechazada con CF107';

  PERFORM set_config('carniflow.ok_b8', '1', true);
END
$b8$;


-- -----------------------------------------------------------------------------
-- B9. Un fallo revierte producto y registro juntos. Crear un producto con
--     nombre duplicado (CF106) o SKU duplicado (CF109) no deja producto ni
--     registro de historial. Se compara, antes y después, el conteo COMPLETO
--     del negocio A (todos los productos y todos los registros_precio con
--     negocio_id = negocio A), leído como Administrador A autenticado, que por
--     RLS ve todo su negocio. No depende de nombres ni de mayúsculas.
-- -----------------------------------------------------------------------------
DO $b9$
DECLARE
  v_negocio_a uuid := current_setting('carniflow.t_negocio_a')::uuid;
  v_estado   text;
  v_prod_ant bigint;
  v_reg_ant  bigint;
  v_prod_des bigint;
  v_reg_des  bigint;
  v_caso     record;
BEGIN
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  SELECT count(*) INTO v_prod_ant FROM public.productos p WHERE p.negocio_id = v_negocio_a;
  SELECT count(*) INTO v_reg_ant   FROM public.registros_precio rp WHERE rp.negocio_id = v_negocio_a;

  FOR v_caso IN
    SELECT * FROM (VALUES
      -- nombre repetido (mayúsculas distintas), SKU nuevo
      ('ZZ VERIF producto a1', 'ZZVERIF-NUEVO', 'CF106'),
      -- nombre nuevo, SKU repetido (mayúsculas distintas)
      ('ZZ Verif Producto SKU Repetido', 'zzverif-a1', 'CF109')
    ) AS t(nombre, sku, esperado)
  LOOP
    v_estado := 'sin_error';
    BEGIN
      PERFORM public.crear_producto(v_caso.nombre, 'pieza', '30.00', NULL, NULL, v_caso.sku);
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
    END;
    IF v_estado IS DISTINCT FROM v_caso.esperado THEN
      RAISE EXCEPTION 'FALLO B9: esperado %, obtenido % para %', v_caso.esperado, v_estado, v_caso.nombre;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_prod_des FROM public.productos p WHERE p.negocio_id = v_negocio_a;
  SELECT count(*) INTO v_reg_des   FROM public.registros_precio rp WHERE rp.negocio_id = v_negocio_a;

  IF v_prod_ant IS NOT DISTINCT FROM 0 OR v_reg_ant IS NOT DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'FALLO B9: el conteo previo del negocio A es 0 (productos=%, registros=%); la comparación no sería significativa',
      v_prod_ant, v_reg_ant;
  END IF;
  IF v_prod_des IS DISTINCT FROM v_prod_ant OR v_reg_des IS DISTINCT FROM v_reg_ant THEN
    RAISE EXCEPTION 'FALLO B9: un fallo dejó datos (productos % -> %, registros % -> %)',
      v_prod_ant, v_prod_des, v_reg_ant, v_reg_des;
  END IF;
  RAISE NOTICE 'OK B9: CF106 y CF109 no dejan producto ni registro (negocio A: productos=%, registros=%)', v_prod_des, v_reg_des;

  PERFORM set_config('carniflow.ok_b9', '1', true);
END
$b9$;


-- -----------------------------------------------------------------------------
-- B10. registros_precio: UPDATE, DELETE y TRUNCATE rechazados incluso desde el
--      propietario (triggers). Se vuelve al rol de sesión (propietario, que
--      omite RLS): la única barrera son los triggers. Esperado: SQLSTATE P0001
--      con mensaje REGISTRO_PRECIO_INMUTABLE. (Un propietario administrativo
--      aún podría deshabilitar los triggers con DDL autorizado; esta prueba no
--      lo intenta.)
-- -----------------------------------------------------------------------------
RESET ROLE;

DO $b10$
DECLARE
  v_sql     text;
  v_estado  text;
  v_mensaje text;
BEGIN
  FOREACH v_sql IN ARRAY ARRAY[
    format('UPDATE public.registros_precio SET motivo = %L WHERE producto_id = %L::uuid', 'x', current_setting('carniflow.t_prod_a')),
    format('UPDATE public.registros_precio SET precio_nuevo = 1 WHERE producto_id = %L::uuid', current_setting('carniflow.t_prod_a')),
    format('DELETE FROM public.registros_precio WHERE producto_id = %L::uuid', current_setting('carniflow.t_prod_a')),
    -- registros_precio no tiene claves foráneas entrantes: TRUNCATE no necesita
    -- CASCADE y el trigger por sentencia se dispara (dentro de la transacción
    -- con ROLLBACK; el trigger lo rechaza, así que no vacía nada).
    'TRUNCATE TABLE public.registros_precio'
  ] LOOP
    v_estado := 'sin_error';
    v_mensaje := NULL;
    BEGIN
      EXECUTE v_sql;
    EXCEPTION WHEN OTHERS THEN
      v_estado := SQLSTATE;
      v_mensaje := SQLERRM;
    END;
    IF v_estado IS NOT DISTINCT FROM 'P0001'
       AND v_mensaje IS NOT NULL AND v_mensaje LIKE 'REGISTRO_PRECIO_INMUTABLE%' THEN
      RAISE NOTICE 'OK B10: el trigger rechazó (propietario %): %', current_user, v_sql;
    ELSE
      RAISE EXCEPTION 'FALLO B10: esperado P0001 REGISTRO_PRECIO_INMUTABLE, obtenido % (%) en: %', v_estado, v_mensaje, v_sql;
    END IF;
  END LOOP;

  PERFORM set_config('carniflow.ok_b10', '1', true);
END
$b10$;


-- -----------------------------------------------------------------------------
-- B10b. La cadena del historial por secuencia es consistente. B10 dejó el rol
--       de propietario, así que primero se vuelve a authenticated y todo B10b
--       (los dos cambios de precio y la RPC historial_precios_producto) se
--       ejecuta con la identidad del Administrador A. Se añaden 120.00 y 130.25
--       al producto A1 (que ya tiene el alta y el cambio de B6) y se comprueba:
--         - exactamente 4 registros para A1;
--         - en orden de secuencia, precio_nuevo = 100.00, 110.50, 120.00, 130.25;
--         - el primer registro tiene precio_anterior NULL y cada uno de los
--           siguientes tiene precio_anterior = precio_nuevo del anterior;
--         - el último precio_nuevo = precio_vigente = 130.25;
--         - la RPC devuelve exactamente 4 filas, con secuencias estrictamente
--           descendentes según su ordinalidad (WITH ORDINALITY), la fila de
--           ordinalidad 1 con la secuencia máxima, y el mismo conjunto de
--           secuencias que la tabla.
--       La secuencia (identidad) determina el orden; cambiado_en no es
--       condición de fallo (solo se emite un aviso informativo si decrece).
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;

DO $b10b$
DECLARE
  v_id        uuid := current_setting('carniflow.t_prod_a')::uuid;
  v_n         int;
  v_malos     int;
  v_decrece   int;
  v_precios   text[];
  v_sec_tabla bigint[];
  v_vigente   text;
  v_ultimo    text;
  v_n_rpc     int;
  v_malos_rpc int;
  v_sec_rpc   bigint[];
  v_sec_ord1  bigint;
  v_sec_max   bigint;
BEGIN
  IF current_user IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'FALLO B10b: se esperaba el rol authenticated y el rol actual es %', current_user;
  END IF;

  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', current_setting('carniflow.t_admin_a'),
                       'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', current_setting('carniflow.t_admin_a'), true);

  PERFORM public.cambiar_precio_producto(v_id, '120.00', 'ZZ Verif cadena 1');
  PERFORM public.cambiar_precio_producto(v_id, '130.25', 'ZZ Verif cadena 2');

  -- Cadena en la tabla, por secuencia.
  SELECT count(*),
         count(*) FILTER (
           WHERE (c.ant_secuencia IS NULL AND c.precio_anterior IS NOT NULL)
              OR (c.ant_secuencia IS NOT NULL
                  AND c.precio_anterior IS DISTINCT FROM c.ant_nuevo)),
         count(*) FILTER (
           WHERE c.ant_cambiado_en IS NOT NULL AND c.cambiado_en < c.ant_cambiado_en),
         array_agg(c.precio_nuevo::text ORDER BY c.secuencia),
         array_agg(c.secuencia ORDER BY c.secuencia)
    INTO v_n, v_malos, v_decrece, v_precios, v_sec_tabla
    FROM (
      SELECT rp.secuencia,
             rp.precio_anterior,
             rp.precio_nuevo,
             rp.cambiado_en,
             lag(rp.secuencia)    OVER w AS ant_secuencia,
             lag(rp.precio_nuevo) OVER w AS ant_nuevo,
             lag(rp.cambiado_en)  OVER w AS ant_cambiado_en
        FROM public.registros_precio rp
       WHERE rp.producto_id = v_id
      WINDOW w AS (ORDER BY rp.secuencia)
    ) c;

  SELECT p.precio_vigente::text INTO v_vigente FROM public.productos p WHERE p.id = v_id;
  SELECT rp.precio_nuevo::text INTO v_ultimo
    FROM public.registros_precio rp
   WHERE rp.producto_id = v_id
   ORDER BY rp.secuencia DESC
   LIMIT 1;
  SELECT max(rp.secuencia) INTO v_sec_max
    FROM public.registros_precio rp WHERE rp.producto_id = v_id;

  IF v_n IS DISTINCT FROM 4
     OR v_precios IS DISTINCT FROM ARRAY['100.00', '110.50', '120.00', '130.25']
     OR v_malos IS DISTINCT FROM 0
     OR v_ultimo IS DISTINCT FROM v_vigente
     OR v_vigente IS DISTINCT FROM '130.25' THEN
    RAISE EXCEPTION 'FALLO B10b: cadena inconsistente (registros=%, precios por secuencia=%, eslabones rotos=%, ultimo=%, vigente=%)',
      v_n, v_precios, v_malos, v_ultimo, v_vigente;
  END IF;
  IF v_decrece IS DISTINCT FROM 0 THEN
    RAISE NOTICE 'AVISO B10b (informativo): cambiado_en decrece en % eslabón(es) de la cadena; el orden lo determina la secuencia', v_decrece;
  END IF;

  -- RPC con la identidad del Administrador A, con la ordinalidad explícita.
  SELECT count(*),
         count(*) FILTER (WHERE x.sec_previa IS NOT NULL AND x.secuencia >= x.sec_previa),
         array_agg(x.secuencia ORDER BY x.secuencia),
         max(x.secuencia) FILTER (WHERE x.ord = 1)
    INTO v_n_rpc, v_malos_rpc, v_sec_rpc, v_sec_ord1
    FROM (
      SELECT h.secuencia, h.ord,
             lag(h.secuencia) OVER (ORDER BY h.ord) AS sec_previa
        FROM public.historial_precios_producto(v_id) WITH ORDINALITY
             AS h(id, producto_id, precio_anterior, precio_nuevo, motivo,
                  cambiado_por, cambiado_en, secuencia, usuario_nombre,
                  usuario_correo, ord)
    ) x;

  IF v_n_rpc IS DISTINCT FROM 4
     OR v_malos_rpc IS DISTINCT FROM 0
     OR v_sec_rpc IS DISTINCT FROM v_sec_tabla
     OR v_sec_ord1 IS DISTINCT FROM v_sec_max THEN
    RAISE EXCEPTION 'FALLO B10b: historial_precios_producto inconsistente (filas=%, pares fuera de orden descendente=%, secuencias RPC=%, secuencias tabla=%, secuencia de ordinalidad 1=%, máxima=%)',
      v_n_rpc, v_malos_rpc, v_sec_rpc, v_sec_tabla, v_sec_ord1, v_sec_max;
  END IF;
  RAISE NOTICE 'OK B10b: cadena consistente por secuencia (% registros) e historial en orden descendente (% filas)', v_n, v_n_rpc;

  PERFORM set_config('carniflow.ok_b10b', '1', true);
END
$b10b$;


-- -----------------------------------------------------------------------------
-- B11. Control final como propietario (comprobación global): ninguna prueba
--      cambió las membresías ni los negocios, el producto del negocio B conserva
--      su precio inicial y los pedidos siguen igual. Se compara con la
--      instantánea de B0b:
--        - cada cuenta conserva su negocio_id y su rol originales (Administrador
--          A: negocio A, administrador; Empleado A: negocio A, empleado;
--          Administrador B: negocio B, administrador);
--        - total de membresías = 3 y md5 de empleados_negocios igual al de la
--          instantánea;
--        - negocios: mismo conteo y mismo md5 (ultimo_folio intacto);
--        - producto B con precio '50.00';
--        - pedidos: 10 filas y el hash de la línea base.
-- -----------------------------------------------------------------------------
RESET ROLE;

DO $b11$
DECLARE
  v_admin_a    uuid := current_setting('carniflow.t_admin_a')::uuid;
  v_empleado_a uuid := current_setting('carniflow.t_empleado_a')::uuid;
  v_admin_b    uuid := current_setting('carniflow.t_admin_b')::uuid;
  v_neg_a      text;
  v_rol_a      text;
  v_neg_e      text;
  v_rol_e      text;
  v_neg_b      text;
  v_rol_b      text;
  v_en_n       bigint;
  v_en_md5     text;
  v_neg_n      bigint;
  v_neg_md5    text;
  v_precio_b   text;
  v_ped_n      bigint;
  v_ped_hash   text;
BEGIN
  SELECT en.negocio_id::text, en.rol INTO v_neg_a, v_rol_a
    FROM public.empleados_negocios en WHERE en.user_id = v_admin_a;
  SELECT en.negocio_id::text, en.rol INTO v_neg_e, v_rol_e
    FROM public.empleados_negocios en WHERE en.user_id = v_empleado_a;
  SELECT en.negocio_id::text, en.rol INTO v_neg_b, v_rol_b
    FROM public.empleados_negocios en WHERE en.user_id = v_admin_b;

  IF v_neg_a IS DISTINCT FROM current_setting('carniflow.s_admin_a_negocio', true)
     OR v_rol_a IS DISTINCT FROM 'administrador'
     OR v_rol_a IS DISTINCT FROM current_setting('carniflow.s_admin_a_rol', true) THEN
    RAISE EXCEPTION 'FALLO B11: el Administrador A no conserva su negocio y su rol originales (rol=%)', v_rol_a;
  END IF;
  IF v_neg_e IS DISTINCT FROM current_setting('carniflow.s_empleado_a_negocio', true)
     OR v_rol_e IS DISTINCT FROM 'empleado'
     OR v_rol_e IS DISTINCT FROM current_setting('carniflow.s_empleado_a_rol', true) THEN
    RAISE EXCEPTION 'FALLO B11: el Empleado A no conserva su negocio y su rol originales (rol=%)', v_rol_e;
  END IF;
  IF v_neg_b IS DISTINCT FROM current_setting('carniflow.s_admin_b_negocio', true)
     OR v_rol_b IS DISTINCT FROM 'administrador'
     OR v_rol_b IS DISTINCT FROM current_setting('carniflow.s_admin_b_rol', true) THEN
    RAISE EXCEPTION 'FALLO B11: el Administrador B no conserva su negocio y su rol originales (rol=%)', v_rol_b;
  END IF;

  SELECT count(*), md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
    INTO v_en_n, v_en_md5
    FROM public.empleados_negocios en;
  IF v_en_n IS DISTINCT FROM 3
     OR v_en_n::text IS DISTINCT FROM current_setting('carniflow.s_en_n', true)
     OR v_en_md5 IS DISTINCT FROM current_setting('carniflow.s_en_md5', true) THEN
    RAISE EXCEPTION 'FALLO B11: empleados_negocios cambió (filas=%, md5=%)', v_en_n, v_en_md5;
  END IF;

  SELECT count(*), md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
    INTO v_neg_n, v_neg_md5
    FROM public.negocios n;
  IF v_neg_n::text IS DISTINCT FROM current_setting('carniflow.s_neg_n', true)
     OR v_neg_md5 IS DISTINCT FROM current_setting('carniflow.s_neg_md5', true) THEN
    RAISE EXCEPTION 'FALLO B11: negocios cambió (filas=%, md5=%)', v_neg_n, v_neg_md5;
  END IF;

  SELECT p.precio_vigente::text INTO v_precio_b FROM public.productos p
   WHERE p.id = current_setting('carniflow.t_prod_b')::uuid;
  IF v_precio_b IS DISTINCT FROM '50.00' THEN
    RAISE EXCEPTION 'FALLO B11: el producto del negocio B no conserva su precio (precio B=%)', v_precio_b;
  END IF;

  SELECT count(*), md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_ped_n, v_ped_hash
    FROM public.pedidos p;
  IF v_ped_n IS DISTINCT FROM 10
     OR v_ped_hash IS DISTINCT FROM 'eccb509162e2a886c6885b9c2467be45' THEN
    RAISE EXCEPTION 'FALLO B11: pedidos cambió (filas=%, hash=%)', v_ped_n, v_ped_hash;
  END IF;

  RAISE NOTICE 'OK B11: membresías, negocios y pedidos sin cambios y producto del negocio B intacto';
  PERFORM set_config('carniflow.ok_b11', '1', true);
END
$b11$;


-- -----------------------------------------------------------------------------
-- B12. Comprobación de que TODOS los bloques B0b a B11 (incluido B7b) llegaron
--      al final y pasaron: cada uno deja la marca carniflow.ok_<bloque> = '1'.
--      Corre como propietario (B11 hizo RESET ROLE). Si falta una marca, falla.
-- -----------------------------------------------------------------------------
DO $b12$
DECLARE
  v_bloque text;
BEGIN
  FOREACH v_bloque IN ARRAY ARRAY[
    'b0b', 'b1', 'b2', 'b2a', 'b3', 'b4', 'b4b', 'b4c', 'b5', 'b6', 'b7',
    'b7b', 'b8', 'b9', 'b10', 'b10b', 'b11'
  ] LOOP
    IF current_setting('carniflow.ok_' || v_bloque, true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'FALLO B12: falta la marca de %', v_bloque;
    END IF;
  END LOOP;

  RAISE NOTICE 'OK B12: PARTE B APROBADA (todas las comprobaciones)';
END
$b12$;

-- Resultado visible solo si el cliente muestra el resultado de esta sentencia
-- (el SQL Editor suele mostrar solo la última consulta, que aquí sería la de
-- la Parte C). La señal fiable de aprobación es que no haya habido ningún
-- error y que aparezca el NOTICE 'OK B12'.
SELECT 'PARTE B APROBADA' AS resultado;

-- Descarta TODO lo creado o modificado por la Parte B.
ROLLBACK;


-- #############################################################################
-- PARTE C. COMPROBACIÓN POSTERIOR AL ROLLBACK (solo lectura)
-- #############################################################################

-- C1. No queda ninguna fila de prueba. Esperado: las tres columnas en 0.
SELECT (SELECT count(*) FROM public.productos   WHERE nombre ILIKE 'zz%verif%') AS productos_de_prueba,
       (SELECT count(*) FROM public.categorias  WHERE nombre LIKE 'ZZ Verif%')                            AS categorias_de_prueba,
       (SELECT count(*) FROM public.registros_precio rp
          JOIN public.productos p ON p.id = rp.producto_id
         WHERE p.nombre LIKE 'ZZ Verif%')                                                                 AS registros_de_prueba;

-- C2. Pedidos sin cambios: repetir V1 (consulta idéntica) y comparar con el
--     resultado de V1 y con la captura B1 previa a 006. Los valores deben ser
--     idénticos. Solo conteo y hash.
SELECT count(*) AS total,
       md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS hash
  FROM public.pedidos p;

-- C3. Membresías sin cambios: repetir V2a y comparar con el resultado anterior.
--     Esperado con las cuentas de prueba actuales: administrador 2, empleado 1.
SELECT en.rol, count(*) AS membresias
  FROM public.empleados_negocios en
 GROUP BY en.rol
 ORDER BY en.rol;

-- C4. Cierre de la tarea 4.5 (solo lectura): pedidos intactos y ninguna fila
--     'ZZ Verif' en NINGÚN negocio (productos, categorías y registros de
--     precio; se lee como propietario, sin filtro por negocio). Esperado: ok =
--     true en las tres filas. La Parte B no llama a funciones de Pedidos: el
--     conteo y el hash de pedidos no deben cambiar.
SELECT x.comprobacion, x.esperado, x.obtenido,
       (x.esperado IS NOT DISTINCT FROM x.obtenido) AS ok
  FROM (
    SELECT 'pedidos: total' AS comprobacion,
           '10' AS esperado,
           (SELECT count(*)::text FROM public.pedidos) AS obtenido
    UNION ALL
    SELECT 'pedidos: hash',
           'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
    UNION ALL
    SELECT 'filas ZZ Verif en cualquier negocio',
           '0',
           ((SELECT count(*) FROM public.productos  WHERE nombre ILIKE 'zz%verif%')
          + (SELECT count(*) FROM public.categorias WHERE nombre ILIKE 'zz%verif%')
          + (SELECT count(*) FROM public.registros_precio rp
               JOIN public.productos p ON p.id = rp.producto_id
              WHERE p.nombre ILIKE 'zz%verif%'))::text
  ) AS x;

-- C5. Estado completo posterior al ROLLBACK (solo lectura, como propietario),
--     con los valores reales conocidos de la base antes de la Parte B:
--     2 negocios, 3 membresías (2 administradores y 1 empleado), 0 productos,
--     0 categorías, 0 registros_precio y 10 pedidos con el hash de la línea
--     base. Esperado: ok = true en las nueve filas. Si la base cambia
--     legítimamente (más negocios, productos reales...), actualizar los
--     valores esperados.
SELECT x.comprobacion, x.esperado, x.obtenido,
       (x.esperado IS NOT DISTINCT FROM x.obtenido) AS ok
  FROM (
    SELECT 'negocios' AS comprobacion,
           '2' AS esperado,
           (SELECT count(*)::text FROM public.negocios) AS obtenido
    UNION ALL
    SELECT 'membresías', '3',
           (SELECT count(*)::text FROM public.empleados_negocios)
    UNION ALL
    SELECT 'administradores', '2',
           (SELECT count(*)::text FROM public.empleados_negocios en
             WHERE en.rol IS NOT DISTINCT FROM 'administrador')
    UNION ALL
    SELECT 'empleados', '1',
           (SELECT count(*)::text FROM public.empleados_negocios en
             WHERE en.rol IS NOT DISTINCT FROM 'empleado')
    UNION ALL
    SELECT 'productos', '0',
           (SELECT count(*)::text FROM public.productos)
    UNION ALL
    SELECT 'categorías', '0',
           (SELECT count(*)::text FROM public.categorias)
    UNION ALL
    SELECT 'registros_precio', '0',
           (SELECT count(*)::text FROM public.registros_precio)
    UNION ALL
    SELECT 'pedidos', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 'pedidos: hash',
           'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x;
