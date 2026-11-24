-- =============================================================================
-- Migración 004: Realtime para la tabla pedidos (tarea 2.3)
--
-- Añade public.pedidos a la publicación supabase_realtime para que los clientes
-- reciban eventos postgres_changes de INSERT y UPDATE.
--
-- Qué NO hace:
--   - No modifica datos, tablas, columnas, políticas RLS ni privilegios.
--   - No cambia la configuración global de la publicación (eventos publicados,
--     tablas ya incluidas). Si la publicación no publica INSERT y UPDATE, se
--     detiene sin tocarla.
--   - No cambia la identidad de réplica de pedidos: la predeterminada (clave
--     primaria) basta, porque solo se escuchan INSERT y UPDATE y en ambos
--     payload.new trae la fila completa. FULL solo hace falta para recibir la
--     fila anterior o filtrar DELETE, que este módulo no usa.
--
-- Seguridad: Realtime autoriza cada evento con la política SELECT de pedidos
-- (empleado_lee_sus_pedidos) para el rol del suscriptor. El filtro del cliente
-- por negocio_id solo reduce el tráfico; no es la barrera de seguridad.
--
-- Idempotente: se puede ejecutar más de una vez. Solo añade la tabla si falta.
-- Si alguna verificación falla, se revierte toda la transacción.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Comprobaciones previas (solo lectura de catálogos) y publicación de pedidos
-- -----------------------------------------------------------------------------
DO $realtime$
DECLARE
  v_insert      boolean;
  v_update      boolean;
  v_todas       boolean;
  v_identidad   "char";
  v_tiene_pk    boolean;
BEGIN
  -- 1. La publicación existe por defecto en los proyectos de Supabase.
  SELECT p.pubinsert, p.pubupdate, p.puballtables
    INTO v_insert, v_update, v_todas
    FROM pg_catalog.pg_publication p
   WHERE p.pubname = 'supabase_realtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PUBLICACION_NO_ENCONTRADA: no existe supabase_realtime en este proyecto';
  END IF;

  -- 2. La publicación debe publicar INSERT y UPDATE. No se cambia aquí: es una
  --    configuración global que afecta a todas las tablas publicadas.
  IF NOT v_insert OR NOT v_update THEN
    RAISE EXCEPTION 'EVENTOS_NO_PUBLICADOS: supabase_realtime debe publicar insert y update (insert=%, update=%); revisa la publicación antes de continuar',
      v_insert, v_update;
  END IF;

  -- 3. Identidad de réplica. Con la predeterminada ('d') hace falta clave
  --    primaria; con 'n' (NOTHING) PostgreSQL rechazaría los UPDATE de pedidos
  --    en cuanto la tabla estuviera publicada. No se cambia aquí.
  SELECT c.relreplident INTO v_identidad
    FROM pg_catalog.pg_class c
   WHERE c.oid = 'public.pedidos'::regclass;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint k
     WHERE k.conrelid = 'public.pedidos'::regclass AND k.contype = 'p'
  ) INTO v_tiene_pk;

  IF v_identidad = 'n' OR (v_identidad = 'd' AND NOT v_tiene_pk) THEN
    RAISE EXCEPTION 'IDENTIDAD_DE_REPLICA_INVALIDA: public.pedidos (relreplident=%, clave primaria=%) no permitiría publicar UPDATE',
      v_identidad, v_tiene_pk;
  END IF;

  -- 4. Solo se añade pedidos si todavía no forma parte de la publicación.
  --    Si la publicación es FOR ALL TABLES, pedidos ya está incluida (y
  --    ALTER PUBLICATION ... ADD TABLE fallaría), así que no se hace nada.
  IF NOT v_todas AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication_tables t
     WHERE t.pubname = 'supabase_realtime'
       AND t.schemaname = 'public'
       AND t.tablename = 'pedidos'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pedidos;
  END IF;
END
$realtime$;


-- -----------------------------------------------------------------------------
-- Verificación final (solo lectura; si algo falla, se revierte la migración)
-- -----------------------------------------------------------------------------
DO $guard$
BEGIN
  -- A. pedidos quedó en la publicación.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication_tables t
     WHERE t.pubname = 'supabase_realtime'
       AND t.schemaname = 'public'
       AND t.tablename = 'pedidos'
  ) THEN
    RAISE EXCEPTION 'REALTIME_NO_HABILITADO: public.pedidos no está en supabase_realtime';
  END IF;

  -- B. Realtime autoriza cada evento con RLS: debe seguir activo.
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
           WHERE c.oid = 'public.pedidos'::regclass) THEN
    RAISE EXCEPTION 'RLS_DESACTIVADO: public.pedidos debe tener RLS activo';
  END IF;

  -- C. La política de lectura por negocio sigue existiendo.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy pol
     WHERE pol.polrelid = 'public.pedidos'::regclass
       AND pol.polname = 'empleado_lee_sus_pedidos'
       AND pol.polcmd = 'r'
  ) THEN
    RAISE EXCEPTION 'POLITICA_FALTANTE: falta la política SELECT empleado_lee_sus_pedidos en public.pedidos';
  END IF;

  -- D. authenticated puede leer pedidos: sin SELECT no recibiría eventos.
  IF NOT has_table_privilege('authenticated', 'public.pedidos', 'SELECT') THEN
    RAISE EXCEPTION 'PRIVILEGIO_FALTANTE: authenticated debe tener SELECT sobre public.pedidos';
  END IF;
END
$guard$;

COMMIT;