-- =============================================================================
-- Tarea 4.5, paso (7): crear el negocio de prueba "ZZ Prueba A" y sus dos
-- membresías (Administrador A y Empleado A)
-- Spec: catalogo-de-productos (design.md, "Verificación real del aislamiento")
-- =============================================================================
--
-- NO EJECUTAR sin autorización expresa de la usuaria.
-- Ejecutar SOLO en el SQL Editor de Supabase, con rol propietario.
-- NUNCA desde el navegador. Ningún código del frontend invoca este archivo.
-- Este archivo no se ha ejecutado contra ninguna base de datos.
--
-- ADVERTENCIA (datos personales): los resultados de la Parte 1 muestran
-- correos e identificadores. No compartirlos fuera del SQL Editor (ni en
-- capturas, chats ni el repositorio). Este archivo es una PLANTILLA: solo
-- contiene marcadores; los valores reales NO se guardan en el repositorio.
-- Marcadores (se reemplazan, con sus comillas simples ya escritas, solo en la
-- copia que se pega en el SQL Editor):
--     <UUID_ADMIN_PRUEBA_A>      auth.users.id de la cuenta Administrador A
--     <CORREO_ADMIN_PRUEBA_A>    correo de esa misma cuenta
--     <UUID_EMPLEADO_PRUEBA_A>   auth.users.id de la cuenta Empleado A
--     <CORREO_EMPLEADO_PRUEBA_A> correo de esa misma cuenta
--
-- ASIGNACIÓN DE LA PRUEBA
--   Negocio A = negocio de prueba NUEVO "ZZ Prueba A" (lo crea la Parte 2) con
--               Administrador A y Empleado A (2 cuentas de prueba nuevas).
--   Negocio B = el negocio REAL, con su administrador real como
--               "Administrador B". Este archivo NO toca ese negocio ni su
--               membresía. Participa solo en (a) la Parte B de
--               006_verificacion_posterior.sql, cuyas escrituras se descartan
--               con ROLLBACK, (b) lecturas que deben devolver 0 filas del
--               negocio A y (c) intentos de escritura sobre recursos de A que
--               deben fallar sin escribir nada. Nunca se crean datos
--               confirmados en el negocio real.
--   Las secuencias (identidad "secuencia" de registros_precio) avanzan aunque
--   haya ROLLBACK: quedan huecos inocuos. La Parte B no llama a funciones de
--   Pedidos, así que ultimo_folio y los pedidos no cambian; la Parte C de
--   006_verificacion_posterior.sql y la Parte 3 de este archivo comprueban el
--   conteo y el hash de pedidos.
--
-- PASO 0 (manual, fuera de SQL): crear las dos cuentas de prueba en Supabase
--   Dashboard > Authentication > Add user:
--     - correo de prueba que la usuaria controle (por ejemplo, un alias con
--       "+prueba-a" en una cuenta propia; uno distinto para cada cuenta);
--     - contraseña fuerte y única, guardada FUERA del repositorio (gestor de
--       contraseñas); nunca en archivos, chats ni capturas;
--     - marcar "Auto Confirm User".
--
-- PROCEDIMIENTO
--   1. Paso 0.
--   2. Ejecutar la Parte 1 (solo lectura) consulta por consulta y copiar los
--      dos UUID. Esperado: cada correo con 1 cuenta, confirmada y sin
--      membresía; ningún negocio "ZZ Prueba A".
--   3. Reemplazar los cuatro marcadores en la Parte 2 y ejecutarla COMPLETA,
--      desde BEGIN; hasta COMMIT; (en una sola ejecución). Si algo falla, la
--      transacción se revierte y no cambia nada. Si el editor queda en una
--      transacción abortada, ejecutar:  ROLLBACK;
--   4. Ejecutar la Parte 3 (solo lectura). Esperado: ok = true en todas las
--      filas.
--   5. Los Administradores de prueba reciben su rol en la misma transacción
--      (INSERT con rol 'administrador'); es el equivalente, para una cuenta
--      nueva, del procedimiento de la tarea 1.6 (supabase/admin/
--      asignar_primer_administrador.sql), autorizado en este mismo paso.
--
-- La Parte 2 solo escribe: 1 fila en negocios y 2 filas en empleados_negocios.
-- El id del negocio de prueba se obtiene con la última consulta de la Parte 3
-- (3.b); se usa como marcador <UUID_NEGOCIO_PRUEBA_A> en 4_5_limpieza.sql.
-- Los productos, la categoría y el historial de prueba NO se crean aquí: los
-- crea el Administrador A por las funciones reales (ver 4_5_pruebas_rest.md y
-- 4_6_concurrencia.md). Con la estrategia aprobada quedan de forma persistente
-- en el negocio de prueba 3 productos (inactivos tras la limpieza), 1
-- categoría y su historial inmutable de precios. Ver 4_5_limpieza.sql.
-- =============================================================================


-- =============================================================================
-- PARTE 1. Verificación previa (SOLO LECTURA)
-- =============================================================================

-- 1.a Cuenta Administrador A. Esperado: cuentas_con_ese_correo = 1,
--     correo_confirmado = true, membresias_de_la_cuenta = 0.
SELECT u.id                               AS user_id,
       u.email,
       (u.email_confirmed_at IS NOT NULL) AS correo_confirmado,
       (SELECT count(*)
          FROM auth.users u2
         WHERE lower(btrim(u2.email)) = lower(btrim('<CORREO_ADMIN_PRUEBA_A>')))
                                          AS cuentas_con_ese_correo,
       (SELECT count(*)
          FROM public.empleados_negocios en
         WHERE en.user_id = u.id)         AS membresias_de_la_cuenta
  FROM auth.users u
 WHERE lower(btrim(u.email)) = lower(btrim('<CORREO_ADMIN_PRUEBA_A>'));

-- 1.b Cuenta Empleado A. Mismo resultado esperado que 1.a.
SELECT u.id                               AS user_id,
       u.email,
       (u.email_confirmed_at IS NOT NULL) AS correo_confirmado,
       (SELECT count(*)
          FROM auth.users u2
         WHERE lower(btrim(u2.email)) = lower(btrim('<CORREO_EMPLEADO_PRUEBA_A>')))
                                          AS cuentas_con_ese_correo,
       (SELECT count(*)
          FROM public.empleados_negocios en
         WHERE en.user_id = u.id)         AS membresias_de_la_cuenta
  FROM auth.users u
 WHERE lower(btrim(u.email)) = lower(btrim('<CORREO_EMPLEADO_PRUEBA_A>'));

-- 1.c No existe ya un negocio "ZZ Prueba A" (esperado: 0).
SELECT count(*) AS negocios_zz_prueba_a
  FROM public.negocios n
 WHERE n.nombre = 'ZZ Prueba A';

-- 1.d Estado actual, solo conteos (esperado antes de crear: 1 negocio,
--     1 membresía, 1 administrador).
SELECT (SELECT count(*) FROM public.negocios)                                  AS negocios,
       (SELECT count(*) FROM public.empleados_negocios)                        AS membresias,
       (SELECT count(*) FROM public.empleados_negocios WHERE rol = 'administrador') AS administradores;


-- =============================================================================
-- PARTE 2. Crear el negocio de prueba y las dos membresías (ESCRIBE)
-- =============================================================================
-- Reemplazar los cuatro marcadores y ejecutar COMPLETA, desde BEGIN; hasta
-- COMMIT;. Aborta (y revierte) si:
--   - cada correo no corresponde a exactamente 1 cuenta confirmada con el UUID
--     indicado, o los dos UUID coinciden;
--   - alguna de las dos cuentas ya tiene membresía;
--   - ya existe un negocio "ZZ Prueba A";
--   - el estado inicial no es exactamente 1 negocio, 1 membresía (de rol
--     administrador) y 10 pedidos con el hash de la línea base;
--   - los pedidos (conteo o hash) difieren tras los INSERT;
--   - no se inserta exactamente 1 negocio y 2 membresías;
--   - cambia algo de los negocios o de las membresías que ya existían (el
--     negocio real, su folio y su membresía);
--   - el negocio de prueba no queda con exactamente 1 administrador y
--     1 empleado.
-- Los mensajes no incluyen datos personales.

BEGIN;

DO $crear$
DECLARE
  v_admin_id        uuid := '<UUID_ADMIN_PRUEBA_A>'::uuid;
  v_admin_correo    text := lower(btrim('<CORREO_ADMIN_PRUEBA_A>'));
  v_empleado_id     uuid := '<UUID_EMPLEADO_PRUEBA_A>'::uuid;
  v_empleado_correo text := lower(btrim('<CORREO_EMPLEADO_PRUEBA_A>'));
  v_cuentas         integer;
  v_id_cuenta       uuid;
  v_confirmada      boolean;
  v_previas         integer;
  v_existente       integer;
  v_negocios_antes  integer;
  v_membresias_antes integer;
  v_hash_neg_antes  text;
  v_hash_mem_antes  text;
  v_negocio_id      uuid;
  v_filas           integer;
  v_admins          integer;
  v_empleados       integer;
  v_negocios_desp   integer;
  v_membresias_desp integer;
  v_hash_neg_desp   text;
  v_hash_mem_desp   text;
  -- Estado exacto esperado del sistema antes de crear nada.
  c_pedidos_total   CONSTANT integer := 10;
  c_pedidos_hash    CONSTANT text    := 'eccb509162e2a886c6885b9c2467be45';
  v_pedidos_n       integer;
  v_pedidos_hash    text;
  v_admins_previos  integer;
BEGIN
  -- Los dos identificadores deben ser distintos.
  IF v_admin_id = v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: Administrador A y Empleado A deben ser cuentas distintas';
  END IF;

  -- Estado inicial exacto: 1 negocio, 1 membresía total y que sea de
  -- administrador, y los 10 pedidos de la línea base con su hash.
  SELECT count(*) INTO v_negocios_antes FROM public.negocios;
  IF v_negocios_antes <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba exactamente 1 negocio antes de crear y hay %', v_negocios_antes;
  END IF;
  SELECT count(*), count(*) FILTER (WHERE en.rol = 'administrador')
    INTO v_membresias_antes, v_admins_previos
    FROM public.empleados_negocios en;
  IF v_membresias_antes <> 1 OR v_admins_previos <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba exactamente 1 membresía y que fuera de administrador (membresías %, administradores %)',
      v_membresias_antes, v_admins_previos;
  END IF;
  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: los pedidos no coinciden con la línea base antes de crear (total %, se esperaban %)',
      v_pedidos_n, c_pedidos_total;
  END IF;

  -- Correo <-> UUID del Administrador A.
  SELECT count(*) INTO v_cuentas
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Administrador A y hay %', v_cuentas;
  END IF;
  SELECT u.id, (u.email_confirmed_at IS NOT NULL)
    INTO v_id_cuenta, v_confirmada
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_admin_correo;
  IF v_id_cuenta IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Administrador A no corresponde al UUID indicado';
  END IF;
  IF NOT v_confirmada THEN
    RAISE EXCEPTION 'ABORTADO: la cuenta del Administrador A no tiene el correo confirmado';
  END IF;

  -- Correo <-> UUID del Empleado A.
  SELECT count(*) INTO v_cuentas
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta para el Empleado A y hay %', v_cuentas;
  END IF;
  SELECT u.id, (u.email_confirmed_at IS NOT NULL)
    INTO v_id_cuenta, v_confirmada
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_empleado_correo;
  IF v_id_cuenta IS DISTINCT FROM v_empleado_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo del Empleado A no corresponde al UUID indicado';
  END IF;
  IF NOT v_confirmada THEN
    RAISE EXCEPTION 'ABORTADO: la cuenta del Empleado A no tiene el correo confirmado';
  END IF;

  -- Ninguna de las dos cuentas tiene membresía previa.
  SELECT count(*) INTO v_previas
    FROM public.empleados_negocios en
   WHERE en.user_id IN (v_admin_id, v_empleado_id);
  IF v_previas <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: alguna de las cuentas de prueba ya tiene membresía (%)', v_previas;
  END IF;

  -- No existe ya un negocio "ZZ Prueba A".
  SELECT count(*) INTO v_existente
    FROM public.negocios n
   WHERE n.nombre = 'ZZ Prueba A';
  IF v_existente <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: ya existe un negocio llamado ZZ Prueba A (%)', v_existente;
  END IF;

  -- Estado previo de lo que NO se debe tocar (negocios y membresías existentes).
  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
    INTO v_negocios_antes, v_hash_neg_antes
    FROM public.negocios n;
  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
    INTO v_membresias_antes, v_hash_mem_antes
    FROM public.empleados_negocios en;

  -- Negocio de prueba (columnas de 001: id y creado_en con valor por defecto;
  -- ultimo_folio arranca en 0).
  INSERT INTO public.negocios (nombre)
  VALUES ('ZZ Prueba A')
  RETURNING id INTO v_negocio_id;
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  IF v_filas <> 1 OR v_negocio_id IS NULL THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba insertar 1 negocio y se insertaron %', v_filas;
  END IF;

  -- Membresías: Administrador A (administrador) y Empleado A (empleado).
  INSERT INTO public.empleados_negocios (user_id, negocio_id, rol)
  VALUES (v_admin_id,    v_negocio_id, 'administrador'),
         (v_empleado_id, v_negocio_id, 'empleado');
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  IF v_filas <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba insertar 2 membresías y se insertaron %', v_filas;
  END IF;

  -- Comprobaciones posteriores.
  SELECT count(*) FILTER (WHERE en.rol = 'administrador'),
         count(*) FILTER (WHERE en.rol = 'empleado')
    INTO v_admins, v_empleados
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_id;
  IF v_admins <> 1 OR v_empleados <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: el negocio de prueba debe tener 1 administrador y 1 empleado (hay % y %)',
      v_admins, v_empleados;
  END IF;

  SELECT count(*) INTO v_negocios_desp FROM public.negocios;
  SELECT count(*) INTO v_membresias_desp FROM public.empleados_negocios;
  IF v_negocios_desp <> v_negocios_antes + 1 OR v_membresias_desp <> v_membresias_antes + 2 THEN
    RAISE EXCEPTION 'ABORTADO: conteos inesperados (negocios % -> %, membresías % -> %)',
      v_negocios_antes, v_negocios_desp, v_membresias_antes, v_membresias_desp;
  END IF;

  -- Lo que ya existía no cambió (negocio real, su folio y su membresía).
  SELECT md5(coalesce(string_agg(to_jsonb(n)::text, E'\n' ORDER BY n.id), ''))
    INTO v_hash_neg_desp
    FROM public.negocios n
   WHERE n.id <> v_negocio_id;
  SELECT md5(coalesce(string_agg(to_jsonb(en)::text, E'\n' ORDER BY en.id), ''))
    INTO v_hash_mem_desp
    FROM public.empleados_negocios en
   WHERE en.negocio_id <> v_negocio_id;
  IF v_hash_neg_desp IS DISTINCT FROM v_hash_neg_antes
     OR v_hash_mem_desp IS DISTINCT FROM v_hash_mem_antes THEN
    RAISE EXCEPTION 'ABORTADO: cambió algo de los negocios o membresías que ya existían';
  END IF;

  -- Los pedidos siguen exactamente igual (conteo y hash); si no, se aborta
  -- y se revierte toda la transacción.
  SELECT count(*),
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
    INTO v_pedidos_n, v_pedidos_hash
    FROM public.pedidos p;
  IF v_pedidos_n <> c_pedidos_total OR v_pedidos_hash IS DISTINCT FROM c_pedidos_hash THEN
    RAISE EXCEPTION 'ABORTADO: cambiaron los pedidos tras crear (total %, se esperaban %)',
      v_pedidos_n, c_pedidos_total;
  END IF;

  RAISE NOTICE 'OK: 1 negocio de prueba y 2 membresías creados (1 administrador, 1 empleado); negocios existentes y sus membresías intactos';
END
$crear$;

COMMIT;


-- =============================================================================
-- PARTE 3. Verificación posterior (SOLO LECTURA, sin datos personales)
-- =============================================================================
-- 3.a Esperado: ok = true en todas las filas. Los valores "esperado" suponen que
-- antes de este paso existía 1 negocio con 1 membresía administradora (estado
-- registrado en la tarea 4.3) y los 10 pedidos de la línea base B1.

SELECT x.comprobacion, x.esperado, x.obtenido, (x.esperado = x.obtenido) AS ok
  FROM (
    SELECT 1 AS orden, 'negocios' AS comprobacion, '2' AS esperado,
           (SELECT count(*)::text FROM public.negocios) AS obtenido
    UNION ALL
    SELECT 2, 'membresías', '3',
           (SELECT count(*)::text FROM public.empleados_negocios)
    UNION ALL
    SELECT 3, 'administradores', '2',
           (SELECT count(*)::text FROM public.empleados_negocios WHERE rol = 'administrador')
    UNION ALL
    SELECT 4, 'negocios con exactamente 1 administrador', '2',
           (SELECT count(*)::text
              FROM (SELECT en.negocio_id
                      FROM public.empleados_negocios en
                     GROUP BY en.negocio_id
                    HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 1) s)
    UNION ALL
    SELECT 5, 'negocios con membresías y sin administrador', '0',
           (SELECT count(*)::text
              FROM (SELECT en.negocio_id
                      FROM public.empleados_negocios en
                     GROUP BY en.negocio_id
                    HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 0) s)
    UNION ALL
    SELECT 6, 'negocios llamados ZZ Prueba A', '1',
           (SELECT count(*)::text FROM public.negocios WHERE nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 7, 'membresías del negocio ZZ Prueba A', '2',
           (SELECT count(*)::text
              FROM public.empleados_negocios en
              JOIN public.negocios n ON n.id = en.negocio_id
             WHERE n.nombre = 'ZZ Prueba A')
    UNION ALL
    SELECT 8, 'pedidos: total', '10',
           (SELECT count(*)::text FROM public.pedidos)
    UNION ALL
    SELECT 9, 'pedidos: hash', 'eccb509162e2a886c6885b9c2467be45',
           (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), ''))
              FROM public.pedidos p)
  ) AS x
 ORDER BY x.orden;

-- 3.b Id del negocio de prueba, para copiarlo al marcador <UUID_NEGOCIO_PRUEBA_A>
--     de 4_5_limpieza.sql y de las pruebas (<ID_NEGOCIO_A>). Esperado: 1 fila.
--     No guardarlo en el repositorio, capturas ni chats.
SELECT n.id AS id_negocio_prueba_a
  FROM public.negocios n
 WHERE n.nombre = 'ZZ Prueba A';
