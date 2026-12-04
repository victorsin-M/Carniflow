-- =============================================================================
-- Asignar el primer Administrador de un Negocio (y procedimiento inverso)
-- Spec: catalogo-de-productos, tarea 1.6 (Requisitos 1.2, 1.3, 18.4, 18.5)
-- =============================================================================
--
-- NO EJECUTAR sin autorización expresa de la usuaria.
-- Ejecutar SOLO en el SQL Editor de Supabase, con rol propietario.
-- NUNCA desde el navegador. Ningún código del frontend invoca este archivo.
--
-- ADVERTENCIA: los resultados de la Parte 1 y de la Parte 3 contienen datos
-- personales (correos, identificadores). No compartirlos fuera del SQL Editor
-- (ni en capturas, chats ni el repositorio).
--
-- Este archivo es una PLANTILLA: no contiene valores reales. Antes de ejecutar
-- las Partes 2 y 4, reemplazar los tres marcadores obligatorios, que deben
-- corresponder a la MISMA persona y al MISMO negocio (se comprueban entre sí):
--     <UUID_USUARIO>         auth.users.id de la cuenta a promover
--     <CORREO_DEL_USUARIO>   correo (auth.users.email) de esa misma cuenta
--     <UUID_NEGOCIO>         id del Negocio de la membresía
-- Los datos reales NO se guardan en el repositorio.
--
-- PROCEDIMIENTO:
--   1. Ejecutar la Parte 1 (solo lectura) y confirmar la cuenta y el negocio.
--   2. Copiar los tres valores (user_id, email, negocio_id) de la Parte 1.
--   3. Reemplazar los marcadores en la Parte 2 y ejecutarla COMPLETA, desde
--      BEGIN; hasta COMMIT; (en una sola ejecución).
--   4. Ejecutar la Parte 3 (solo lectura) y comparar con lo esperado.
--   Si algo falla, la transacción se revierte y no cambia nada. Si el editor
--   queda en una transacción abortada, ejecutar:  ROLLBACK;
--
-- Posición en el procedimiento de integración (design.md, tasks.md 4.2 a 4.8):
--   (1) diagnósticos previos; (2) aplicar 006; (3) verificación de solo lectura
--   (Parte A); (4) aplicar 007; (5) verificación de solo lectura;
--   (6) ESTE ARCHIVO: asignación autorizada del primer administrador;
--   (7) creación autorizada de usuarios y negocios de prueba; (8) pruebas de
--   comportamiento (Parte B), aislamiento y concurrencia; (9) regresión de
--   Pedidos; (10) validación manual del Catálogo.
-- Requiere 006 aplicada (la columna rol no existe antes). Los administradores
-- de prueba del paso (7) se asignan con este mismo procedimiento, autorizado
-- aparte.
--
-- Orden de uso: Parte 1 (diagnóstico) -> Parte 2 (asignar) -> Parte 3
-- (verificar). La Parte 4 solo se usa para revertir.
-- Cada parte se ejecuta por separado. Solo las Partes 2 y 4 escriben datos, y
-- solo cambian la columna `rol` de una única membresía.
-- =============================================================================


-- =============================================================================
-- PARTE 1. Identificación inequívoca (SOLO LECTURA)
-- =============================================================================

-- 1.0 TODAS las membresías (esperado en este proyecto: 1 fila). Muestra el
--     user_id, el correo (y si está confirmado), el negocio y el rol actual.
SELECT en.id                              AS membresia_id,
       en.user_id,
       u.email,
       (u.email_confirmed_at IS NOT NULL) AS correo_confirmado,
       en.negocio_id,
       n.nombre                           AS negocio,
       en.rol,
       en.creado_en
  FROM public.empleados_negocios en
  LEFT JOIN auth.users u      ON u.id = en.user_id
  LEFT JOIN public.negocios n ON n.id = en.negocio_id
 ORDER BY en.creado_en, en.id;

-- 1.a Por correo (sin distinguir mayúsculas ni espacios en los extremos).
--     Debe devolver exactamente 1 fila y cuentas_con_ese_correo = 1.
--     Comprobar que user_id y negocio_id coinciden con <UUID_USUARIO> y
--     <UUID_NEGOCIO>.
SELECT en.id          AS membresia_id,
       en.user_id,
       u.email,
       en.negocio_id,
       n.nombre       AS negocio,
       en.rol         AS rol_actual,
       (SELECT count(*)
          FROM auth.users u2
         WHERE lower(btrim(u2.email)) = lower(btrim('<CORREO_DEL_USUARIO>')))
                      AS cuentas_con_ese_correo
  FROM public.empleados_negocios en
  JOIN auth.users u         ON u.id = en.user_id
  JOIN public.negocios n    ON n.id = en.negocio_id
 WHERE lower(btrim(u.email)) = lower(btrim('<CORREO_DEL_USUARIO>'));

-- 1.b Administradores del negocio (puede devolver 0 filas antes de asignar).
SELECT en.id AS membresia_id,
       en.user_id,
       u.email,
       en.negocio_id
  FROM public.empleados_negocios en
  LEFT JOIN auth.users u ON u.id = en.user_id
 WHERE en.negocio_id = '<UUID_NEGOCIO>'::uuid
   AND en.rol = 'administrador'
 ORDER BY en.id;

-- 1.c Negocios con membresías y ningún Administrador (condición de despliegue
--     18.4). Debe quedar vacía antes de desplegar el Catálogo.
SELECT n.id     AS negocio_id,
       n.nombre AS negocio,
       count(*) AS membresias
  FROM public.negocios n
  JOIN public.empleados_negocios en ON en.negocio_id = n.id
 GROUP BY n.id, n.nombre
HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 0
 ORDER BY n.nombre;


-- =============================================================================
-- PARTE 2. Asignar el rol 'administrador' (ESCRIBE: una sola membresía)
-- =============================================================================
-- Reemplazar <UUID_USUARIO>, <CORREO_DEL_USUARIO> y <UUID_NEGOCIO>.
-- Ejecutar COMPLETA, desde BEGIN; hasta COMMIT;.
-- Cambia SOLO la columna `rol` de la membresía. Aborta (y revierte) si:
--   - el correo no corresponde a exactamente 1 cuenta, o su id no es
--     <UUID_USUARIO>;
--   - no existe la membresía de ese usuario en ese negocio;
--   - el rol actual ya es 'administrador' (nada que hacer) o no es 'empleado';
--   - no se afecta exactamente 1 fila;
--   - tras el cambio el negocio no tiene exactamente 1 administrador.

BEGIN;

DO $asignar$
DECLARE
  v_user_id      uuid := '<UUID_USUARIO>'::uuid;
  v_negocio_id   uuid := '<UUID_NEGOCIO>'::uuid;
  v_correo       text := lower(btrim('<CORREO_DEL_USUARIO>'));
  v_cuentas      integer;
  v_id_cuenta    uuid;
  v_membresia_id uuid;
  v_rol_actual   text;
  v_filas        integer;
  v_admins       integer;
BEGIN
  SELECT count(*)
    INTO v_cuentas
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_correo;

  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta con ese correo y hay %', v_cuentas;
  END IF;

  SELECT u.id
    INTO v_id_cuenta
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_correo;

  IF v_id_cuenta IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo no corresponde al UUID de usuario indicado';
  END IF;

  SELECT en.id, en.rol
    INTO v_membresia_id, v_rol_actual
    FROM public.empleados_negocios en
   WHERE en.user_id    = v_user_id
     AND en.negocio_id = v_negocio_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ABORTADO: el usuario no tiene membresía en el negocio indicado';
  END IF;

  IF v_rol_actual = 'administrador' THEN
    RAISE EXCEPTION 'ABORTADO: la membresía ya tiene el rol administrador; no hay nada que hacer';
  END IF;

  IF v_rol_actual IS DISTINCT FROM 'empleado' THEN
    RAISE EXCEPTION 'ABORTADO: el rol actual no es empleado (es %)', coalesce(v_rol_actual, 'NULL');
  END IF;

  UPDATE public.empleados_negocios
     SET rol = 'administrador'
   WHERE id = v_membresia_id;

  GET DIAGNOSTICS v_filas = ROW_COUNT;

  IF v_filas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba afectar 1 fila y se afectaron %', v_filas;
  END IF;

  SELECT count(*)
    INTO v_admins
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_id
     AND en.rol = 'administrador';

  IF v_admins <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 administrador en el negocio y hay %', v_admins;
  END IF;

  RAISE NOTICE 'OK: 1 membresía cambiada de empleado a administrador; administradores del negocio: %', v_admins;
END
$asignar$;

COMMIT;


-- =============================================================================
-- PARTE 3. Verificación posterior (SOLO LECTURA)
-- =============================================================================

-- 3.a La membresía con rol administrador (esperado: 1 fila para el negocio).
SELECT en.id AS membresia_id,
       en.user_id,
       u.email,
       en.negocio_id,
       n.nombre AS negocio,
       en.rol
  FROM public.empleados_negocios en
  LEFT JOIN auth.users u      ON u.id = en.user_id
  LEFT JOIN public.negocios n ON n.id = en.negocio_id
 WHERE en.rol = 'administrador'
 ORDER BY en.id;

-- 3.b Conteo de administradores del negocio (esperado: 1; tras la Parte 4: 0).
SELECT count(*) AS administradores
  FROM public.empleados_negocios en
 WHERE en.negocio_id = '<UUID_NEGOCIO>'::uuid
   AND en.rol = 'administrador';

-- 3.c Negocios con membresías y sin Administrador (esperado: 0 filas tras
--     asignar; condición de despliegue 18.4).
SELECT n.id AS negocio_id, n.nombre AS negocio
  FROM public.negocios n
  JOIN public.empleados_negocios en ON en.negocio_id = n.id
 GROUP BY n.id, n.nombre
HAVING count(*) FILTER (WHERE en.rol = 'administrador') = 0;

-- 3.d Nada más cambió. Total de membresías (esperado: 1).
SELECT count(*) AS membresias_totales
  FROM public.empleados_negocios;

-- 3.e Pedidos intactos (esperado: total = 10 y
--     hash = eccb509162e2a886c6885b9c2467be45).
SELECT count(*) AS total,
       md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS hash
  FROM public.pedidos p;


-- =============================================================================
-- PARTE 4. Procedimiento inverso: volver a 'empleado' (ESCRIBE: una membresía)
-- =============================================================================
-- Mismos tres marcadores y comprobaciones que la Parte 2. Solo procede si el
-- rol actual es 'administrador'. Ejecutar COMPLETA, desde BEGIN; hasta COMMIT;.
-- ADVERTENCIA: si es el único administrador, el negocio queda SIN
-- administrador, lo que bloquea el despliegue del Catálogo (Requisito 18.4).
-- Ejecutar después la Parte 3 (administradores esperado: 0 en este caso).

BEGIN;

DO $revertir$
DECLARE
  v_user_id      uuid := '<UUID_USUARIO>'::uuid;
  v_negocio_id   uuid := '<UUID_NEGOCIO>'::uuid;
  v_correo       text := lower(btrim('<CORREO_DEL_USUARIO>'));
  v_cuentas      integer;
  v_id_cuenta    uuid;
  v_membresia_id uuid;
  v_rol_actual   text;
  v_filas        integer;
  v_admins       integer;
BEGIN
  SELECT count(*)
    INTO v_cuentas
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_correo;

  IF v_cuentas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba 1 cuenta con ese correo y hay %', v_cuentas;
  END IF;

  SELECT u.id
    INTO v_id_cuenta
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_correo;

  IF v_id_cuenta IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'ABORTADO: el correo no corresponde al UUID de usuario indicado';
  END IF;

  SELECT en.id, en.rol
    INTO v_membresia_id, v_rol_actual
    FROM public.empleados_negocios en
   WHERE en.user_id    = v_user_id
     AND en.negocio_id = v_negocio_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ABORTADO: el usuario no tiene membresía en el negocio indicado';
  END IF;

  IF v_rol_actual IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'ABORTADO: el rol actual no es administrador (es %); nada que revertir', coalesce(v_rol_actual, 'NULL');
  END IF;

  UPDATE public.empleados_negocios
     SET rol = 'empleado'
   WHERE id = v_membresia_id;

  GET DIAGNOSTICS v_filas = ROW_COUNT;

  IF v_filas <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: se esperaba afectar 1 fila y se afectaron %', v_filas;
  END IF;

  SELECT count(*)
    INTO v_admins
    FROM public.empleados_negocios en
   WHERE en.negocio_id = v_negocio_id
     AND en.rol = 'administrador';

  RAISE NOTICE 'OK: 1 membresía revertida a empleado; administradores restantes del negocio: %', v_admins;
  IF v_admins = 0 THEN
    RAISE NOTICE 'AVISO: el negocio quedó sin administrador (bloquea el despliegue, Requisito 18.4)';
  END IF;
END
$revertir$;

COMMIT;
