-- =====================================================================
-- Maboli ERP · Fase 7
-- Parámetros de alertas, marcaciones sin conexión (sin duplicados) e índices de velocidad.
-- Requiere 0001 a 0007. Se puede ejecutar más de una vez.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('alerta_precio_pct',   '10', 'Alertas: subida (%) del precio de compra de un material frente a la compra anterior'),
  ('alerta_consumo_pct',  '5',  'Alertas: consumo real de materia prima por encima de la receta (%)'),
  ('merma_alerta_pct',    '8',  'Alertas: merma de producción (%) que se considera alta'),
  ('horas_marcacion_sin_conexion', '72', 'Horas máximas de atraso para aceptar una marcación hecha sin internet')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------
-- 1. Marcaciones hechas sin internet
-- ---------------------------------------------------------------------
alter table public.marcaciones add column if not exists id_cliente uuid unique;
alter table public.marcaciones drop constraint if exists marcaciones_origen_check;
alter table public.marcaciones add constraint marcaciones_origen_check check (origen in ('celular','manual','sin_conexion'));

drop function if exists public.marcar(text);
-- Con internet la hora es la del servidor. Sin internet el celular guarda su hora y la marca
-- queda como "sin_conexion" para que la administradora la pueda revisar.
create or replace function public.marcar(p_tipo text, p_momento timestamptz default null, p_id uuid default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t uuid; ult text; m timestamptz; dia date; origen text := 'celular';
begin
  if p_id is not null then
    select momento into m from marcaciones where id_cliente = p_id;
    if found then return m; end if;              -- ya se recibió: no duplicar
  end if;
  select id into t from trabajadores where perfil_id = auth.uid() and activo;
  if t is null then raise exception 'Tu usuario no está vinculado a una ficha de trabajador. Pídele a la administradora que lo vincule.'; end if;
  if p_tipo not in ('entrada','inicio_descanso','fin_descanso','salida') then raise exception 'Tipo no válido'; end if;
  m := now();
  if p_momento is not null and p_momento < now() - interval '2 minutes' then
    if p_momento < now() - make_interval(hours => param_int('horas_marcacion_sin_conexion', 72)) then
      raise exception 'La marcación sin conexión es demasiado antigua; pide a la administradora que la registre a mano';
    end if;
    m := p_momento; origen := 'sin_conexion';
  end if;
  dia := (m at time zone 'America/Guayaquil')::date;
  select tipo into ult from marcaciones where trabajador_id = t
    and (momento at time zone 'America/Guayaquil')::date = dia and momento < m order by momento desc limit 1;
  if p_tipo = 'entrada' and ult in ('entrada','inicio_descanso','fin_descanso') then raise exception 'Ya marcaste entrada ese día'; end if;
  if p_tipo <> 'entrada' and ult is null then raise exception 'Primero marca la entrada'; end if;
  if p_tipo = 'fin_descanso' and ult is distinct from 'inicio_descanso' then raise exception 'No hay un descanso abierto'; end if;
  if p_tipo = 'inicio_descanso' and ult not in ('entrada','fin_descanso') then raise exception 'Primero marca la entrada'; end if;
  if p_tipo = 'salida' and ult = 'salida' then raise exception 'Ya marcaste la salida'; end if;
  insert into marcaciones (trabajador_id, tipo, momento, origen, id_cliente) values (t, p_tipo, m, origen, p_id) returning momento into m;
  return m;
end $$;

-- ---------------------------------------------------------------------
-- 2. Índices para que reportes, alertas y asistente respondan rápido
-- ---------------------------------------------------------------------
create index if not exists pedidos_estado_idx on public.pedidos (estado, fecha_entrega);
create index if not exists pedidos_fecha_idx on public.pedidos (fecha_pedido);
create index if not exists facturas_emision_idx on public.facturas (fecha_emision);
create index if not exists facturas_venc_idx on public.facturas (fecha_vencimiento) where not anulada;
create index if not exists movimientos_fecha_idx on public.movimientos (fecha);
create index if not exists cobros_acred_idx on public.cobros (estado, fecha_acreditado);
create index if not exists cheques_estado_idx on public.cheques (estado);
create index if not exists cxp_venc_idx on public.cuentas_pagar (fecha_vencimiento) where not anulada;
create index if not exists devoluciones_fecha_idx on public.devoluciones (fecha);
create index if not exists visitas_suc_idx on public.visitas (sucursal_id, fecha);
create index if not exists registros_fecha_idx on public.produccion_registros (fecha, estado);
create index if not exists ordenes_estado_idx on public.produccion_ordenes (estado, fecha);
create index if not exists matmov_fecha_idx on public.material_movimientos (fecha, tipo);
create index if not exists prodmov_fecha_idx on public.producto_movimientos (fecha);
create index if not exists lotes_estado_idx on public.producto_lotes (estado) where saldo > 0;
create index if not exists pedido_items_ped_idx on public.pedido_items (pedido_id);
create index if not exists pedido_items_prod_idx on public.pedido_items (producto_id);
create index if not exists controles_fecha_idx on public.controles_calidad (fecha);
create index if not exists mant_maq_idx on public.mantenimientos (maquina_id, estado);

grant execute on function public.marcar(text, timestamptz, uuid) to authenticated;
revoke execute on function public.marcar(text, timestamptz, uuid) from anon;
