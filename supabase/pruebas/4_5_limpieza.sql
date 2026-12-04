-- =============================================================================
-- Tarea 4.5: limpieza del negocio de prueba "ZZ Prueba A" y sus 2 cuentas
-- Spec: catalogo-de-productos (design.md, "Verificación real del aislamiento")
-- =============================================================================
--
-- NO EJECUTAR sin autorización expresa de la usuaria.
-- Ejecutar SOLO en el SQL Editor de Supabase, con rol propietario.
-- NUNCA desde el navegador. Este archivo no se ha ejecutado contra ninguna
-- base de datos.
--
-- ADVERTENCIA (datos personales): las comprobaciones usan correos e
-- identificadores. No compartir resultados fuera del SQL Editor. Este archivo
-- es una PLANTILLA: solo contiene marcadores (con sus comillas simples ya
-- escritas), que se reemplazan en la copia pegada en el editor y nunca se
-- guardan en el repositorio. Los cinco marcadores son obligatorios en TODAS las
-- partes (1, 2, 2-bis, 3.a y 3.b), salvo que los correos solo se usan en las
-- Partes 2 y 2-bis:
--     <UUID_NEGOCIO_PRUEBA_A>    id del negocio "ZZ Prueba A" (consulta 3.b de
--                                4_5_crear_datos_prueba.sql)
--     <UUID_ADMIN_PRUEBA_A>      <CORREO_ADMIN_PRUEBA_A>
--     <UUID_EMPLEADO_PRUEBA_A>   <CORREO_EMPLEADO_PRUEBA_A>
--
-- ALCANCE: solo afecta al negocio de prueba "ZZ Prueba A" y a sus 2 cuentas.
-- Nunca toca el negocio real, su membresía ni los pedidos. El negocio real es
-- el que tiene los pedidos y la membresía del administrador original. El
-- marcador <UUID_NEGOCIO_PRUEBA_A> se valida siempre: formato UUID, que no
-- siga siendo el marcador literal, que exista un negocio con ese id Y con el
-- nombre 'ZZ Prueba A', y que NO sea el negocio real. Si no coincide, se
-- aborta.
--
-- DECISIÓN: las 2 cuentas de prueba se ELIMINAN (Dashboard > Authentication >
-- Users > Delete user). No se bloquean.
--
-- LIMITACIÓN (por qué normalmente no se borra el negocio de prueba):
-- registros_precio es inmutable (triggers que rechazan UPDATE, DELETE y
-- TRUNCATE) y su clave foránea hacia productos no tiene cascada. Por eso no se
-- pueden borrar los productos con historial, y borrar el negocio fallaría al
-- propagar el borrado. Esta limpieza nunca deshabilita triggers. Con la
-- estrategia aprobada (productos persistentes para las pruebas REST, de
-- concurrencia y la validación manual) quedan en el negocio de prueba 3
-- productos (desactivados), 1 categoría y su historial inmutable, así que el
-- negocio NO se puede eliminar y se conserva desactivado y sin membresías. La
-- Parte 2-bis (eliminar el negocio) solo es posible si nunca se crearon
-- productos, categorías ni historial persistentes (por ejemplo, si solo se
-- ejecutaron las Partes B y C con ROLLBACK). Aun la alternativa mínima, con 1
-- producto de prueba, deja ese producto y su historial.
--
-- LIMPIEZA
--   Parte 1   (solo lectura)  validaciones e inventario.
--   Parte 2   (transaccional) desactiva los productos de prueba con un UPDATE
--             directo como propietario (solo estado y actualizado_en, solo del
--             negocio de prueba; el único trigger protege registros_precio) y
--             elimina las 2 membresías. Comprueba además que las 2 cuentas solo
--             tenían membresía en el negocio de prueba y que no aparecen como
--             autoras en otro negocio. Ejecutarla ANTES de borrar las cuentas.
--   Parte 2-bis (OPCIONAL, ALTERNATIVA a la Parte 2) elimina las 2 membresías
--             y el negocio de prueba solo si no tiene productos, categorías ni
--             registros_precio.
--   Parte 3.a (solo lectura)  tras la Parte 2 (o 2-bis): si todo está en true,
--             se autoriza el borrado manual de las 2 cuentas.
--   Paso manual: eliminar las 2 cuentas en Authentication. Su cambiado_por y
--             creado_por quedan sin cuenta ("Usuario no disponible").
--   Parte 3.b (solo lectura)  SOLO después de borrar las cuentas.
--
-- Si algo falla en las Partes 2 o 2-bis, la transacción se revierte y no
-- cambia nada. Si el editor queda en una transacción abortada, ejecutar:
-- ROLLBACK;
-- =============================================================================


-- =============================================================================
-- PARTE 1. Validaciones e inventario (SOLO LECTURA, sin datos personales)
-- =============================================================================
-- Si algún marcador sigue sin reemplazar, el cast a uuid falla y no se
-- muestra nada (es lo esperado). Esperado: ok = true en todas las filas.

WITH m AS (
  SELECT '<UUID_NEGOCIO_PRUEBA_A>'::uuid  AS neg,
         '<UUID_ADMIN_PRUEBA_A>'::uuid    AS adm,
         '<UUID_EMPLEADO_PRUEBA_A>'::uuid AS emp
), r AS (
  SELECT count(DISTINCT p.negocio_id)            AS n,
         min(p.negocio_id::text)::uuid           AS id
    FROM public.pedidos p
)
SELECT x.comprobacion, x.esperado, x.obtenido, (x.esperado = x.obtenido) AS ok
  FROM (
    SELECT 1 AS orden, 'negocio con ese id y nombre ZZ Prueba A' AS comprobacion, '1' AS esperado,
           (SELECT count(*)::text FROM public.negocios n, m
             WHERE n.id = m.neg AND n.nombre = 'ZZ Prueba A') AS obtenido
    UNION ALL
    SELECT 2, 'negocios llamados ZZ Prueba A', '1',
           (SELECT count(*)::text FROM public.negocios WHERE nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 3, 'los pedidos pertenecen a 1 solo negocio', '1',
           (SELECT n::text FROM r)
    UNION ALL
    SELECT 4, 'el negocio de prueba no es el real', 'true',
           (SELECT (m.neg <> r.id)::text FROM m, r)
    UNION ALL
    SELECT 5, 'el negocio de prueba no tiene pedidos', '0',
           (SELECT count(*)::text FROM public.pedidos p, m WHERE p.negocio_id = m.neg)
    UNION ALL
    SELECT 6, 'cuentas de prueba distintas entre sí', 'true',
           (SELECT (m.adm <> m.emp)::text FROM m)
    UNION ALL
    SELECT 7, 'cuentas de prueba distintas del administrador original', 'true',
           (SELECT (NOT EXISTS (
                      SELECT 1 FROM public.empleados_negocios en, m, r
                       WHERE en.negocio_id = r.id AND en.rol = 'administrador'
                         AND en.user_id IN (m.adm, m.emp))
                   )::text)
    UNION ALL
    SELECT 8, 'cuentas de prueba existentes en auth.users', '2',
           (SELECT count(*)::text FROM auth.users u, m WHERE u.id IN (m.adm, m.emp))
    UNION ALL
    SELECT 9, 'membresías de las cuentas de prueba fuera del negocio de prueba', '0',
           (SELECT count(*)::text FROM public.empleados_negocios en, m
             WHERE en.user_id IN (m.adm, m.emp) AND en.negocio_id <> m.neg)
    UNION ALL
    SELECT 10, 'membresías de las cuentas de prueba en el negocio de prueba', '2',
           (SELECT count(*)::text FROM public.empleados_negocios en, m
             WHERE en.user_id IN (m.adm, m.emp) AND en.negocio_id = m.neg)
    UNION ALL
    SELECT 11, 'membresías de otras cuentas en el negocio de prueba', '0',
           (SELECT count(*)::text FROM public.empleados_negocios en, m
             WHERE en.negocio_id = m.neg AND en.user_id NOT IN (m.adm, m.emp))
  ) AS x
 ORDER BY x.orden;

-- 1.b Inventario del negocio de prueba (solo conteos). Con la estrategia
--     aprobada se esperan 3 productos, 1 categoría y 5 o más registros de
--     precio (ver 4_6_concurrencia.md). Si los tres últimos valores son 0, la
--     Parte 2-bis puede eliminar el negocio.
SELECT (SELECT count(*) FROM public.productos pr
          JOIN public.negocios n ON n.id = pr.negocio_id
         WHERE n.id = '<UUID_NEGOCIO_PRUEBA_A>'::uuid AND pr.estado = 'activo')   AS productos_activos,
       (SELECT count(*) FROM public.productos pr
          JOIN public.negocios n ON n.id = pr.negocio_id
         WHERE n.id = '<UUID_NEGOCIO_PRUEBA_A>'::uuid AND pr.estado = 'inactivo') AS productos_inactivos,
       (SELECT count(*) FROM public.categorias c
         WHERE c.negocio_id = '<UUID_NEGOCIO_PRUEBA_A>'::uuid)                    AS categorias,
       (SELECT count(*) FROM public.registros_precio rp
         WHERE rp.negocio_id = '<UUID_NEGOCIO_PRUEBA_A>'::uuid)                   AS registros_precio,
       (SELECT count(*) FROM public.empleados_negocios en
         WHERE en.negocio_id = '<UUID_NEGOCIO_PRUEBA_A>'::uuid)                   AS membresias;


-- =============================================================================
-- PARTE 2. Desactivar productos de prueba y eliminar las 2 membresías (ESCRIBE)
-- =============================================================================
-- Reemplazar los marcadores y ejecutar COMPLETA, desde BEGIN; hasta COMMIT;.
-- Aborta (y revierte) si:
--   - <UUID_NEGOCIO_PRUEBA_A> no es un UUID, sigue siendo el marcador, no
--     existe con el nombre 'ZZ Prueba A', o es el negocio real (el de los
--     pedidos);
--   - cada correo no corresponde a exactamente 1 cuenta con el UUID indicado, o
--     las dos cuentas no son distintas entre sí y del administrador original;
--   - alguna de las dos cuentas tiene membresía en otro negocio, o el negocio
--     de prueba tiene membresías de otras cuentas;
--   - los pedidos no son exactamente 10 con el hash de la línea base, antes o
--     después;
--   - cambia algo fuera del negocio de prueba;
--   - tras la limpieza quedan productos activos o membresías en el negocio de
--     prueba, cambian los conteos de categorías o historial, las cuentas
--     conservan alguna membresía, o aparecen como creado_por (productos) o
--     cambiado_por (registros_precio) en algún negocio distinto del de prueba
--     (categorias no tiene columna de autoría).
-- Los mensajes no incluyen datos personales.

BEGIN;

DO $limpiar$
DECLARE
  v_negocio_txt      text := '<UUID_NEGOCIO_PRUEBA_A>';
  v_admin_id         uuid := '<UUID_ADMIN_PRUEBA_A>'::uuid;
  v_admin_correo     text := lower(btrim('<CORREO_ADMIN_PRUEBA_A>'));
  v_empleado_id      uuid := '<UUID_EMPLEADO_PRUEBA_A>'::uuid;
  v_empleado_correo  text := lower(btrim('<CORREO_EMPLEADO_PRUEBA_A>'));
  c_pedidos_total    CONSTANT integer := 10;
  c_pedidos_hash     CONSTANT text    := 'eccb509162e2a886c6885b9c2467be45';
  v_cuentas          integer;
  v_id_cuenta        uuid;
  v_negocio_prueba   uuid;
  v_negocio_real     uuid;
  v_admin_original   uuid;
  v_n                integer;
  v_filas            integer;
  v_borradas         integer;
  v_cat_antes        integer;
  v_reg_antes        integer;
  v_prod_antes       integer;
  v_otros_prod_antes text;
  v_otros_cat_antes  text;
  v_otros_reg_antes  text;
  v_otras_mem_antes  text;
  v_negocios_antes   text;
  v_pedidos_n        integer;
  v_pedidos_hash     text;
  v_mem_total_antes  integer;
BEGIN
  -- Marcador del negocio de prueba: formato UUID y no el marcador literal.
  IF v_negocio_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ABORTADO: el marcador del negocio de prueba no es un UUID (¿sigue sin reemplazar?)';
  END IF;
  v_negocio_prueba := v_negocio_txt::uuid;

  IF v_admin_id = v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: Administrador A y Empleado A deben ser cuentas distintas';
  END IF;

  -- El negocio existe con ese id Y con el nombre ZZ Prueba A, y es el único.
  SELECT count(*) INTO v_n
    FROM public.negocios n
   WHERE n.id = v_negocio_prueba AND n.nombre = 'ZZ Prueba A';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: no existe un negocio con ese id y el nombre ZZ Prueba A';
  END IF;
  SELECT count(*) INTO v_n FROM public.negocios n WHERE n.nombre = 'ZZ Prueba A';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 negocio ZZ Prueba A y hay %', v_n;
  END IF;

  -- Negocio real: el único que tiene pedidos; distinto del de prueba.
  SELECT count(DISTINCT p.negocio_id) INTO v_n FROM public.pedidos p;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: los pedidos deben pertenecer a exactamente 1 negocio y pertenecen a %', v_n;
  END IF;
  SELECT DISTINCT p.negocio_id INTO v_negocio_real FROM public.pedidos p;
  IF v_negocio_real = v_negocio_prueba THEN
    RAISE EXCEPTION 'ABORTADO: el marcador corresponde al negocio real; no se toca nada';
  END IF;

  -- Administrador original: la única membresía administradora del negocio real.
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_real AND en.rol = 'administrador';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio real debe tener exactamente 1 administrador y tiene %', v_n;
  END IF;
  SELECT en.user_id INTO v_admin_original
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_real AND en.rol = 'administrador';
  IF v_admin_original IN (v_admin_id, v_empleado_id) THEN
    RAISE EXCEPTION 'ABORTADO: una cuenta de prueba coincide con el administrador original';
  END IF;

  -- Correo <-> UUID de las dos cuentas.
  SELECT count(*) INTO v_cuentas
    FROM auth.users u WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Administrador A y hay %', v_cuentas;
  END IF;
  SELECT u.id INTO v_id_cuenta
    FROM auth.users u WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_id_cuenta IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Administrador A no corresponde al UUID indicado';
  END IF;

  SELECT count(*) INTO v_cuentas
    FROM auth.users u WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Empleado A y hay %', v_cuentas;
  END IF;
  SELECT u.id INTO v_id_cuenta
    FROM auth.users u WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_id_cuenta IS DISTINCT FROM v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Empleado A no corresponde al UUID indicado';
  END IF;

  -- Exclusividad: las 2 cuentas solo tienen membresía en el negocio de prueba.
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.user_id IN (v_admin_id, v_empleado_id)
     AND en.negocio_id <> v_negocio_prueba;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: las cuentas de prueba tienen % membresías en otros negocios', v_n;
  END IF;
  -- Las membresías del negocio de prueba solo pueden ser las de las 2 cuentas.
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_prueba
     AND en.user_id NOT IN (v_admin_id, v_empleado_id);
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba tiene % membresías de otras cuentas', v_n;
  END IF;

  -- Pedidos: línea base exacta antes de cambiar nada.
  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: los pedidos no coinciden con la línea base antes de limpiar (total %)', v_pedidos_n;
  END IF;

  -- Estado previo de lo que NO se debe tocar y de lo que no debe cambiar.
  SELECT md5(coalesce(string_agg(to_jsonb(pr)::text, E'\n' ORDER BY pr.id), '')) INTO v_otros_prod_antes
    FROM public.productos pr WHERE pr.negocio_id <> v_negocio_prueba;
  SELECT md5(coalesce(string_agg(to_jsonb(c)::text, E'\n' ORDER BY c.id), '')) INTO v_otros_cat_antes
    FROM public.categorias c WHERE c.negocio_id <> v_negocio_prueba;
  SELECT md5(coalesce(string_agg(to_jsonb(rp)::text, E'\n' ORDER BY rp.id), '')) INTO v_otros_reg_antes
    FROM public.registros_precio rp WHERE rp.negocio_id <> v_negocio_prueba;
  SELECT md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), '')) INTO v_otras_mem_antes
    FROM public.empleados_negocios en WHERE en.negocio_id <> v_negocio_prueba;
  SELECT md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), '')) INTO v_negocios_antes
    FROM public.negocios n;
  SELECT count(*) INTO v_mem_total_antes FROM public.empleados_negocios;
  SELECT count(*) INTO v_cat_antes  FROM public.categorias c WHERE c.negocio_id = v_negocio_prueba;
  SELECT count(*) INTO v_reg_antes  FROM public.registros_precio rp WHERE rp.negocio_id = v_negocio_prueba;
  SELECT count(*) INTO v_prod_antes FROM public.productos pr WHERE pr.negocio_id = v_negocio_prueba;

  -- 1) Desactivar los productos de prueba (solo estado y actualizado_en, solo
  --    del negocio de prueba). registros_precio no se toca.
  UPDATE public.productos
     SET estado = 'inactivo',
         actualizado_en = now()
   WHERE negocio_id = v_negocio_prueba
     AND estado <> 'inactivo';
  GET DIAGNOSTICS v_filas = ROW_COUNT;

  SELECT count(*) INTO v_n
    FROM public.productos pr
   WHERE pr.negocio_id = v_negocio_prueba AND pr.estado <> 'inactivo';
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: quedan % productos activos en el negocio de prueba', v_n;
  END IF;

  -- 2) Eliminar las 2 membresías de prueba (el negocio queda sin miembros).
  DELETE FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_prueba
     AND en.user_id IN (v_admin_id, v_empleado_id);
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  IF v_borradas > 2 THEN
    RAISE EXCEPTION 'ABORTADO: se eliminaron % membresías (máximo 2)', v_borradas;
  END IF;
  IF v_mem_total_antes - v_borradas <> (SELECT count(*) FROM public.empleados_negocios) THEN
    RAISE EXCEPTION 'ABORTADO: el total de membresías no cuadra tras eliminar %', v_borradas;
  END IF;

  -- Comprobaciones posteriores.
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en WHERE en.negocio_id = v_negocio_prueba;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba conserva % membresías', v_n;
  END IF;

  -- Las 2 cuentas tienen 0 membresías y no son autoras de nada fuera del
  -- negocio de prueba (productos.creado_por, registros_precio.cambiado_por).
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.user_id IN (v_admin_id, v_empleado_id);
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: las cuentas de prueba conservan % membresías', v_n;
  END IF;
  SELECT count(*) INTO v_n
    FROM public.productos pr
   WHERE pr.negocio_id <> v_negocio_prueba
     AND pr.creado_por IN (v_admin_id, v_empleado_id);
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: las cuentas de prueba aparecen como creado_por en % productos de otros negocios', v_n;
  END IF;
  SELECT count(*) INTO v_n
    FROM public.registros_precio rp
   WHERE rp.negocio_id <> v_negocio_prueba
     AND rp.cambiado_por IN (v_admin_id, v_empleado_id);
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: las cuentas de prueba aparecen como cambiado_por en % registros de otros negocios', v_n;
  END IF;

  IF (SELECT count(*) FROM public.productos pr WHERE pr.negocio_id = v_negocio_prueba) <> v_prod_antes
     OR (SELECT count(*) FROM public.categorias c WHERE c.negocio_id = v_negocio_prueba) <> v_cat_antes
     OR (SELECT count(*) FROM public.registros_precio rp WHERE rp.negocio_id = v_negocio_prueba) <> v_reg_antes THEN
    RAISE EXCEPTION 'ABORTADO: cambió el número de productos, categorías o registros de precio del negocio de prueba';
  END IF;

  IF (SELECT md5(coalesce(string_agg(to_jsonb(pr)::text, E'\n' ORDER BY pr.id), ''))
        FROM public.productos pr WHERE pr.negocio_id <> v_negocio_prueba) IS DISTINCT FROM v_otros_prod_antes
     OR (SELECT md5(coalesce(string_agg(to_jsonb(c)::text, E'\n' ORDER BY c.id), ''))
           FROM public.categorias c WHERE c.negocio_id <> v_negocio_prueba) IS DISTINCT FROM v_otros_cat_antes
     OR (SELECT md5(coalesce(string_agg(to_jsonb(rp)::text, E'\n' ORDER BY rp.id), ''))
           FROM public.registros_precio rp WHERE rp.negocio_id <> v_negocio_prueba) IS DISTINCT FROM v_otros_reg_antes
     OR (SELECT md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
           FROM public.empleados_negocios en WHERE en.negocio_id <> v_negocio_prueba) IS DISTINCT FROM v_otras_mem_antes
     OR (SELECT md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
           FROM public.negocios n) IS DISTINCT FROM v_negocios_antes THEN
    RAISE EXCEPTION 'ABORTADO: cambió algo fuera del negocio de prueba';
  END IF;

  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: cambiaron los pedidos durante la limpieza (total %)', v_pedidos_n;
  END IF;

  RAISE NOTICE 'OK: % productos desactivados, % membresías eliminadas; el negocio de prueba conserva sus categorías, productos e historial; nada más cambió', v_filas, v_borradas;
END
$limpiar$;

COMMIT;


-- =============================================================================
-- PARTE 2-bis (OPCIONAL, ALTERNATIVA a la Parte 2). Eliminar el negocio de
-- prueba si no tiene productos, categorías ni historial (ESCRIBE)
-- =============================================================================
-- Ejecutar SOLO si la consulta 1.b muestra 0 productos, 0 categorías y 0
-- registros_precio. Con la estrategia aprobada eso NO ocurre (quedan 3
-- productos, 1 categoría e historial inmutable), así que esta parte aborta con
-- un mensaje claro y el negocio se conserva desactivado y sin membresías (use
-- la Parte 2). Solo sería posible si nunca se crearon datos persistentes
-- (por ejemplo, si solo se ejecutaron las Partes B y C con ROLLBACK).
-- No deshabilita triggers. Mismas protecciones de UUID, exclusividad de
-- cuentas y pedidos que la Parte 2. Después, continuar con 3.a, el borrado
-- manual de las cuentas y 3.b.

BEGIN;

DO $eliminar$
DECLARE
  v_negocio_txt      text := '<UUID_NEGOCIO_PRUEBA_A>';
  v_admin_id         uuid := '<UUID_ADMIN_PRUEBA_A>'::uuid;
  v_admin_correo     text := lower(btrim('<CORREO_ADMIN_PRUEBA_A>'));
  v_empleado_id      uuid := '<UUID_EMPLEADO_PRUEBA_A>'::uuid;
  v_empleado_correo  text := lower(btrim('<CORREO_EMPLEADO_PRUEBA_A>'));
  c_pedidos_total    CONSTANT integer := 10;
  c_pedidos_hash     CONSTANT text    := 'eccb509162e2a886c6885b9c2467be45';
  v_cuentas          integer;
  v_id_cuenta        uuid;
  v_negocio_prueba   uuid;
  v_negocio_real     uuid;
  v_admin_original   uuid;
  v_n                integer;
  v_prod             integer;
  v_cat              integer;
  v_reg              integer;
  v_borradas         integer;
  v_pedidos_n        integer;
  v_pedidos_hash     text;
  v_otras_mem_antes  text;
  v_negocios_otros   text;
BEGIN
  IF v_negocio_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ABORTADO: el marcador del negocio de prueba no es un UUID (¿sigue sin reemplazar?)';
  END IF;
  v_negocio_prueba := v_negocio_txt::uuid;

  IF v_admin_id = v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: Administrador A y Empleado A deben ser cuentas distintas';
  END IF;

  SELECT count(*) INTO v_n
    FROM public.negocios n
   WHERE n.id = v_negocio_prueba AND n.nombre = 'ZZ Prueba A';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: no existe un negocio con ese id y el nombre ZZ Prueba A';
  END IF;

  SELECT count(DISTINCT p.negocio_id) INTO v_n FROM public.pedidos p;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: los pedidos deben pertenecer a exactamente 1 negocio y pertenecen a %', v_n;
  END IF;
  SELECT DISTINCT p.negocio_id INTO v_negocio_real FROM public.pedidos p;
  IF v_negocio_real = v_negocio_prueba THEN
    RAISE EXCEPTION 'ABORTADO: el marcador corresponde al negocio real; no se toca nada';
  END IF;

  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_real AND en.rol = 'administrador';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio real debe tener exactamente 1 administrador y tiene %', v_n;
  END IF;
  SELECT en.user_id INTO v_admin_original
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_real AND en.rol = 'administrador';
  IF v_admin_original IN (v_admin_id, v_empleado_id) THEN
    RAISE EXCEPTION 'ABORTADO: una cuenta de prueba coincide con el administrador original';
  END IF;

  SELECT count(*) INTO v_cuentas
    FROM auth.users u WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Administrador A y hay %', v_cuentas;
  END IF;
  SELECT u.id INTO v_id_cuenta
    FROM auth.users u WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_id_cuenta IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Administrador A no corresponde al UUID indicado';
  END IF;
  SELECT count(*) INTO v_cuentas
    FROM auth.users u WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Empleado A y hay %', v_cuentas;
  END IF;
  SELECT u.id INTO v_id_cuenta
    FROM auth.users u WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_id_cuenta IS DISTINCT FROM v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Empleado A no corresponde al UUID indicado';
  END IF;

  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.user_id IN (v_admin_id, v_empleado_id)
     AND en.negocio_id <> v_negocio_prueba;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: las cuentas de prueba tienen % membresías en otros negocios', v_n;
  END IF;
  SELECT count(*) INTO v_n
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_prueba
     AND en.user_id NOT IN (v_admin_id, v_empleado_id);
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba tiene % membresías de otras cuentas', v_n;
  END IF;

  -- El negocio solo se puede eliminar si no tiene datos del Catálogo.
  SELECT count(*) INTO v_prod FROM public.productos pr WHERE pr.negocio_id = v_negocio_prueba;
  SELECT count(*) INTO v_cat  FROM public.categorias c WHERE c.negocio_id = v_negocio_prueba;
  SELECT count(*) INTO v_reg  FROM public.registros_precio rp WHERE rp.negocio_id = v_negocio_prueba;
  IF v_prod <> 0 OR v_cat <> 0 OR v_reg <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba no puede eliminarse (% productos, % categorías, % registros de precio): el historial es inmutable y su clave foránea no tiene cascada. Se conserva desactivado y sin membresías; use la Parte 2.',
      v_prod, v_cat, v_reg;
  END IF;
  SELECT count(*) INTO v_n FROM public.pedidos p WHERE p.negocio_id = v_negocio_prueba;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba tiene % pedidos', v_n;
  END IF;

  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: los pedidos no coinciden con la línea base antes de eliminar (total %)', v_pedidos_n;
  END IF;

  SELECT md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), '')) INTO v_otras_mem_antes
    FROM public.empleados_negocios en WHERE en.negocio_id <> v_negocio_prueba;
  SELECT md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), '')) INTO v_negocios_otros
    FROM public.negocios n WHERE n.id <> v_negocio_prueba;

  DELETE FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_prueba
     AND en.user_id IN (v_admin_id, v_empleado_id);
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  IF v_borradas > 2 THEN
    RAISE EXCEPTION 'ABORTADO: se eliminaron % membresías (máximo 2)', v_borradas;
  END IF;

  DELETE FROM public.negocios n WHERE n.id = v_negocio_prueba AND n.nombre = 'ZZ Prueba A';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba eliminar 1 negocio y se eliminaron %', v_n;
  END IF;

  IF (SELECT md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
        FROM public.empleados_negocios en) IS DISTINCT FROM v_otras_mem_antes
     OR (SELECT md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
           FROM public.negocios n) IS DISTINCT FROM v_negocios_otros THEN
    RAISE EXCEPTION 'ABORTADO: cambió algo fuera del negocio de prueba';
  END IF;

  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: cambiaron los pedidos al eliminar (total %)', v_pedidos_n;
  END IF;

  RAISE NOTICE 'OK: % membresías y el negocio de prueba eliminados; nada más cambió', v_borradas;
END
$eliminar$;

COMMIT;


-- =============================================================================
-- PARTE 3.a. Verificación tras la Parte 2 (o 2-bis), ANTES de borrar las
-- cuentas (SOLO LECTURA, sin datos personales)
-- =============================================================================
-- Esperado: ok = true en todas las filas. Si todo está en true, se autoriza el
-- borrado manual de las 2 cuentas (Dashboard > Authentication > Users >
-- Delete user). Si se usó la Parte 2-bis, el negocio ya no existe: la fila 1
-- sigue siendo true (el id no es el real ni otro negocio) y las filas de
-- productos dan 0.

WITH m AS (
  SELECT '<UUID_NEGOCIO_PRUEBA_A>'::uuid  AS neg,
         '<UUID_ADMIN_PRUEBA_A>'::uuid    AS adm,
         '<UUID_EMPLEADO_PRUEBA_A>'::uuid AS emp
), r AS (
  SELECT count(DISTINCT p.negocio_id)  AS n,
         min(p.negocio_id::text)::uuid AS id
    FROM public.pedidos p
)
SELECT x.comprobacion, x.esperado, x.obtenido, (x.esperado = x.obtenido) AS ok
  FROM (
    SELECT 1 AS orden, 'el id es el negocio ZZ Prueba A o ya no existe (nunca el real ni otro)' AS comprobacion, 'true' AS esperado,
           (SELECT ((m.neg <> r.id)
                    AND NOT EXISTS (SELECT 1 FROM public.negocios n
                                     WHERE n.id = m.neg AND n.nombre <> 'ZZ Prueba A'))::text
              FROM m, r) AS obtenido
    UNION ALL
    SELECT 2, 'membresías del negocio de prueba', '0',
           (SELECT count(*)::text FROM public.empleados_negocios en, m WHERE en.negocio_id = m.neg)
    UNION ALL
    SELECT 3, 'membresías de las 2 cuentas de prueba (en cualquier negocio)', '0',
           (SELECT count(*)::text FROM public.empleados_negocios en, m WHERE en.user_id IN (m.adm, m.emp))
    UNION ALL
    SELECT 4, 'productos activos del negocio de prueba', '0',
           (SELECT count(*)::text FROM public.productos pr, m
             WHERE pr.negocio_id = m.neg AND pr.estado = 'activo')
    UNION ALL
    SELECT 5, 'cuentas de prueba como creado_por o cambiado_por en otros negocios', '0',
           ((SELECT count(*) FROM public.productos pr, m
              WHERE pr.negocio_id <> m.neg AND pr.creado_por IN (m.adm, m.emp))
          + (SELECT count(*) FROM public.registros_precio rp, m
              WHERE rp.negocio_id <> m.neg AND rp.cambiado_por IN (m.adm, m.emp)))::text
    UNION ALL
    SELECT 6, 'cuentas de prueba aún existentes (listas para borrar a mano)', '2',
           (SELECT count(*)::text FROM auth.users u, m WHERE u.id IN (m.adm, m.emp))
    UNION ALL
    SELECT 7, 'cuentas de prueba distintas entre sí y del administrador original', 'true',
           (SELECT ((m.adm <> m.emp)
                    AND NOT EXISTS (SELECT 1 FROM public.empleados_negocios en, r
                                     WHERE en.negocio_id = r.id AND en.rol = 'administrador'
                                       AND en.user_id IN (m.adm, m.emp)))::text
              FROM m, r)
    UNION ALL
    SELECT 8, 'membresías totales (solo el negocio real)', '1',
           (SELECT count(*)::text FROM public.empleados_negocios)
    UNION ALL
    SELECT 9, 'administradores (negocio real)', '1',
           (SELECT count(*)::text FROM public.empleados_negocios WHERE rol = 'administrador')
    UNION ALL
    SELECT 10, 'negocios con membresías y sin administrador', '0',
           (SELECT count(*)::text
              FROM (SELECT en.negocio_id
                      FROM public.empleados_negocios en
                     GROUP BY en.negocio_id
                    HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 0) s)
    UNION ALL
    SELECT 11, 'pedidos: total', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 12, 'pedidos: hash', 'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x
 ORDER BY x.orden;


-- =============================================================================
-- PASO MANUAL (fuera de SQL), solo si la Parte 3.a dio ok = true en todo:
-- eliminar las 2 cuentas de prueba en Supabase Dashboard > Authentication >
-- Users > Delete user. Su cambiado_por y creado_por quedan sin cuenta
-- ("Usuario no disponible" en la interfaz). Borrar también la contraseña
-- guardada en el gestor de contraseñas.
-- =============================================================================


-- =============================================================================
-- PARTE 3.b. Verificación final, SOLO después de borrar las cuentas
-- (SOLO LECTURA, sin datos personales)
-- =============================================================================
-- Esperado: ok = true en todas las filas.

WITH m AS (
  SELECT '<UUID_NEGOCIO_PRUEBA_A>'::uuid  AS neg,
         '<UUID_ADMIN_PRUEBA_A>'::uuid    AS adm,
         '<UUID_EMPLEADO_PRUEBA_A>'::uuid AS emp
), r AS (
  SELECT count(DISTINCT p.negocio_id)  AS n,
         min(p.negocio_id::text)::uuid AS id
    FROM public.pedidos p
)
SELECT x.comprobacion, x.esperado, x.obtenido, (x.esperado = x.obtenido) AS ok
  FROM (
    SELECT 1 AS orden, 'el id es el negocio ZZ Prueba A o ya no existe (nunca el real ni otro)' AS comprobacion, 'true' AS esperado,
           (SELECT ((m.neg <> r.id)
                    AND NOT EXISTS (SELECT 1 FROM public.negocios n
                                     WHERE n.id = m.neg AND n.nombre <> 'ZZ Prueba A'))::text
              FROM m, r) AS obtenido
    UNION ALL
    SELECT 2, 'cuentas de prueba restantes en auth.users con esos UUID', '0',
           (SELECT count(*)::text FROM auth.users u, m WHERE u.id IN (m.adm, m.emp))
    UNION ALL
    SELECT 3, 'membresías del negocio de prueba', '0',
           (SELECT count(*)::text FROM public.empleados_negocios en, m WHERE en.negocio_id = m.neg)
    UNION ALL
    SELECT 4, 'membresías totales (solo el negocio real)', '1',
           (SELECT count(*)::text FROM public.empleados_negocios)
    UNION ALL
    SELECT 5, 'negocio real con 1 membresía de administrador', '1',
           (SELECT count(*)::text FROM public.empleados_negocios en, r
             WHERE en.negocio_id = r.id AND en.rol = 'administrador')
    UNION ALL
    SELECT 6, 'negocios con membresías y sin administrador', '0',
           (SELECT count(*)::text
              FROM (SELECT en.negocio_id
                      FROM public.empleados_negocios en
                     GROUP BY en.negocio_id
                    HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 0) s)
    UNION ALL
    SELECT 7, 'pedidos: total', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 8, 'pedidos: hash', 'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x
 ORDER BY x.orden;

-- Informativo (no es una comprobación): el negocio de prueba se conserva
-- (1 fila, sin membresías, con productos inactivos e historial) salvo que se
-- haya usado la Parte 2-bis (0 filas).
SELECT count(*) AS negocios_zz_prueba_a_restantes
  FROM public.negocios n
 WHERE n.nombre = 'ZZ Prueba A';
