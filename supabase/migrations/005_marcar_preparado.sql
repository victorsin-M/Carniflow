-- =============================================================================
-- Migración 005: Función marcar_pedido_preparado
--
-- Única vía para cambiar el estado de un pedido. La migración 003 retiró a los
-- roles de cliente todo UPDATE directo sobre pedidos (incluido estado), así que
-- "Marcar preparado" necesita su propia función:
--   - No recibe negocio_id ni el estado: la carnicería sale de la membresía del
--     empleado y el único cambio posible es 'pendiente' → 'preparado'.
--   - En una sola transacción valida sesión, membresía y estado, bloquea la
--     fila y actualiza SOLO la columna estado.
--
-- Códigos de error (los mismos que editar_pedido, migración 003):
--   42501  NO_AUTENTICADO / ACCESO_DENEGADO (se distinguen por el prefijo)
--   CF001  PEDIDO_NO_ENCONTRADO  el pedido no existe o es de otra carnicería
--   CF002  PEDIDO_NO_PENDIENTE   el pedido ya está preparado
--
-- Requisitos previos: migraciones 001, 002 y 003 ya ejecutadas. Esta migración
-- no modifica 001, 002 ni 003, no crea ni cambia políticas RLS, no cambia
-- privilegios de ninguna tabla y no modifica datos: solo contiene DDL
-- (CREATE FUNCTION) y DCL sobre la nueva función, más verificaciones.
-- El número 004 queda reservado para Realtime.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.marcar_pedido_preparado(
  p_pedido_id  UUID
)
RETURNS public.pedidos
LANGUAGE plpgsql
SECURITY DEFINER
-- search_path vacío: todas las referencias van calificadas (public.*, auth.*).
-- Los operadores y funciones de pg_catalog siguen disponibles.
SET search_path = ''
AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_negocio  UUID;
  v_actual   public.pedidos;
  v_pedido   public.pedidos;
BEGIN
  -- ---------------------------------------------------------------------------
  -- 1. Sesión y membresía
  --    auth.uid() sale del JWT firmado por Supabase. La carnicería del empleado
  --    se obtiene de empleados_negocios (nunca del cliente ni de user_metadata).
  --    UNIQUE (user_id) garantiza como máximo una fila.
  -- ---------------------------------------------------------------------------
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NO_AUTENTICADO: se requiere una sesión activa'
      USING ERRCODE = '42501';
  END IF;

  SELECT en.negocio_id
    INTO v_negocio
    FROM public.empleados_negocios en
   WHERE en.user_id = v_uid;

  IF v_negocio IS NULL THEN
    RAISE EXCEPTION 'ACCESO_DENEGADO: el empleado no pertenece a ninguna carnicería'
      USING ERRCODE = '42501';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 2. Localizar y bloquear el pedido DENTRO de la carnicería del empleado
  --    Un pedido inexistente y uno de otra carnicería producen exactamente el
  --    mismo error: no se revela si existen pedidos ajenos.
  --    FOR UPDATE serializa operaciones concurrentes sobre el mismo pedido
  --    (otro marcado o una edición con editar_pedido). En READ COMMITTED, quien
  --    espera vuelve a leer la fila ya confirmada: si otro la marcó primero,
  --    verá estado 'preparado' y recibirá CF002.
  -- ---------------------------------------------------------------------------
  SELECT p.*
    INTO v_actual
    FROM public.pedidos p
   WHERE p.id = p_pedido_id
     AND p.negocio_id = v_negocio
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PEDIDO_NO_ENCONTRADO: el pedido no existe o no pertenece a tu carnicería'
      USING ERRCODE = 'CF001';
  END IF;

  IF v_actual.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'PEDIDO_NO_PENDIENTE: el pedido ya está preparado'
      USING ERRCODE = 'CF002';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 3. Único cambio permitido: estado 'pendiente' → 'preparado'.
  --    Ninguna otra columna se modifica.
  -- ---------------------------------------------------------------------------
  UPDATE public.pedidos
     SET estado = 'preparado'
   WHERE id         = v_actual.id
     AND negocio_id = v_negocio
     AND estado     = 'pendiente'
  RETURNING * INTO v_pedido;

  IF NOT FOUND THEN
    -- Defensa adicional: no debería ocurrir con la fila bloqueada.
    RAISE EXCEPTION 'PEDIDO_NO_PENDIENTE: el pedido cambió durante la operación'
      USING ERRCODE = 'CF002';
  END IF;

  RETURN v_pedido;
END;
$$;


-- -----------------------------------------------------------------------------
-- Privilegios de ejecución: solo authenticated.
--   Supabase concede EXECUTE por defecto a anon, authenticated y service_role
--   en funciones nuevas de public; se retiran todas salvo authenticated.
--   No se modifica ningún privilegio de tablas.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.marcar_pedido_preparado(UUID)
  FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION public.marcar_pedido_preparado(UUID)
  TO authenticated;


-- -----------------------------------------------------------------------------
-- Verificación de seguridad (si algo falla, se revierte toda la migración)
--   Usa las funciones has_*_privilege, que reportan privilegios EFECTIVOS:
--   incluyen lo heredado de PUBLIC y de cualquier rol del que se sea miembro.
-- -----------------------------------------------------------------------------
DO $guard$
DECLARE
  v_fn            CONSTANT regprocedure :=
    'public.marcar_pedido_preparado(uuid)'::regprocedure;
  v_editar        CONSTANT regprocedure :=
    'public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_crear         CONSTANT regprocedure :=
    'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_owner         name;
  v_owner_oid     oid;
  v_omite_rls     boolean;
  v_rol           name;
  v_col           name;
  v_priv          text;
  v_fn_cliente    regprocedure;
  v_rls           boolean;
  v_forzado       boolean;
  v_dueno_tabla   oid;
BEGIN
  -- ---------------------------------------------------------------------------
  -- A. Propietario de marcar_pedido_preparado
  -- ---------------------------------------------------------------------------
  SELECT r.rolname, r.oid, (r.rolsuper OR r.rolbypassrls)
    INTO v_owner, v_owner_oid, v_omite_rls
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_fn;

  IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
    RAISE EXCEPTION 'PROPIETARIO_INVALIDO: marcar_pedido_preparado pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_owner;
  END IF;

  -- Lo que ejecuta la función: auth.uid(), SELECT en empleados_negocios y
  -- SELECT ... FOR UPDATE + UPDATE en pedidos (FOR UPDATE requiere UPDATE).
  IF NOT has_schema_privilege(v_owner, 'public', 'USAGE')
     OR NOT has_schema_privilege(v_owner, 'auth', 'USAGE')
     OR NOT has_function_privilege(v_owner, 'auth.uid()', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % necesita USAGE en public y auth y EXECUTE en auth.uid()', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.pedidos', 'SELECT')
     OR NOT has_column_privilege(v_owner, 'public.pedidos', 'estado', 'UPDATE') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer public.pedidos ni actualizar pedidos.estado', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.empleados_negocios', 'SELECT') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer public.empleados_negocios', v_owner;
  END IF;

  -- ---------------------------------------------------------------------------
  -- B. Compatibilidad con RLS
  --    RLS debe seguir activo en pedidos y el propietario de la función no debe
  --    quedar sujeto a él (la única política de UPDATE es TO authenticated).
  --    Queda exento si es superusuario o tiene BYPASSRLS, o si es el dueño de
  --    la tabla y la tabla no usa FORCE ROW LEVEL SECURITY.
  -- ---------------------------------------------------------------------------
  SELECT c.relrowsecurity, c.relforcerowsecurity, c.relowner
    INTO v_rls, v_forzado, v_dueno_tabla
    FROM pg_catalog.pg_class c
   WHERE c.oid = 'public.pedidos'::regclass;

  IF NOT v_rls THEN
    RAISE EXCEPTION 'RLS_DESACTIVADO: public.pedidos debe tener RLS activo';
  END IF;

  IF NOT v_omite_rls AND (v_dueno_tabla <> v_owner_oid OR v_forzado) THEN
    RAISE EXCEPTION 'PROPIETARIO_SUJETO_A_RLS: % quedaría sujeto a RLS en public.pedidos y marcar_pedido_preparado no podría actualizar pedidos', v_owner;
  END IF;

  -- ---------------------------------------------------------------------------
  -- C. EXECUTE efectivo: solo authenticated, en las tres funciones de escritura
  -- ---------------------------------------------------------------------------
  FOREACH v_fn_cliente IN ARRAY ARRAY[v_fn, v_editar, v_crear] LOOP
    IF has_function_privilege('anon', v_fn_cliente, 'EXECUTE')
       OR has_function_privilege('service_role', v_fn_cliente, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn_cliente, 'EXECUTE') THEN
      RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar %', v_fn_cliente;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- D. Roles de cliente: siguen sin ninguna escritura sobre pedidos
  --    (esta migración no cambia privilegios de tablas; se comprueba que lo
  --    establecido por 003 sigue vigente). Se revisan todas las columnas reales.
  -- ---------------------------------------------------------------------------
  FOREACH v_rol IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
    FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_rol, 'public.pedidos', v_priv) THEN
        RAISE EXCEPTION 'PRIVILEGIO_EXCESIVO: % conserva % sobre public.pedidos', v_rol, v_priv;
      END IF;
    END LOOP;

    FOR v_col IN
      SELECT a.attname
        FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = 'public.pedidos'::regclass
         AND a.attnum > 0
         AND NOT a.attisdropped
    LOOP
      FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
        IF has_column_privilege(v_rol, 'public.pedidos', v_col::text, v_priv) THEN
          RAISE EXCEPTION 'PRIVILEGIO_EXCESIVO: % conserva % sobre la columna pedidos.%', v_rol, v_priv, v_col;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- La lista de pedidos sigue funcionando: authenticated conserva SELECT.
  IF NOT has_table_privilege('authenticated', 'public.pedidos', 'SELECT') THEN
    RAISE EXCEPTION 'PRIVILEGIO_FALTANTE: authenticated debe conservar SELECT sobre public.pedidos';
  END IF;
END
$guard$;

-- Pide a la Data API (PostgREST) recargar su caché de esquema para que
-- marcar_pedido_preparado esté disponible. La notificación se entrega solo si
-- la transacción se confirma.
NOTIFY pgrst, 'reload schema';

COMMIT;