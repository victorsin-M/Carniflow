-- =============================================================================
-- Verificación posterior a 007 (SOLO LECTURA)
--
-- NO EJECUTAR sin autorización expresa; paso (5) del procedimiento de
-- integración (ver design.md y tasks.md 4.2): se ejecuta después de aplicar
-- 007_endurecer_negocio_del_empleado.sql.
--
-- Es UNA sola consulta (un único SELECT con WITH) que muestra un solo resultado
-- en el SQL Editor: una fila por comprobación, con las columnas
--   comprobacion | esperado | obtenido | ok (boolean)
-- Esperado: ok = true en todas las filas.
--
-- No escribe nada ni cambia ninguna configuración de la sesión. No muestra
-- datos personales: solo conteos, nombres de objetos, booleanos y hashes.
--
-- Notas:
--   - La integridad de pedidos compara contra la línea base B1 (10 pedidos,
--     hash eccb509162e2a886c6885b9c2467be45). Si ya se han creado o editado
--     pedidos después de B1, esas dos filas dejan de coincidir de forma legítima.  
--   - Las filas de membresías (1 total, 0 administradores) son las esperadas
--     ANTES del paso (6) (asignación del primer administrador). Después de ese
--     paso, 'administradores' dejará de ser 0 de forma legítima.
--   - Los conteos de productos, categorias y registros_precio son informativos
--     (esperado 0 mientras no se cargue el catálogo).
--   - Se ejecuta como propietario (SQL Editor); lee pedidos con BYPASSRLS.
-- =============================================================================

WITH
-- Funciones revisadas (firmas exactas de 001, 002, 003 y 005).
f AS (
  SELECT v.sig,
         to_regprocedure(v.sig)::oid AS oid
    FROM (VALUES
      ('public.negocio_del_empleado()'),
      ('public.crear_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'),
      ('public.editar_pedido(uuid,text,text,text,text,text,text,numeric,text,text)'),
      ('public.marcar_pedido_preparado(uuid)')
    ) AS v (sig)
),
fp AS (
  SELECT f.sig,
         f.oid,
         p.prosecdef,
         p.provolatile,
         p.prorettype,
         p.proconfig,
         p.proacl,
         p.proowner,
         p.prosrc,
         l.lanname,
         r.rolname,
         (p.proconfig = ARRAY['search_path=""']::text[]
          OR p.proconfig = ARRAY['search_path=']::text[]) AS sp_vacio
    FROM f
    LEFT JOIN pg_catalog.pg_proc     p ON p.oid = f.oid
    LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    LEFT JOIN pg_catalog.pg_roles    r ON r.oid = p.proowner
),
-- Pedidos: conteo y hash con el cálculo de la línea base B1.
ped AS (
  SELECT count(*)::bigint AS n,
         md5(coalesce(string_agg(to_jsonb(p)::text, E'\n' ORDER BY p.id), '')) AS h
    FROM public.pedidos p
),
-- Membresías: solo conteos.
mem AS (
  SELECT count(*)::bigint                                                   AS total,
         count(*) FILTER (WHERE en.rol = 'administrador')::bigint           AS admins,
         count(*) FILTER (WHERE en.rol IS NULL
                             OR en.rol NOT IN ('administrador', 'empleado'))::bigint AS invalidos
    FROM public.empleados_negocios en
),
-- Políticas esperadas (001 y 006).
pol AS (
  SELECT v.tabla, v.politica,
         EXISTS (
           SELECT 1
             FROM pg_catalog.pg_policies pp
            WHERE pp.schemaname = 'public'
              AND pp.tablename  = v.tabla
              AND pp.policyname = v.politica
         ) AS existe
    FROM (VALUES
      ('negocios',           'empleado_lee_su_negocio'),
      ('empleados_negocios', 'empleado_lee_su_membresia'),
      ('pedidos',            'empleado_lee_sus_pedidos'),
      ('pedidos',            'empleado_inserta_sus_pedidos'),
      ('pedidos',            'empleado_actualiza_sus_pedidos'),
      ('categorias',         'lee_categorias_de_su_negocio'),
      ('productos',          'empleado_lee_productos_activos'),
      ('registros_precio',   'administrador_lee_historial_de_su_negocio')
    ) AS v (tabla, politica)
),
-- Tablas con RLS: (tabla, debe estar forzado).
rls AS (
  SELECT v.tabla, v.forzado,
         c.relrowsecurity     AS activo,
         c.relforcerowsecurity AS forzado_real
    FROM (VALUES
      ('pedidos',            false),
      ('negocios',           false),
      ('empleados_negocios', false),
      ('categorias',         true),
      ('productos',          true),
      ('registros_precio',   true)
    ) AS v (tabla, forzado)
    LEFT JOIN pg_catalog.pg_class c ON c.oid = to_regclass('public.' || v.tabla)
),
-- Triggers del historial (nombre, tgtype esperado).
trg AS (
  SELECT v.nombre, v.tipo,
         t.tgtype::int AS tipo_real,
         t.tgenabled   AS habilitado
    FROM (VALUES
      ('trg_registros_precio_inmutable',   27),
      ('trg_registros_precio_sin_truncate', 34)
    ) AS v (nombre, tipo)
    LEFT JOIN pg_catalog.pg_trigger t
           ON t.tgname  = v.nombre
          AND t.tgrelid = to_regclass('public.registros_precio')
          AND NOT t.tgisinternal
),
todas AS (
  -- 1. Integridad de pedidos
  SELECT 1 AS o, 'pedidos: conteo' AS comprobacion,
         '10' AS esperado, ped.n::text AS obtenido, ped.n = 10 AS ok
    FROM ped
  UNION ALL
  SELECT 1, 'pedidos: hash md5 de todas las columnas',
         'eccb509162e2a886c6885b9c2467be45', ped.h,
         ped.h = 'eccb509162e2a886c6885b9c2467be45'
    FROM ped

  -- 2. negocio_del_empleado()
  UNION ALL
  SELECT 2, 'negocio_del_empleado: existe con firma ()',
         'public.negocio_del_empleado()',
         coalesce(pg_catalog.pg_get_function_identity_arguments(fp.oid), '(no existe)'),
         fp.oid IS NOT NULL
         AND pg_catalog.pg_get_function_identity_arguments(fp.oid) = ''
    FROM fp WHERE fp.sig = 'public.negocio_del_empleado()'
  UNION ALL
  SELECT 2, 'negocio_del_empleado: retorno uuid',
         'uuid', coalesce(fp.prorettype::regtype::text, '(no existe)'),
         coalesce(fp.prorettype = 'uuid'::regtype, false)
    FROM fp WHERE fp.sig = 'public.negocio_del_empleado()'
  UNION ALL
  SELECT 2, 'negocio_del_empleado: lenguaje sql',
         'sql', coalesce(fp.lanname::text, '(no existe)'),
         coalesce(fp.lanname = 'sql', false)
    FROM fp WHERE fp.sig = 'public.negocio_del_empleado()'
  UNION ALL
  SELECT 2, 'negocio_del_empleado: volatilidad STABLE',
         's', coalesce(fp.provolatile::text, '(no existe)'),
         coalesce(fp.provolatile = 's', false)
    FROM fp WHERE fp.sig = 'public.negocio_del_empleado()'
  UNION ALL
  SELECT 2, 'negocio_del_empleado: definición calificada (public.empleados_negocios)',
         'true',
         coalesce((position('public.empleados_negocios' IN fp.prosrc) > 0)::text, 'false'),
         coalesce(position('public.empleados_negocios' IN fp.prosrc) > 0, false)
    FROM fp WHERE fp.sig = 'public.negocio_del_empleado()'

  -- 3. Las cuatro funciones: SECURITY DEFINER, propietario, search_path y EXECUTE
  UNION ALL
  SELECT 3, fp.sig || ': existe',
         'true', (fp.oid IS NOT NULL)::text, fp.oid IS NOT NULL
    FROM fp
  UNION ALL
  SELECT 3, fp.sig || ': SECURITY DEFINER',
         'true', coalesce(fp.prosecdef::text, 'false'), coalesce(fp.prosecdef, false)
    FROM fp
  UNION ALL
  SELECT 3, fp.sig || ': propietario postgres',
         'postgres', coalesce(fp.rolname::text, '(no existe)'),
         coalesce(fp.rolname = 'postgres', false)
    FROM fp
  UNION ALL
  SELECT 3, fp.sig || ': search_path vacío',
         'search_path=""',
         coalesce(array_to_string(fp.proconfig, ' | '), '(sin configuración)'),
         coalesce(fp.sp_vacio, false)
    FROM fp
  UNION ALL
  SELECT 3, fp.sig || ': EXECUTE efectivo anon / authenticated / service_role',
         'false / true / false',
         coalesce(has_function_privilege('anon',          fp.oid, 'EXECUTE'), false)::text || ' / ' ||
         coalesce(has_function_privilege('authenticated', fp.oid, 'EXECUTE'), false)::text || ' / ' ||
         coalesce(has_function_privilege('service_role',  fp.oid, 'EXECUTE'), false)::text,
         fp.oid IS NOT NULL
         AND NOT coalesce(has_function_privilege('anon',         fp.oid, 'EXECUTE'), false)
         AND     coalesce(has_function_privilege('authenticated', fp.oid, 'EXECUTE'), false)
         AND NOT coalesce(has_function_privilege('service_role', fp.oid, 'EXECUTE'), false)
    FROM fp
  UNION ALL
  SELECT 3, fp.sig || ': PUBLIC sin EXECUTE (ACL)',
         'true',
         coalesce((NOT EXISTS (
           SELECT 1
             FROM aclexplode(COALESCE(fp.proacl, acldefault('f', fp.proowner))) a
            WHERE a.grantee = 0
         ))::text, 'false'),
         fp.oid IS NOT NULL
         AND NOT EXISTS (
           SELECT 1
             FROM aclexplode(COALESCE(fp.proacl, acldefault('f', fp.proowner))) a
            WHERE a.grantee = 0
         )
    FROM fp

  -- 4. Políticas
  UNION ALL
  SELECT 4, 'política ' || pol.tabla || '.' || pol.politica,
         'true', pol.existe::text, pol.existe
    FROM pol

  -- 5. RLS
  UNION ALL
  SELECT 5, 'RLS activo: ' || rls.tabla,
         'true', coalesce(rls.activo::text, 'false'), coalesce(rls.activo, false)
    FROM rls
  UNION ALL
  SELECT 5, 'RLS forzado: ' || rls.tabla,
         'true', coalesce(rls.forzado_real::text, 'false'), coalesce(rls.forzado_real, false)
    FROM rls WHERE rls.forzado

  -- 6. Membresías
  UNION ALL
  SELECT 6, 'membresías: total',
         '1', mem.total::text, mem.total = 1
    FROM mem
  UNION ALL
  SELECT 6, 'membresías: administradores (antes del paso 6)',
         '0', mem.admins::text, mem.admins = 0
    FROM mem
  UNION ALL
  SELECT 6, 'membresías: roles inválidos',
         '0', mem.invalidos::text, mem.invalidos = 0
    FROM mem

  -- 7. Triggers del historial
  UNION ALL
  SELECT 7, 'trigger ' || trg.nombre || ': habilitado y tgtype ' || trg.tipo::text,
         'O / ' || trg.tipo::text,
         coalesce(trg.habilitado::text, '(no existe)') || ' / ' || coalesce(trg.tipo_real::text, '-'),
         coalesce(trg.habilitado = 'O' AND trg.tipo_real = trg.tipo, false)
    FROM trg

  -- 8. Conteos informativos del catálogo
  UNION ALL
  SELECT 8, 'productos: filas (informativo)',
         '0', (SELECT count(*) FROM public.productos)::text,
         (SELECT count(*) FROM public.productos) = 0
  UNION ALL
  SELECT 8, 'categorias: filas (informativo)',
         '0', (SELECT count(*) FROM public.categorias)::text,
         (SELECT count(*) FROM public.categorias) = 0
  UNION ALL
  SELECT 8, 'registros_precio: filas (informativo)',
         '0', (SELECT count(*) FROM public.registros_precio)::text,
         (SELECT count(*) FROM public.registros_precio) = 0
)
SELECT t.comprobacion, t.esperado, t.obtenido, t.ok
  FROM todas t
 ORDER BY t.o, t.comprobacion;
