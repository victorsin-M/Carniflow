-- =============================================================================
-- Tarea 4.4: revisión de las 13 funciones SECURITY DEFINER (SOLO LECTURA)
--
-- NO EJECUTAR sin autorización expresa de la usuaria. Este archivo no se ha
-- ejecutado contra ninguna base de datos.
--
-- Es UNA sola sentencia SELECT (con WITH). Muestra una fila por función, con
-- las columnas:
--   funcion | usa_auth_uid | recibe_negocio_o_rol | esperado_recibe_negocio_o_rol
--   | deriva_negocio_de_membresia | md5_definicion | ok
-- Esperado: ok = true en las 13 filas.
--
-- No escribe nada, no cambia la configuración de la sesión y no muestra datos
-- personales: solo nombres de funciones, booleanos y hashes.
--
-- Qué comprueba (lectura del catálogo, sobre el texto de cada función):
--   usa_auth_uid                   el cuerpo contiene auth.uid() (la identidad
--                                  sale de la sesión, no de un parámetro).
--   recibe_negocio_o_rol           algún PARÁMETRO DE ENTRADA tiene un nombre que
--                                  contiene "negocio" o "rol".
--   esperado_recibe_negocio_o_rol  true solo para crear_pedido, que recibe
--                                  p_negocio_id y verifica la membresía del
--                                  usuario en ese negocio (002, líneas 63 a 67).
--                                  false para las demás: ninguna acepta negocio
--                                  ni rol del cliente.
--   deriva_negocio_de_membresia    el cuerpo contiene empleados_negocios o llama
--                                  a negocio_del_empleado.
--   md5_definicion                 md5 de pg_get_functiondef(oid): registra la
--                                  versión revisada y permite detectar cambios
--                                  futuros comparando con este resultado.
--   ok                             la función existe, usa_auth_uid y
--                                  deriva_negocio_de_membresia son true, y
--                                  recibe_negocio_o_rol coincide con el esperado.
--
-- Límites de esta consulta: es una comprobación de texto. No ve el flujo real
-- (por ejemplo, un auth.uid() dentro de un comentario contaría como uso). El
-- comportamiento real (aislamiento entre negocios, CF102, CF103, CF104,
-- escrituras directas rechazadas) se verifica con las pruebas de la tarea 4.5
-- (Parte B de 006_verificacion_posterior.sql y el procedimiento REST). Propietario,
-- search_path y EXECUTE ya constan en la evidencia aprobada (verificación
-- posterior a 007 y diagnósticos D1 a D3).
-- =============================================================================

WITH
f (orden, funcion, firma, esperado_recibe_negocio_o_rol) AS (
  VALUES
    ( 1, 'negocio_del_empleado',      'public.negocio_del_empleado()',                                                       false),
    ( 2, 'crear_pedido',              'public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)',           true),
    ( 3, 'editar_pedido',             'public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)',          false),
    ( 4, 'marcar_pedido_preparado',   'public.marcar_pedido_preparado(uuid)',                                                false),
    ( 5, 'membresia_actual',          'public.membresia_actual()',                                                           false),
    ( 6, 'es_administrador',          'public.es_administrador()',                                                           false),
    ( 7, 'crear_producto',            'public.crear_producto(text,text,text,uuid,text,text)',                                false),
    ( 8, 'editar_producto',           'public.editar_producto(uuid,text,uuid,text,text)',                                    false),
    ( 9, 'cambiar_precio_producto',   'public.cambiar_precio_producto(uuid,text,text)',                                      false),
    (10, 'cambiar_estado_producto',   'public.cambiar_estado_producto(uuid,text)',                                           false),
    (11, 'crear_categoria',           'public.crear_categoria(text)',                                                        false),
    (12, 'renombrar_categoria',       'public.renombrar_categoria(uuid,text)',                                               false),
    (13, 'historial_precios_producto','public.historial_precios_producto(uuid)',                                             false)
),
r AS (
  SELECT f.orden,
         f.funcion,
         f.esperado_recibe_negocio_o_rol,
         p.oid,
         p.prosrc,
         p.proargnames,
         p.proargmodes
    FROM f
    LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(f.firma)::oid
),
c AS (
  SELECT r.orden,
         r.funcion,
         r.esperado_recibe_negocio_o_rol,
         r.oid,
         (r.oid IS NOT NULL
          AND position('auth.uid()' IN r.prosrc) > 0)                       AS usa_auth_uid,
         EXISTS (
           SELECT 1
             FROM unnest(r.proargnames) WITH ORDINALITY AS a (nombre, ord)
            WHERE coalesce(r.proargmodes[a.ord::int]::text, 'i') IN ('i', 'b', 'v')
              AND (a.nombre ILIKE '%negocio%' OR a.nombre ILIKE '%rol%')
         )                                                                  AS recibe_negocio_o_rol,
         (r.oid IS NOT NULL
          AND (position('empleados_negocios' IN r.prosrc) > 0
               OR position('negocio_del_empleado' IN r.prosrc) > 0))        AS deriva_negocio_de_membresia,
         md5(pg_catalog.pg_get_functiondef(r.oid))                          AS md5_definicion
    FROM r
)
SELECT c.funcion,
       c.usa_auth_uid,
       c.recibe_negocio_o_rol,
       c.esperado_recibe_negocio_o_rol,
       c.deriva_negocio_de_membresia,
       c.md5_definicion,
       (c.oid IS NOT NULL
        AND c.usa_auth_uid
        AND c.deriva_negocio_de_membresia
        AND c.recibe_negocio_o_rol = c.esperado_recibe_negocio_o_rol)       AS ok
  FROM c
 ORDER BY c.orden;
