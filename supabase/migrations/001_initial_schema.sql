-- =============================================================================
-- Migración 001: Esquema inicial de CarniFlow
-- Crea las tablas negocios, empleados_negocios y pedidos; configura índices,
-- habilita RLS y define las políticas de acceso por fila.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Tabla negocios
--    Representa una carnicería registrada en el sistema. Cada negocio tiene su
--    propio contador de folios para garantizar numeración independiente.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS negocios (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre          TEXT        NOT NULL,
  ultimo_folio    INTEGER     NOT NULL DEFAULT 0,
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- -----------------------------------------------------------------------------
-- 2. Tabla empleados_negocios
--    Relaciona usuarios de Supabase Auth con negocios (membresías).
--
--    IMPORTANTE — ausencia intencional de políticas INSERT/UPDATE/DELETE:
--    Esta tabla NO tiene políticas de escritura para los roles anon/authenticated.
--    Eso significa que NINGÚN empleado puede crear, modificar ni eliminar su
--    propia membresía ni la de otro empleado. La gestión de membresías es
--    EXCLUSIVAMENTE administrativa (realizadas por el service_role o un
--    administrador con acceso directo a la base de datos). Esta restricción es
--    la principal barrera de seguridad para el aislamiento entre negocios.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS empleados_negocios (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  negocio_id  UUID        NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id)
);


-- -----------------------------------------------------------------------------
-- 3. Tabla pedidos
--    Almacena todos los pedidos de todos los negocios. El aislamiento entre
--    negocios se garantiza mediante las políticas RLS definidas más adelante.
--
--    Invariantes del modelo:
--      - folio es único por negocio (UNIQUE negocio_id, folio)
--      - tipo_entrega solo acepta 'domicilio' o 'tienda'
--      - estado solo acepta 'pendiente' o 'preparado'
--      - importe puede ser NULL (Importe_Pendiente) o un número > 0
--      - fecha_hora siempre la genera PostgreSQL; el frontend nunca la envía
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedidos (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id        UUID        NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  folio             INTEGER     NOT NULL,
  fecha_hora        TIMESTAMPTZ NOT NULL DEFAULT now(),
  cliente_nombre    TEXT        NOT NULL,
  cliente_telefono  TEXT        NOT NULL DEFAULT '',
  tipo_entrega      TEXT        NOT NULL CHECK (tipo_entrega IN ('domicilio', 'tienda')),
  entrega_direccion TEXT        NOT NULL DEFAULT '',
  entrega_zona      TEXT        NOT NULL DEFAULT '',
  productos         TEXT        NOT NULL,
  importe           NUMERIC CHECK   (importe > 0),
  forma_pago        TEXT        NOT NULL,
  observaciones     TEXT        NOT NULL DEFAULT '',
  estado            TEXT        NOT NULL DEFAULT 'pendiente'
                                CHECK (estado IN ('pendiente', 'preparado')),
  UNIQUE (negocio_id, folio)
);


-- -----------------------------------------------------------------------------
-- 4. Índices de consulta frecuente
--    Optimizan las consultas más comunes del módulo de pedidos:
--      - por negocio ordenado por fecha (lista principal)
--      - por negocio filtrado por estado
--      - por negocio filtrado por zona de entrega
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_pedidos_negocio_fecha
  ON pedidos (negocio_id, fecha_hora DESC);

CREATE INDEX IF NOT EXISTS idx_pedidos_negocio_estado
  ON pedidos (negocio_id, estado);

CREATE INDEX IF NOT EXISTS idx_pedidos_negocio_zona
  ON pedidos (negocio_id, entrega_zona);


-- -----------------------------------------------------------------------------
-- 5. Habilitar Row Level Security (RLS)
--    Las políticas de acceso se definen en la sección 7. Sin las políticas
--    adecuadas, ningún usuario autenticado puede leer ni escribir datos.
-- -----------------------------------------------------------------------------
ALTER TABLE negocios           ENABLE ROW LEVEL SECURITY;
ALTER TABLE empleados_negocios ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos            ENABLE ROW LEVEL SECURITY;


-- -----------------------------------------------------------------------------
-- 6. Función auxiliar negocio_del_empleado()
--
--    Devuelve el negocio_id asociado al usuario autenticado consultando la
--    tabla empleados_negocios con auth.uid().
--
--    Por qué SECURITY DEFINER:
--      La función necesita leer empleados_negocios incluso en contextos donde
--      el rol autenticado podría no tener acceso directo a esa tabla según RLS.
--      SECURITY DEFINER permite que se ejecute con los permisos del propietario
--      (normalmente postgres/service_role), manteniendo el resultado confinado.
--
--    Por qué SET search_path = public, pg_temp:
--      Previene ataques de sustitución de esquema (search path injection): si
--      un atacante crea un objeto con el mismo nombre en un esquema con mayor
--      prioridad, PostgreSQL resolvería el nombre incorrecto. Fijar el
--      search_path a public y pg_temp elimina esa posibilidad dentro de la
--      función.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION negocio_del_empleado()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT negocio_id
    FROM empleados_negocios
   WHERE user_id = auth.uid()
   
$$;

-- Solo el rol authenticated puede invocar esta función; public no tiene acceso.
REVOKE EXECUTE ON FUNCTION negocio_del_empleado() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION negocio_del_empleado() TO authenticated;


-- -----------------------------------------------------------------------------
-- 7. Políticas RLS
--    Cada política define exactamente quién puede leer o escribir cada tabla.
--    Se sigue el principio de mínimo privilegio: solo las operaciones
--    estrictamente necesarias para el módulo están permitidas.
-- -----------------------------------------------------------------------------

-- negocios: un empleado solo puede leer los datos de su propio negocio.
-- No hay políticas de escritura: los negocios se crean de forma administrativa.
CREATE POLICY "empleado_lee_su_negocio"
  ON negocios
  FOR SELECT
  USING (id = negocio_del_empleado());


-- empleados_negocios: un empleado solo puede ver su propia membresía.
-- Sin políticas INSERT/UPDATE/DELETE: ningún rol anon/authenticated puede
-- modificar membresías. Esta restricción es intencional (ver comentario de la
-- tabla al inicio del archivo).
CREATE POLICY "empleado_lee_su_membresia"
  ON empleados_negocios
  FOR SELECT
  USING (user_id = auth.uid());


-- pedidos SELECT: un empleado solo puede leer los pedidos de su negocio.
CREATE POLICY "empleado_lee_sus_pedidos"
  ON pedidos
  FOR SELECT
  USING (negocio_id = negocio_del_empleado());


-- pedidos INSERT: defensa en profundidad.
-- La inserción real se realiza a través de la función crear_pedido (migración
-- 002), que verifica membresía, genera el folio de forma atómica e inserta el
-- pedido en una sola transacción. Esta política es una capa adicional de
-- seguridad que garantiza que, incluso si alguien llama al INSERT directamente,
-- solo puede insertar pedidos en su propio negocio.
CREATE POLICY "empleado_inserta_sus_pedidos"
  ON pedidos
  FOR INSERT
  WITH CHECK (negocio_id = negocio_del_empleado());


-- pedidos UPDATE: protege el negocio y el estado del pedido.
--
-- USING:
--   Solo permite modificar pedidos del negocio del empleado
--   que actualmente estén en estado 'pendiente'.
--   Los pedidos 'preparado' no pueden volver a modificarse.
--
-- WITH CHECK:
--   Impide trasladar un pedido a otro negocio.
--   Permite mantener el estado 'pendiente' o cambiarlo
--   a 'preparado'.

CREATE POLICY "empleado_actualiza_sus_pedidos"
  ON pedidos
  FOR UPDATE
  TO authenticated
  USING (
    negocio_id = negocio_del_empleado()
    AND estado = 'pendiente'
  )
  WITH CHECK (
    negocio_id = negocio_del_empleado()
    AND estado IN ('pendiente', 'preparado')
  );



-- Impedir que los clientes creen pedidos directamente.
-- La función segura crear_pedido se implementará en la migración 002.

REVOKE INSERT ON TABLE public.pedidos FROM PUBLIC;
REVOKE INSERT ON TABLE public.pedidos FROM anon;
REVOKE INSERT ON TABLE public.pedidos FROM authenticated;


-- Permisos explícitos para empleados autenticados.
-- RLS sigue determinando qué registros pueden consultar.

GRANT SELECT ON TABLE public.negocios
TO authenticated;

GRANT SELECT ON TABLE public.empleados_negocios
TO authenticated;

GRANT SELECT ON TABLE public.pedidos
TO authenticated;


-- Evitar permisos generales heredados por roles de acceso.
REVOKE ALL ON TABLE public.pedidos FROM PUBLIC;
REVOKE ALL ON TABLE public.pedidos FROM anon;
REVOKE ALL ON TABLE public.pedidos FROM authenticated;


-- Solo se permite modificar campos operativos del pedido.
GRANT UPDATE (cliente_nombre, cliente_telefono,
              tipo_entrega, entrega_direccion,
              entrega_zona, productos, importe,
              forma_pago, observaciones, estado)
ON TABLE public.pedidos TO authenticated;