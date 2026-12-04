-- =============================================================================
-- Migración 007: Endurecer negocio_del_empleado() (Requisito 18.6)
--
-- NO EJECUTAR sin autorización expresa de la usuaria. Esta migración no se ha
-- ejecutado contra ninguna base de datos.
--
-- Qué hace:
--   Redefine public.negocio_del_empleado() con CREATE OR REPLACE para cambiar
--   únicamente el endurecimiento interno:
--     - antes (001): SET search_path = public, pg_temp, y tabla sin calificar
--       (empleados_negocios);
--     - ahora:       SET search_path = '' y referencias calificadas
--       (public.empleados_negocios, auth.uid()).
--   Firma, tipo de retorno (UUID), lenguaje (sql), volatilidad (STABLE),
--   SECURITY DEFINER, resultado (negocio_id de la membresía del usuario),
--   propietario y privilegios (EXECUTE solo para authenticated) no cambian.
--
-- Qué NO hace: no modifica pedidos, negocios, empleados_negocios, políticas RLS,
-- crear_pedido, editar_pedido ni marcar_pedido_preparado; no crea ni modifica
-- usuarios, negocios, membresías ni pedidos. CREATE OR REPLACE no cambia el
-- propietario de la función; el bloque DO lo verifica.
--
-- Requisitos previos: migraciones 001 a 006 ya ejecutadas. DEPENDE de 006: su
-- verificación final comprueba las políticas del Catálogo y la columna rol. Si
-- se aplica antes que 006, el bloque de la sección 0 aborta con
-- REQUISITO_FALTANTE (006 primero) sin cambiar nada. Es idempotente: se puede
-- volver a ejecutar sin duplicar objetos ni cambiar datos. Es una transacción
-- independiente de 006, para poder autorizarla y revertirla por separado.
--
-- Orden del procedimiento de integración (ver design.md, tasks.md 4.2 a 4.8):
--   (1) diagnósticos previos de solo lectura;
--   (2) aplicación individual de 006;
--   (3) verificación de solo lectura (Parte A de 006_verificacion_posterior.sql);
--   (4) aplicación individual de ESTA migración (007);
--   (5) verificación de solo lectura (Parte A otra vez; las comprobaciones que
--       dependen de 007 pasan de "pendiente hasta 007" a su resultado real);
--   (6) asignación autorizada del primer administrador;
--   (7) creación autorizada de usuarios y negocios de prueba;
--   (8) pruebas de comportamiento (Parte B), aislamiento y concurrencia;
--   (9) regresión de Pedidos;
--   (10) validación manual del Catálogo.
--
-- Si la ejecución falla en el SQL Editor, la transacción se revierte sola; si
-- el editor deja la sesión en estado de transacción abortada, ejecutar
-- ROLLBACK; antes de continuar.
--
-- Compatibilidad: el diagnóstico real (PostgreSQL 17) mostró que anon YA carecía
-- de EXECUTE sobre negocio_del_empleado() antes de 007; esta migración solo lo
-- reafirma (no retira nada a anon). Las políticas de
-- negocios y pedidos la llaman, pero anon no tiene SELECT sobre pedidos (001) y
-- el frontend solo consulta con sesión iniciada (rol authenticated), así que no
-- cambia ningún comportamiento del frontend. Una consulta REST anónima
-- directa a negocios devolvería un error de permiso en lugar de 0 filas.
--
-- Si el bloque DO de verificación falla, se revierte toda la migración y la
-- función queda tal como estaba.
--
-- Pruebas de regresión manuales posteriores: ver el comentario al final del
-- archivo.
-- =============================================================================

BEGIN;


-- -----------------------------------------------------------------------------
-- 0. Requisitos previos: 001 a 006 (solo lee el catálogo del sistema)
-- -----------------------------------------------------------------------------
DO $requisitos$
BEGIN
  IF to_regprocedure('public.negocio_del_empleado()') IS NULL
     OR to_regprocedure('public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)') IS NULL
     OR to_regprocedure('public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)') IS NULL
     OR to_regprocedure('public.marcar_pedido_preparado(uuid)') IS NULL THEN
    RAISE EXCEPTION 'REQUISITO_FALTANTE: aplica antes las migraciones 001 a 005 (faltan negocio_del_empleado o las funciones de Pedidos)';
  END IF;

  IF to_regclass('public.categorias') IS NULL
     OR to_regclass('public.productos') IS NULL
     OR to_regclass('public.registros_precio') IS NULL
     OR to_regprocedure('public.membresia_actual()') IS NULL
     OR to_regprocedure('public.es_administrador()') IS NULL
     OR NOT EXISTS (
          SELECT 1
            FROM pg_catalog.pg_attribute a
           WHERE a.attrelid = 'public.empleados_negocios'::regclass
             AND a.attname = 'rol'
             AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'REQUISITO_FALTANTE: aplica antes la migración 006 (007 depende de las tablas, funciones y la columna rol del Catálogo)';
  END IF;
END
$requisitos$;


-- -----------------------------------------------------------------------------
-- 1. Captura "antes": propietario y configuración actuales de la función
--    Se guardan en variables de configuración locales a la transacción
--    (set_config(..., true)) para compararlas en la verificación final. Si la
--    función no existe (001 no aplicada), la migración se detiene.
-- -----------------------------------------------------------------------------
DO $previo$
DECLARE
  v_fn      CONSTANT regprocedure := 'public.negocio_del_empleado()'::regprocedure;
  v_owner   name;
  v_config  text[];
BEGIN
  SELECT r.rolname, p.proconfig
    INTO v_owner, v_config
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_fn;

  PERFORM set_config('carniflow.mig007_owner_previo', v_owner::text, true);
  PERFORM set_config('carniflow.mig007_config_previa',
                     coalesce(v_config::text, '(sin configuración)'), true);

  RAISE NOTICE '007 antes: propietario = %, proconfig = %', v_owner, v_config;
END
$previo$;


-- -----------------------------------------------------------------------------
-- 2. Redefinición compatible de negocio_del_empleado()
--    Mismo contrato que en 001: sin parámetros, devuelve el negocio_id de la
--    membresía del usuario autenticado (NULL si no tiene membresía).
--    SET search_path = '': ningún nombre se resuelve por esquema implícito, por
--    eso todo va calificado (public.empleados_negocios, auth.uid()).
--    Las políticas RLS de pedidos, negocios y del catálogo, y las funciones de
--    pedidos, siguen llamándola por nombre; la redefinición no las altera.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.negocio_del_empleado()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT en.negocio_id
    FROM public.empleados_negocios en
   WHERE en.user_id = auth.uid()
$$;


-- -----------------------------------------------------------------------------
-- 3. Privilegios
--    Se reaplican con la firma exacta, igual que 003 y 005: sin acceso para
--    PUBLIC, anon ni service_role, y EXECUTE solo para authenticated.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.negocio_del_empleado()
  FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION public.negocio_del_empleado()
  TO authenticated;


-- -----------------------------------------------------------------------------
-- 4. Verificación (si algo falla, se revierte toda la migración)
--    A. Firma y atributos sin cambios.
--    B. Propietario igual al capturado antes y no es un rol de cliente.
--    C. EXECUTE efectivo solo para authenticated (has_function_privilege
--       incluye lo heredado de PUBLIC; además no debe existir concesión a
--       PUBLIC en la ACL).
--    D. proconfig contiene exactamente search_path="" (ver nota).
--    E. Las políticas RLS de pedidos, negocios y catálogo siguen existiendo.
--    F. crear_pedido, editar_pedido y marcar_pedido_preparado siguen
--       existiendo con su firma.
-- -----------------------------------------------------------------------------
DO $guard$
DECLARE
  v_fn            CONSTANT regprocedure := 'public.negocio_del_empleado()'::regprocedure;
  v_crear         CONSTANT regprocedure :=
    'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_editar        CONSTANT regprocedure :=
    'public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_marcar        CONSTANT regprocedure :=
    'public.marcar_pedido_preparado(uuid)'::regprocedure;
  v_owner_previo  text := current_setting('carniflow.mig007_owner_previo', true);
  v_owner         name;
  v_rettype       oid;
  v_lang          name;
  v_volatile      "char";
  v_secdef        boolean;
  v_nargs         smallint;
  v_config        text[];
  v_acl           aclitem[];
  v_politica      record;
BEGIN
  -- A. Firma, retorno, lenguaje, volatilidad y SECURITY DEFINER.
  SELECT p.prorettype, l.lanname, p.provolatile, p.prosecdef,
         p.pronargs, p.proconfig, p.proacl, r.rolname
    INTO v_rettype, v_lang, v_volatile, v_secdef,
         v_nargs, v_config, v_acl, v_owner
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_fn;

  IF v_nargs <> 0 THEN
    RAISE EXCEPTION 'FIRMA_INCORRECTA: negocio_del_empleado() no debe recibir parámetros';
  END IF;
  IF v_rettype <> 'uuid'::regtype THEN
    RAISE EXCEPTION 'FIRMA_INCORRECTA: negocio_del_empleado() debe devolver UUID';
  END IF;
  IF v_lang <> 'sql' THEN
    RAISE EXCEPTION 'FIRMA_INCORRECTA: negocio_del_empleado() debe ser LANGUAGE sql';
  END IF;
  IF v_volatile <> 's' THEN
    RAISE EXCEPTION 'FIRMA_INCORRECTA: negocio_del_empleado() debe ser STABLE';
  END IF;
  IF NOT v_secdef THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_FALTANTE: negocio_del_empleado() debe ser SECURITY DEFINER';
  END IF;

  -- B. Propietario sin cambios y no cliente.
  IF v_owner_previo IS NULL OR v_owner::text <> v_owner_previo THEN
    RAISE EXCEPTION 'PROPIETARIO_CAMBIADO: el propietario de negocio_del_empleado() era % y ahora es %',
      v_owner_previo, v_owner;
  END IF;
  IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
    RAISE EXCEPTION 'PROPIETARIO_INVALIDO: negocio_del_empleado() pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_owner;
  END IF;

  -- C. EXECUTE efectivo solo para authenticated.
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar %', v_fn;
  END IF;
  IF v_acl IS NULL OR EXISTS (
    SELECT 1 FROM aclexplode(v_acl) a WHERE a.grantee = 0
  ) THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: % no debe conceder EXECUTE a PUBLIC', v_fn;
  END IF;

  -- D. search_path vacío. PostgreSQL almacena SET search_path = '' en
  --    pg_proc.proconfig como el elemento  search_path=""  (con dos comillas
  --    dobles). Por seguridad ante otras versiones se acepta también la forma
  --    sin comillas  search_path=  ; cualquier otro valor (p. ej.
  --    search_path=public, pg_temp) hace fallar la migración. La función no debe
  --    tener ninguna otra configuración.
  IF v_config IS NULL
     OR NOT (v_config = ARRAY['search_path=""']
             OR v_config = ARRAY['search_path=']) THEN
    RAISE EXCEPTION 'SEARCH_PATH_INCORRECTO: proconfig de % es %, se esperaba {search_path=""}',
      v_fn, v_config;
  END IF;

  -- E. Políticas RLS que dependen de la función (creadas por 001 y 006).
  FOR v_politica IN
    SELECT * FROM (VALUES
      ('negocios',         'empleado_lee_su_negocio'),
      ('pedidos',          'empleado_lee_sus_pedidos'),
      ('pedidos',          'empleado_inserta_sus_pedidos'),
      ('pedidos',          'empleado_actualiza_sus_pedidos'),
      ('categorias',       'lee_categorias_de_su_negocio'),
      ('productos',        'empleado_lee_productos_activos'),
      ('registros_precio', 'administrador_lee_historial_de_su_negocio')
    ) AS t (tabla, politica)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_policies pol
       WHERE pol.schemaname = 'public'
         AND pol.tablename  = v_politica.tabla
         AND pol.policyname = v_politica.politica
    ) THEN
      RAISE EXCEPTION 'POLITICA_FALTANTE: falta la política % de public.%',
        v_politica.politica, v_politica.tabla;
    END IF;
  END LOOP;

  -- F. Las funciones de pedidos siguen existiendo con su firma (el cast a
  --    regprocedure del bloque DECLARE falla si no existen) y conservan
  --    EXECUTE solo para authenticated.
  IF NOT has_function_privilege('authenticated', v_crear, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_editar, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_marcar, 'EXECUTE')
     OR has_function_privilege('anon', v_crear, 'EXECUTE')
     OR has_function_privilege('anon', v_editar, 'EXECUTE')
     OR has_function_privilege('anon', v_marcar, 'EXECUTE') THEN
    RAISE EXCEPTION 'FUNCION_PEDIDOS_ALTERADA: crear_pedido, editar_pedido y marcar_pedido_preparado deben seguir ejecutables solo por authenticated';
  END IF;

  RAISE NOTICE '007 despues: propietario = %, proconfig = % (antes: %)',
    v_owner, v_config, current_setting('carniflow.mig007_config_previa', true);
END
$guard$;


NOTIFY pgrst, 'reload schema';

COMMIT;


-- =============================================================================
-- PRUEBAS DE REGRESIÓN MANUALES (ejecutar solo con autorización expresa)
--
-- Usar una cuenta de empleado de prueba ya existente, autorizada por la usuaria.
-- No crear usuarios ni negocios para estas pruebas.
--
-- 1. Lista de pedidos: iniciar sesión en la aplicación con ese empleado y
--    abrir Pedidos. Debe ver solo los pedidos de su negocio, con el mismo
--    número que antes de aplicar 007.
-- 2. Crear: registrar un pedido de prueba (cliente "PRUEBA 007"). Debe recibir
--    el siguiente folio de su negocio sin error.
-- 3. Editar: editar ese pedido de prueba (por ejemplo, observaciones) mientras
--    está pendiente. Debe guardarse sin error.
-- 4. Marcar: marcar ese pedido de prueba como preparado. Debe cambiar a
--    "preparado" sin error.
-- 5. Aislamiento: confirmar que el empleado no ve pedidos de otros negocios y
--    que, sin sesión, la API no devuelve filas (RLS sigue activo).
-- 6. Comparar conteo y hash de pedidos con la captura "antes" de
--    supabase/diagnosticos/006_diagnosticos_previos.sql (el pedido de prueba
--    explica la diferencia esperada).
--
-- Consultas de solo lectura para comparar proconfig antes y después
-- (ejecutar la primera ANTES de aplicar 007 y la misma DESPUÉS):
--
--   SELECT p.oid::regprocedure AS funcion,
--          r.rolname           AS propietario,
--          p.prosecdef,
--          p.proconfig,
--          p.proacl
--     FROM pg_catalog.pg_proc p
--     JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
--    WHERE p.oid = 'public.negocio_del_empleado()'::regprocedure;
--
--   -- Antes se espera proconfig = {"search_path=public, pg_temp"}.
--   -- Después se espera proconfig = {"search_path=\"\""}  (se muestra como
--   -- search_path="") y el mismo propietario y la misma ACL.
--
--   -- EXECUTE efectivo por rol (esperado: anon f, authenticated t, service_role f):
--   SELECT has_function_privilege('anon',          'public.negocio_del_empleado()', 'EXECUTE') AS anon,
--          has_function_privilege('authenticated', 'public.negocio_del_empleado()', 'EXECUTE') AS authenticated,
--          has_function_privilege('service_role',  'public.negocio_del_empleado()', 'EXECUTE') AS service_role;
--
--   -- Definición vigente de la función:
--   SELECT pg_get_functiondef('public.negocio_del_empleado()'::regprocedure);
-- =============================================================================
