-- =============================================================================
-- Migración 003: Función editar_pedido y retiro del UPDATE directo
--
-- 1. Crea public.editar_pedido(...): única vía para modificar los datos de un
--    pedido. En una sola transacción valida sesión, membresía, datos y estado
--    'pendiente', bloquea la fila y actualiza SOLO los campos editables.
-- 2. Retira a los roles de cliente TODA escritura directa sobre pedidos,
--    incluido UPDATE (estado). "Marcar preparado" se implementará más adelante
--    con su propia función RPC; hasta entonces ningún cliente puede cambiar el
--    estado de un pedido.
-- 3. Verifica propietario, privilegios efectivos y RLS; si algo no cuadra, se
--    revierte toda la migración.
--
-- Códigos de error propios de CarniFlow (clase "CF", no usada por PostgreSQL):
--   CF001  PEDIDO_NO_ENCONTRADO  el pedido no existe o es de otra carnicería
--   CF002  PEDIDO_NO_EDITABLE    el pedido ya no está 'pendiente'
-- Se conservan los códigos compartidos con crear_pedido (002):
--   42501  NO_AUTENTICADO / ACCESO_DENEGADO (se distinguen por el prefijo)
--   22023  DATOS_INVALIDOS
--
-- Requisitos previos: migraciones 001 y 002 ya ejecutadas. Esta migración no
-- modifica 001 ni 002, no crea ni cambia políticas RLS y no modifica datos:
-- solo contiene DDL (CREATE FUNCTION) y DCL (GRANT/REVOKE) más verificaciones.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.editar_pedido(
  p_pedido_id         UUID,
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
-- search_path vacío: todas las referencias van calificadas (public.*, auth.*).
-- Los operadores y funciones de pg_catalog siguen disponibles.
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_negocio     UUID;
  v_nombre      TEXT := btrim(coalesce(p_cliente_nombre, ''));
  v_telefono    TEXT := btrim(coalesce(p_cliente_telefono, ''));
  v_direccion   TEXT := btrim(coalesce(p_entrega_dir, ''));
  v_zona        TEXT := btrim(coalesce(p_entrega_zona, ''));
  v_productos   TEXT := btrim(coalesce(p_productos, ''));
  v_forma_pago  TEXT := btrim(coalesce(p_forma_pago, ''));
  v_observ      TEXT := btrim(coalesce(p_observaciones, ''));
  v_actual      public.pedidos;
  v_pedido      public.pedidos;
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
  -- 2. Validación de datos en el servidor (mismas reglas que el formulario)
  --    No consulta pedidos: un error de datos nunca revela si un pedido existe.
  -- ---------------------------------------------------------------------------
  IF v_nombre = '' THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: el nombre del cliente es obligatorio'
      USING ERRCODE = '22023';
  END IF;

  IF p_tipo_entrega IS NULL OR p_tipo_entrega NOT IN ('domicilio', 'tienda') THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: el tipo de entrega debe ser domicilio o tienda'
      USING ERRCODE = '22023';
  END IF;

  IF p_tipo_entrega = 'domicilio' THEN
    IF v_direccion = '' THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS: la dirección es obligatoria para pedidos a domicilio'
        USING ERRCODE = '22023';
    END IF;
    IF v_zona = '' THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS: la zona es obligatoria para pedidos a domicilio'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    -- Recoger en tienda: dirección y zona se almacenan siempre vacías.
    v_direccion := '';
    v_zona      := '';
  END IF;

  IF v_productos = '' THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: los productos y cantidades son obligatorios'
      USING ERRCODE = '22023';
  END IF;

  IF v_forma_pago NOT IN ('Efectivo', 'Tarjeta', 'Transferencia') THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: la forma de pago debe ser Efectivo, Tarjeta o Transferencia'
      USING ERRCODE = '22023';
  END IF;

  -- importe: NULL (Importe_Pendiente) o un número finito en (0, 9 999 999,99]
  -- con máximo 2 decimales.
  --   * Rango: en NUMERIC, NaN se ordena por encima de cualquier valor e
  --     Infinity es mayor que cualquier número finito, así que ambos fallan
  --     "<= 9999999.99"; -Infinity y los negativos fallan "> 0". La comparación
  --     no necesita los literales 'NaN' ni 'Infinity'.
  --   * Decimales: se comprueba en un IF aparte, solo con valores ya finitos.
  --     round() compara por valor, así que 150.500 es válido y 150.505 no.
  IF p_importe IS NOT NULL THEN
    IF NOT (p_importe > 0 AND p_importe <= 9999999.99) THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS: el importe debe ser mayor que cero y como máximo 9999999.99, o quedar vacío'
        USING ERRCODE = '22023';
    END IF;
    IF p_importe <> round(p_importe, 2) THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS: el importe admite como máximo 2 decimales'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- ---------------------------------------------------------------------------
  -- 3. Localizar y bloquear el pedido DENTRO de la carnicería del empleado
  --    Un pedido inexistente y uno de otra carnicería producen exactamente el
  --    mismo error: no se revela si existen pedidos ajenos.
  --    FOR UPDATE serializa ediciones concurrentes del mismo pedido (gana la
  --    última; limitación documentada del MVP).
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
    RAISE EXCEPTION 'PEDIDO_NO_EDITABLE: solo se pueden editar pedidos pendientes'
      USING ERRCODE = 'CF002';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 4. Actualizar SOLO los campos editables.
  --    id, negocio_id, folio, fecha_hora y estado no se modifican.
  -- ---------------------------------------------------------------------------
  UPDATE public.pedidos
     SET cliente_nombre    = v_nombre,
         cliente_telefono  = v_telefono,
         tipo_entrega      = p_tipo_entrega,
         entrega_direccion = v_direccion,
         entrega_zona      = v_zona,
         productos         = v_productos,
         importe           = p_importe,
         forma_pago        = v_forma_pago,
         observaciones     = v_observ
   WHERE id         = v_actual.id
     AND negocio_id = v_negocio
     AND estado     = 'pendiente'
  RETURNING * INTO v_pedido;

  IF NOT FOUND THEN
    -- Defensa adicional: no debería ocurrir con la fila bloqueada.
    RAISE EXCEPTION 'PEDIDO_NO_EDITABLE: el pedido cambió durante la edición'
      USING ERRCODE = 'CF002';
  END IF;

  RETURN v_pedido;
END;
$$;


-- -----------------------------------------------------------------------------
-- Privilegios de ejecución: solo authenticated.
--   Supabase concede EXECUTE por defecto a anon, authenticated y service_role
--   en funciones nuevas de public; se retiran todas salvo authenticated.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.editar_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION public.editar_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) TO authenticated;


-- -----------------------------------------------------------------------------
-- Escritura directa sobre pedidos: ninguna para los roles de cliente
--   - Se retira toda escritura a nivel de tabla (incluidas las concesiones por
--     defecto de Supabase).
--   - Se retiran también INSERT, UPDATE y REFERENCES concedidos POR COLUMNA.
--     PostgreSQL, siguiendo el estándar SQL, ya retira esos privilegios de
--     columna al revocarlos a nivel de tabla; se revocan de forma explícita para
--     no depender de ese comportamiento. Son los únicos privilegios que pueden
--     concederse por columna (además de SELECT, que no se toca).
--   - SELECT no se modifica (lo necesita la lista de pedidos).
--   - Las políticas RLS no se modifican; la de UPDATE queda sin uso hasta que
--     exista "Marcar preparado" mediante RPC.
--   - La verificación final recorre TODAS las columnas reales de la tabla, así
--     que cualquier privilegio de columna no previsto hace fallar la migración.
-- -----------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.pedidos
  FROM PUBLIC, anon, authenticated;

REVOKE INSERT (
  id, negocio_id, folio, fecha_hora,
  cliente_nombre, cliente_telefono,
  tipo_entrega, entrega_direccion, entrega_zona,
  productos, importe, forma_pago, observaciones, estado
) ON TABLE public.pedidos FROM PUBLIC, anon, authenticated;

REVOKE UPDATE (
  id, negocio_id, folio, fecha_hora,
  cliente_nombre, cliente_telefono,
  tipo_entrega, entrega_direccion, entrega_zona,
  productos, importe, forma_pago, observaciones, estado
) ON TABLE public.pedidos FROM PUBLIC, anon, authenticated;

REVOKE REFERENCES (
  id, negocio_id, folio, fecha_hora,
  cliente_nombre, cliente_telefono,
  tipo_entrega, entrega_direccion, entrega_zona,
  productos, importe, forma_pago, observaciones, estado
) ON TABLE public.pedidos FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Verificación de seguridad (si algo falla, se revierte toda la migración)
--   Usa las funciones has_*_privilege, que reportan privilegios EFECTIVOS:
--   incluyen lo heredado de PUBLIC y de cualquier rol del que se sea miembro.
-- -----------------------------------------------------------------------------
DO $guard$
DECLARE
  v_fn            CONSTANT regprocedure :=
    'public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_crear         CONSTANT regprocedure :=
    'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_owner         name;
  v_owner_oid     oid;
  v_omite_rls     boolean;
  v_owner_crear   name;
  v_rol           name;
  v_col           name;
  v_priv          text;
  v_rls           boolean;
  v_forzado       boolean;
  v_dueno_tabla   oid;
BEGIN
  -- ---------------------------------------------------------------------------
  -- A. Propietario de editar_pedido (SECURITY DEFINER ejecuta con sus permisos)
  -- ---------------------------------------------------------------------------
  SELECT r.rolname, r.oid, (r.rolsuper OR r.rolbypassrls)
    INTO v_owner, v_owner_oid, v_omite_rls
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_fn;

  IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
    RAISE EXCEPTION 'PROPIETARIO_INVALIDO: editar_pedido pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_owner;
  END IF;

  -- Lo que ejecuta la función: auth.uid(), SELECT en empleados_negocios y
  -- SELECT ... FOR UPDATE + UPDATE en pedidos (FOR UPDATE requiere UPDATE).
  IF NOT has_schema_privilege(v_owner, 'public', 'USAGE')
     OR NOT has_schema_privilege(v_owner, 'auth', 'USAGE')
     OR NOT has_function_privilege(v_owner, 'auth.uid()', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % necesita USAGE en public y auth y EXECUTE en auth.uid()', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.pedidos', 'SELECT')
     OR NOT has_table_privilege(v_owner, 'public.pedidos', 'UPDATE') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer/actualizar public.pedidos', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.empleados_negocios', 'SELECT') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer public.empleados_negocios', v_owner;
  END IF;

  -- ---------------------------------------------------------------------------
  -- B. Compatibilidad con RLS
  --    RLS debe seguir activo en pedidos. Además, el propietario de la función
  --    NO debe quedar sujeto a RLS en pedidos: la política de UPDATE es
  --    TO authenticated, así que un rol sujeto a RLS no podría actualizar
  --    ningún pedido. Queda exento si es superusuario o tiene BYPASSRLS, o si
  --    es el dueño de la tabla y la tabla no usa FORCE ROW LEVEL SECURITY.
  --    (En empleados_negocios basta SELECT: aunque RLS le aplicara, la política
  --    empleado_lee_su_membresia es para todos los roles y devuelve la fila de
  --    auth.uid(), que es justo la que la función necesita.)
  -- ---------------------------------------------------------------------------
  SELECT c.relrowsecurity, c.relforcerowsecurity, c.relowner
    INTO v_rls, v_forzado, v_dueno_tabla
    FROM pg_catalog.pg_class c
   WHERE c.oid = 'public.pedidos'::regclass;

  IF NOT v_rls THEN
    RAISE EXCEPTION 'RLS_DESACTIVADO: public.pedidos debe tener RLS activo';
  END IF;

  IF NOT v_omite_rls AND (v_dueno_tabla <> v_owner_oid OR v_forzado) THEN
    RAISE EXCEPTION 'PROPIETARIO_SUJETO_A_RLS: % quedaría sujeto a RLS en public.pedidos y editar_pedido no podría actualizar pedidos', v_owner;
  END IF;

  -- Coherencia con crear_pedido, que ya funciona en producción.
  SELECT r.rolname
    INTO v_owner_crear
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_crear;

  IF v_owner_crear IS DISTINCT FROM v_owner THEN
    RAISE NOTICE 'AVISO: editar_pedido pertenece a % y crear_pedido a %', v_owner, v_owner_crear;
  END IF;

  -- ---------------------------------------------------------------------------
  -- C. EXECUTE efectivo: solo authenticated, en editar_pedido y en crear_pedido
  -- ---------------------------------------------------------------------------
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar editar_pedido';
  END IF;

  IF has_function_privilege('anon', v_crear, 'EXECUTE')
     OR has_function_privilege('service_role', v_crear, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_crear, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: crear_pedido debe seguir siendo ejecutable solo por authenticated';
  END IF;

  -- ---------------------------------------------------------------------------
  -- D. Roles de cliente: ninguna escritura sobre pedidos
  --    has_*_privilege reporta privilegios EFECTIVOS (incluye lo heredado de
  --    PUBLIC y de roles de los que se sea miembro). Las columnas se leen del
  --    catálogo: se revisan todas las columnas reales, no una lista fija.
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
-- editar_pedido esté disponible. La notificación se entrega solo si la
-- transacción se confirma.
NOTIFY pgrst, 'reload schema';

COMMIT;