-- =====================================================================
-- Maboli ERP · Fechas reales en visitas y entregas
-- Permite registrar una visita o una entrega que se hizo días atrás (no en el futuro).
-- Requiere 0001 a 0008. Se puede ejecutar más de una vez.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('dias_atras_fechas', '30', 'Días hacia atrás que se aceptan al registrar la fecha real de una visita o entrega')
on conflict (clave) do nothing;

-- Hora que se usa para un día pasado (mediodía de Ecuador); para hoy, la hora actual
create or replace function public.momento_de(p_fecha date) returns timestamptz
language sql stable set search_path = public as $$
  select case when p_fecha is null or p_fecha >= hoy_ec() then now()
              else (p_fecha + time '12:00') at time zone 'America/Guayaquil' end
$$;

create or replace function public.validar_fecha_pasada(p_fecha date) returns void
language plpgsql stable set search_path = public as $$
begin
  if p_fecha > hoy_ec() then raise exception 'La fecha no puede ser futura'; end if;
  if p_fecha < hoy_ec() - param_int('dias_atras_fechas', 30) then
    raise exception 'La fecha es muy antigua (máximo % días atrás)', param_int('dias_atras_fechas', 30);
  end if;
end $$;

-- Al crear una visita con fecha pasada, su hora de inicio queda en ese día
create or replace function public.visita_fecha_inicio() returns trigger language plpgsql set search_path = public as $$
begin
  if new.fecha is distinct from hoy_ec() then
    perform validar_fecha_pasada(new.fecha);
    new.inicio := momento_de(new.fecha);
  end if;
  return new;
end $$;
drop trigger if exists visitas_fecha_inicio on public.visitas;
create trigger visitas_fecha_inicio before insert on public.visitas for each row execute function public.visita_fecha_inicio();

-- Cambiar la fecha de una visita (en curso o finalizada)
create or replace function public.visita_cambiar_fecha(p_visita uuid, p_fecha date) returns void
language plpgsql security definer set search_path = public as $$
declare v visitas;
begin
  if not tiene_permiso('visitas', true) then raise exception 'No tienes permiso para registrar visitas'; end if;
  if p_fecha is null then raise exception 'Escribe la fecha'; end if;
  select * into v from visitas where id = p_visita for update;
  if not found then raise exception 'Visita no encontrada'; end if;
  if v.estado = 'anulada' then raise exception 'La visita está anulada'; end if;
  if v.fecha = p_fecha then return; end if;
  perform validar_fecha_pasada(p_fecha);
  perform set_config('maboli.visita', 'si', true);
  update visitas set fecha = p_fecha, inicio = momento_de(p_fecha),
         fin = case when fin is not null then greatest(momento_de(p_fecha), least(fin, momento_de(p_fecha) + interval '4 hours')) end,
         proxima_visita = case when proxima_visita is not null then proxima_visita + (p_fecha - v.fecha) end
   where id = p_visita;
  if v.estado = 'finalizada' then
    update sucursales set ultimo_perchado = (select max(fecha) from visitas where sucursal_id = v.sucursal_id and estado = 'finalizada')
     where id = v.sucursal_id;
  end if;
  perform set_config('maboli.visita', '', true);
  if v.estado = 'en_curso' then perform visita_calcular(p_visita); end if;
end $$;

-- Confirmar entrega con la fecha real (por defecto hoy)
drop function if exists public.entrega_confirmar(uuid, text, text, text, text);
create or replace function public.entrega_confirmar(p_parada uuid, p_estado text, p_recibido_por text default null,
  p_diferencias text default null, p_comprobante text default null, p_fecha date default null) returns void
language plpgsql security definer set search_path = public as $$
declare pa ruta_paradas; pe pedidos; cuando timestamptz;
begin
  if not tiene_permiso('distribucion', true) then raise exception 'No tienes permiso para registrar entregas'; end if;
  if p_estado not in ('entregado','con_diferencias','no_entregado') then raise exception 'Estado no válido'; end if;
  if p_fecha is not null then perform validar_fecha_pasada(p_fecha); end if;
  cuando := momento_de(p_fecha);
  select * into pa from ruta_paradas where id = p_parada for update;
  if not found then raise exception 'Parada no encontrada'; end if;
  select * into pe from pedidos where id = pa.pedido_id for update;
  if p_estado <> 'no_entregado' and pe.estado <> 'despachado' then raise exception 'Primero despacha el pedido (descuenta de bodega)'; end if;
  if p_estado = 'con_diferencias' and coalesce(trim(p_diferencias), '') = '' then raise exception 'Describe las diferencias'; end if;
  update ruta_paradas set estado = p_estado, recibido_por = p_recibido_por, diferencias = p_diferencias,
         comprobante_path = coalesce(p_comprobante, comprobante_path), entregado_en = cuando where id = p_parada;
  if p_estado <> 'no_entregado' then
    update pedidos set estado = 'entregado',
           observaciones = case when p_estado = 'con_diferencias' then concat_ws(E'\n', observaciones, 'Entrega con diferencias: ' || p_diferencias) else observaciones end
     where id = pe.id;
    -- Si se entregó antes de registrarlo, la salida de bodega cuenta desde ese día (sirve para la rotación y el sugerido)
    if p_fecha is not null and p_fecha < hoy_ec() then
      update producto_movimientos set fecha = least(fecha, p_fecha), creado = least(creado, cuando)
       where pedido_id = pe.id and tipo = 'despacho';
    end if;
  end if;
  update rutas set estado = case when not exists (select 1 from ruta_paradas where ruta_id = pa.ruta_id and estado = 'pendiente') then 'cerrada' else 'en_ruta' end
   where id = pa.ruta_id;
end $$;

revoke all on function public.visita_cambiar_fecha(uuid, date) from public, anon;
revoke all on function public.entrega_confirmar(uuid, text, text, text, text, date) from public, anon;
grant execute on function public.visita_cambiar_fecha(uuid, date) to authenticated;
grant execute on function public.entrega_confirmar(uuid, text, text, text, text, date) to authenticated;
grant execute on function public.momento_de(date), public.validar_fecha_pasada(date) to authenticated;
