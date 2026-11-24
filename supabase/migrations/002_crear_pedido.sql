-- =============================================================================
-- Migración 002: Función crear_pedido
--
-- Única vía de creación de pedidos. En una sola transacción:
--   1. valida la sesión y la membresía del empleado (auth.uid() + empleados_negocios)
--   2. valida los datos esenciales en el servidor
--   3. bloquea el contador del negocio y genera el siguiente folio
--   4. inserta el pedido y devuelve la fila creada
--
-- Si cualquier paso falla se lanza una excepción y PostgreSQL revierte toda la
-- operación (el contador de folios no avanza).
--
-- Requisitos previos: migración 001 ya ejecutada (tablas, RLS y REVOKE INSERT
-- sobre pedidos para los roles de cliente). Esta migración NO modifica 001.
-- =============================================================================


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
-- search_path vacío: ningún nombre sin calificar puede resolverse hacia un
-- esquema controlado por un atacante. Todas las referencias van calificadas
-- (public.*, auth.*). Los operadores y funciones de pg_catalog siguen disponibles.
SET search_path = ''
AS $$
DECLARE
  v_uid         UUID := auth.uid();
  v_nombre      TEXT := btrim(coalesce(p_cliente_nombre, ''));
  v_telefono    TEXT := btrim(coalesce(p_cliente_telefono, ''));
  v_direccion   TEXT := btrim(coalesce(p_entrega_dir, ''));
  v_zona        TEXT := btrim(coalesce(p_entrega_zona, ''));
  v_productos   TEXT := btrim(coalesce(p_productos, ''));
  v_forma_pago  TEXT := btrim(coalesce(p_forma_pago, ''));
  v_observ      TEXT := btrim(coalesce(p_observaciones, ''));
  v_folio       INTEGER;
  v_pedido      public.pedidos;
BEGIN
  -- ---------------------------------------------------------------------------
  -- 1. Autenticación y membresía
  --    auth.uid() sale del JWT firmado por Supabase; el cliente no puede
  --    falsificarlo. La pertenencia se comprueba contra empleados_negocios,
  --    nunca contra user_metadata.
  -- ---------------------------------------------------------------------------
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NO_AUTENTICADO: se requiere una sesión activa'
      USING ERRCODE = '42501';
  END IF;

  IF p_negocio_id IS NULL OR NOT EXISTS (
    SELECT 1
      FROM public.empleados_negocios en
     WHERE en.user_id    = v_uid
       AND en.negocio_id = p_negocio_id
  ) THEN
    RAISE EXCEPTION 'ACCESO_DENEGADO: el empleado no pertenece al negocio indicado'
      USING ERRCODE = '42501';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 2. Validación de datos en el servidor (no se confía en el formulario)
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

  IF v_forma_pago = '' THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: la forma de pago es obligatoria'
      USING ERRCODE = '22023';
  END IF;

  -- importe: NULL (Importe_Pendiente) o número finito estrictamente mayor que 0.
  -- NaN se rechaza de forma explícita porque PostgreSQL lo considera mayor que
  -- cualquier número y pasaría el CHECK (importe > 0) de la tabla.
  IF p_importe IS NOT NULL
     AND (p_importe = 'NaN'::numeric OR p_importe <= 0) THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: el importe debe ser mayor que cero o quedar vacío'
      USING ERRCODE = '22023';
  END IF;

  -- ---------------------------------------------------------------------------
  -- 3. Folio atómico
  --    FOR UPDATE bloquea la fila del negocio hasta el COMMIT/ROLLBACK de esta
  --    transacción. Dos llamadas simultáneas se serializan: la segunda espera y
  --    lee el contador ya incrementado, por lo que nunca repiten folio.
  -- ---------------------------------------------------------------------------
  SELECT n.ultimo_folio + 1
    INTO v_folio
    FROM public.negocios n
   WHERE n.id = p_negocio_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NEGOCIO_NO_ENCONTRADO: el negocio indicado no existe'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.negocios
     SET ultimo_folio = v_folio
   WHERE id = p_negocio_id;

  -- ---------------------------------------------------------------------------
  -- 4. Inserción. fecha_hora y estado usan los DEFAULT de la tabla
  --    (now() y 'pendiente'); el cliente no puede fijarlos.
  -- ---------------------------------------------------------------------------
  INSERT INTO public.pedidos (
    negocio_id, folio,
    cliente_nombre, cliente_telefono,
    tipo_entrega, entrega_direccion, entrega_zona,
    productos, importe, forma_pago, observaciones
  ) VALUES (
    p_negocio_id, v_folio,
    v_nombre, v_telefono,
    p_tipo_entrega, v_direccion, v_zona,
    v_productos, p_importe, v_forma_pago, v_observ
  )
  RETURNING * INTO v_pedido;

  RETURN v_pedido;
END;
$$;


-- -----------------------------------------------------------------------------
-- Privilegios de ejecución
--   Se retira todo acceso previo, incluidas las concesiones por defecto de
--   Supabase: PUBLIC, anon y service_role. Solo authenticated puede ejecutar la
--   función. service_role no la necesita: la función depende de auth.uid() y,
--   sin sesión de empleado, fallaría con NO_AUTENTICADO de todos modos.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.crear_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION public.crear_pedido(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) TO authenticated;


-- -----------------------------------------------------------------------------
-- Verificación de seguridad (si algo falla, se revierte toda la migración)
--   - El propietario de la función NO puede ser un rol de cliente: SECURITY
--     DEFINER ejecuta con sus privilegios.
--   - El propietario debe poder leer empleados_negocios, actualizar
--     negocios.ultimo_folio e insertar en pedidos. Como propietario de las
--     tablas (001 no usa FORCE ROW LEVEL SECURITY) no queda sujeto a RLS; las
--     políticas siguen aplicando a anon y authenticated.
--   - Permisos EFECTIVOS de ejecución (incluye los heredados de PUBLIC): solo
--     authenticated.
-- -----------------------------------------------------------------------------
DO $guard$
DECLARE
  v_fn     CONSTANT regprocedure :=
    'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'::regprocedure;
  v_owner  name;
BEGIN
  SELECT r.rolname
    INTO v_owner
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
   WHERE p.oid = v_fn;

  IF v_owner IN ('anon', 'authenticated', 'authenticator', 'service_role') THEN
    RAISE EXCEPTION 'PROPIETARIO_INVALIDO: crear_pedido pertenece a % (debe ser un rol administrativo, p. ej. postgres)', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.pedidos', 'INSERT') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede insertar en public.pedidos', v_owner;
  END IF;

  IF NOT has_column_privilege(v_owner, 'public.negocios', 'ultimo_folio', 'UPDATE')
     OR NOT has_table_privilege(v_owner, 'public.negocios', 'SELECT') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer/actualizar public.negocios.ultimo_folio', v_owner;
  END IF;

  IF NOT has_table_privilege(v_owner, 'public.empleados_negocios', 'SELECT') THEN
    RAISE EXCEPTION 'PROPIETARIO_SIN_PERMISO: % no puede leer public.empleados_negocios', v_owner;
  END IF;

  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'EXECUTE_INCORRECTO: solo authenticated debe poder ejecutar crear_pedido';
  END IF;
END
$guard$;

COMMIT;