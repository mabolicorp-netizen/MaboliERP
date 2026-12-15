-- =====================================================================
-- Maboli ERP · Visitas simples: inventario de percha y/o perchado (ingreso de producto)
-- - Cada visita es "inventario", "perchado" o "ambos".
-- - El perchado puede entregar un pedido: se despacha (si falta), se marca entregado y cuenta para el sugerido.
-- - Inventarios cada N días (parámetro, 15 por defecto) con aviso cuando falta.
-- Requiere 0001 a 0009. Se puede ejecutar más de una vez.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('frecuencia_inventario_dias', '15', 'Días entre inventarios de percha en cada sucursal')
on conflict (clave) do nothing;

alter table public.visitas add column if not exists tipo text not null default 'inventario';
alter table public.visitas drop constraint if exists visitas_tipo_check;
alter table public.visitas add constraint visitas_tipo_check check (tipo in ('inventario','perchado','ambos'));
alter table public.visitas add column if not exists pedido_entregado uuid references public.pedidos(id);
alter table public.visita_items add column if not exists ingresado int not null default 0 check (ingresado >= 0);
alter table public.sucursales add column if not exists ultimo_inventario date;
alter table public.pedidos add column if not exists entregado_en timestamptz;

-- Fecha del último inventario de las visitas ya hechas
update public.sucursales s set ultimo_inventario = x.f
  from (select sucursal_id, max(fecha) f from public.visitas where estado = 'finalizada' and tipo in ('inventario','ambos') group by 1) x
 where x.sucursal_id = s.id and s.ultimo_inventario is null;

-- Momento de entrega de cada pedido (lo usa la rotación)
create or replace function public.pedido_marca_entrega() returns trigger language plpgsql as $$
begin
  if new.estado = 'entregado' and old.estado is distinct from 'entregado' and new.entregado_en is null then new.entregado_en := now(); end if;
  return new;
end $$;
drop trigger if exists pedidos_marca_entrega on public.pedidos;
create trigger pedidos_marca_entrega before update on public.pedidos for each row execute function public.pedido_marca_entrega();
update public.pedidos pe set entregado_en = x.e from (select pedido_id, max(entregado_en) e from public.ruta_paradas where entregado_en is not null group by 1) x
 where x.pedido_id = pe.id and pe.entregado_en is null;

-- Las entregas cuentan desde que llegan a la sucursal (si aún no llegan, desde el despacho)
create or replace view public.v_entregas_sucursal as
select pe.sucursal_id, m.producto_id, coalesce(pe.entregado_en, m.creado) as momento,
       coalesce((pe.entregado_en at time zone 'America/Guayaquil')::date, m.fecha) as fecha, -m.cantidad as cantidad, pe.id as pedido_id
from public.producto_movimientos m join public.pedidos pe on pe.id = m.pedido_id
where m.tipo = 'despacho' and pe.sucursal_id is not null
  and (public.tiene_permiso('visitas') or public.tiene_permiso('devoluciones') or public.tiene_permiso('inventario'));

drop view if exists public.v_sucursales;
create view public.v_sucursales with (security_invoker = true) as
select s.*,
       c.nombre as cadena_nombre,
       coalesce(s.plazo_pago_dias, c.plazo_pago_dias) as plazo_pago_efectivo,
       coalesce((select v.proxima_visita from public.visitas v where v.sucursal_id = s.id and v.estado = 'finalizada' order by v.inicio desc limit 1),
                case when s.ultimo_perchado is not null and s.frecuencia_visita_dias is not null
                     then s.ultimo_perchado + s.frecuencia_visita_dias end) as proximo_perchado,
       case when s.ultimo_inventario is not null then s.ultimo_inventario + public.param_int('frecuencia_inventario_dias', 15) end as proximo_inventario
from public.sucursales s join public.cadenas c on c.id = s.cadena_id;
grant select on public.v_sucursales to authenticated;

-- Rotación y sugerido: se compara sólo con el inventario anterior; lo pedido en camino también cuenta
create or replace function public.visita_calcular(p_visita uuid) returns setof public.visita_items
language plpgsql security definer set search_path = public as $$
declare v visitas; s sucursales; ant visitas; frec int; seg int; hist int; tope numeric; minimo int; r record;
        inv_ant int; ent int; dev int; n_dias int; vendido int; rot numeric; rot_h numeric; obj numeric; cap int; tasa numeric; pend int; sug int; actual int;
begin
  if not tiene_permiso('visitas', true) then raise exception 'No tienes permiso para registrar visitas'; end if;
  select * into v from visitas where id = p_visita;
  if not found then raise exception 'Visita no encontrada'; end if;
  if v.estado = 'finalizada' then return query select * from visita_items where visita_id = p_visita; return; end if;
  select * into s from sucursales where id = v.sucursal_id;
  select vida_util_minima_dias into minimo from cadenas where id = s.cadena_id;
  frec := coalesce(s.frecuencia_visita_dias, param_int('frecuencia_visita_def', 7));
  seg := param_int('dias_seguridad_percha', 3);
  hist := param_int('dias_historial_rotacion', 90);
  tope := param_int('tope_devolucion_pct', 10);
  select * into ant from visitas where sucursal_id = v.sucursal_id and estado = 'finalizada' and tipo in ('inventario','ambos') and inicio < v.inicio order by inicio desc limit 1;

  -- Productos codificados para la cadena/sucursal que aún no están en la visita
  insert into visita_items (visita_id, producto_id)
  select p_visita, pc.producto_id from producto_cliente pc join productos p on p.id = pc.producto_id
  where pc.cadena_id = s.cadena_id and (pc.sucursal_id is null or pc.sucursal_id = s.id) and pc.activo and p.estado = 'activo'
  on conflict do nothing;

  for r in select vi.*, p.vida_util_dias, p.unidades_caja from visita_items vi join productos p on p.id = vi.producto_id where vi.visita_id = p_visita loop
    actual := r.percha + r.bodega;
    if ant.id is not null then
      select percha + bodega into inv_ant from visita_items where visita_id = ant.id and producto_id = r.producto_id;
      n_dias := greatest(1, v.fecha - ant.fecha);
      select coalesce(sum(cantidad), 0) into ent from v_entregas_sucursal where sucursal_id = s.id and producto_id = r.producto_id and momento > ant.inicio and momento <= now();
      select coalesce(sum(cantidad), 0) into dev from devoluciones where sucursal_id = s.id and producto_id = r.producto_id and fecha >= ant.fecha and fecha <= v.fecha
        and (visita_id is null or visita_id <> ant.id);
    else
      inv_ant := null; n_dias := hist;
      select coalesce(sum(cantidad), 0) into ent from v_entregas_sucursal where sucursal_id = s.id and producto_id = r.producto_id and fecha > v.fecha - hist;
      select coalesce(sum(cantidad), 0) into dev from devoluciones where sucursal_id = s.id and producto_id = r.producto_id and fecha > v.fecha - hist;
    end if;
    vendido := greatest(0, coalesce(inv_ant, 0) + ent - actual - dev);
    rot := case when inv_ant is null and ent = 0 then null else vendido::numeric / n_dias end;
    -- Suavizar con las últimas 4 visitas
    select avg(vi.rotacion_dia) into rot_h from (select vi2.rotacion_dia from visita_items vi2 join visitas v2 on v2.id = vi2.visita_id
      where v2.sucursal_id = s.id and v2.estado = 'finalizada' and v2.tipo in ('inventario','ambos') and vi2.producto_id = r.producto_id and vi2.rotacion_dia is not null
      order by v2.inicio desc limit 4) vi;
    if rot is null then rot := rot_h; elsif rot_h is not null then rot := round(0.6 * rot + 0.4 * rot_h, 3); end if;

    select capacidad into cap from percha_capacidad where sucursal_id = s.id and producto_id = r.producto_id;
    if rot is null then
      obj := coalesce(cap, 0);                                   -- producto nuevo: llenar el espacio negociado
    else
      obj := ceil(rot * (frec + seg));
      -- No mandar más de lo que se vende antes de llegar al mínimo de vida útil exigido
      obj := least(obj, ceil(rot * greatest(frec, (r.vida_util_dias - coalesce(minimo, 0)) * 0.5)));
      if cap is not null then obj := least(obj, cap); end if;
    end if;
    select case when sum(e.cantidad) > 0 then coalesce((select sum(cantidad) from devoluciones d where d.sucursal_id = s.id and d.producto_id = r.producto_id
                 and d.fecha > v.fecha - hist), 0) * 100.0 / sum(e.cantidad) end
      into tasa from v_entregas_sucursal e where e.sucursal_id = s.id and e.producto_id = r.producto_id and e.fecha > v.fecha - hist;
    if tasa > tope then obj := floor(obj * greatest(0, 1 - tasa / 100)); end if;
    -- Lo ya pedido y aún no entregado (por despachar o en camino) también cuenta
    select coalesce(sum(case when pe.estado = 'despachado' then i.despachado else i.cantidad - i.despachado end), 0) into pend
      from pedido_items i join pedidos pe on pe.id = i.pedido_id
      where pe.sucursal_id = s.id and i.producto_id = r.producto_id and (estado_reserva(pe.estado) or pe.estado = 'despachado');
    sug := greatest(0, ceil(obj - actual - pend))::int;
    update visita_items set inv_anterior = inv_ant, entregado = ent, devuelto = dev, dias = case when ant.id is null then null else n_dias end,
           rotacion_dia = round(rot, 3), sugerido = sug
     where visita_id = p_visita and producto_id = r.producto_id;
  end loop;
  return query select * from visita_items where visita_id = p_visita;
end $$;

-- Finalizar: el inventario calcula el sugerido; el perchado entrega el pedido elegido
create or replace function public.visita_finalizar(p_visita uuid, p_proxima date default null, p_observaciones text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v visitas; frec int; pe pedidos; cuando timestamptz;
begin
  if not tiene_permiso('visitas', true) then raise exception 'No tienes permiso para registrar visitas'; end if;
  select * into v from visitas where id = p_visita for update;
  if not found then raise exception 'Visita no encontrada'; end if;
  if v.estado <> 'en_curso' then raise exception 'La visita ya está %', v.estado; end if;
  if v.tipo in ('inventario','ambos') then
    perform visita_calcular(p_visita);
    update visita_items set aprobado = coalesce(aprobado, sugerido) where visita_id = p_visita;
  end if;
  if v.tipo in ('perchado','ambos') and v.pedido_entregado is not null then
    select * into pe from pedidos where id = v.pedido_entregado for update;
    if not found or pe.sucursal_id is distinct from v.sucursal_id then raise exception 'El pedido elegido no es de esta sucursal'; end if;
    if estado_reserva(pe.estado) then
      if not (tiene_permiso('pedidos', true) or tiene_permiso('distribucion', true)) then
        raise exception 'El pedido % aún no se despacha y no tienes permiso para despacharlo', pe.numero;
      end if;
      perform pedido_despachar(pe.id);
      select * into pe from pedidos where id = v.pedido_entregado;
    end if;
    if pe.estado = 'despachado' then
      cuando := least(v.inicio + interval '1 minute', now());   -- después del conteo: entra al próximo inventario
      update pedidos set estado = 'entregado', entregado_en = cuando where id = pe.id;
      update producto_movimientos set fecha = least(fecha, v.fecha) where pedido_id = pe.id and tipo = 'despacho';
      update ruta_paradas set estado = 'entregado', entregado_en = cuando where pedido_id = pe.id and estado = 'pendiente';
    end if;
    perform set_config('maboli.visita', 'si', true);
    insert into visita_items (visita_id, producto_id, ingresado)
    select p_visita, i.producto_id, sum(i.despachado)::int from pedido_items i where i.pedido_id = pe.id group by i.producto_id
    on conflict (visita_id, producto_id) do update set ingresado = excluded.ingresado;
    perform set_config('maboli.visita', '', true);
  end if;
  select coalesce(frecuencia_visita_dias, param_int('frecuencia_visita_def', 7)) into frec from sucursales where id = v.sucursal_id;
  perform set_config('maboli.visita', 'si', true);
  update visitas set estado = 'finalizada', fin = now(), proxima_visita = coalesce(p_proxima, v.fecha + frec),
         observaciones = coalesce(p_observaciones, observaciones) where id = p_visita;
  perform set_config('maboli.visita', '', true);
  update sucursales set ultimo_perchado = greatest(coalesce(ultimo_perchado, v.fecha), v.fecha),
         ultimo_inventario = case when v.tipo in ('inventario','ambos') then greatest(coalesce(ultimo_inventario, v.fecha), v.fecha) else ultimo_inventario end
   where id = v.sucursal_id;
end $$;

-- Cambiar la fecha también mueve la del último inventario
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
    update sucursales set
      ultimo_perchado = (select max(fecha) from visitas where sucursal_id = v.sucursal_id and estado = 'finalizada'),
      ultimo_inventario = (select max(fecha) from visitas where sucursal_id = v.sucursal_id and estado = 'finalizada' and tipo in ('inventario','ambos'))
     where id = v.sucursal_id;
    if v.pedido_entregado is not null then
      update pedidos set entregado_en = least(momento_de(p_fecha) + interval '1 minute', now()) where id = v.pedido_entregado and estado <> 'cancelado';
    end if;
  end if;
  perform set_config('maboli.visita', '', true);
  if v.estado = 'en_curso' and v.tipo <> 'perchado' then perform visita_calcular(p_visita); end if;
end $$;

grant execute on function public.visita_finalizar(uuid, date, text), public.visita_cambiar_fecha(uuid, date), public.visita_calcular(uuid) to authenticated;
revoke all on function public.visita_finalizar(uuid, date, text), public.visita_cambiar_fecha(uuid, date) from anon;
