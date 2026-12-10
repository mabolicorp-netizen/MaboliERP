-- =====================================================================
-- Maboli ERP · Fase 4
-- Visitas e inventario de percha, sugeridos de reposición, distribución
-- (rutas, despacho parcial, comprobantes de entrega) y devoluciones.
-- Requiere 0001 a 0004. Ejecutar una sola vez en Supabase.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('dias_seguridad_percha',   '3',  'Días extra de producto en percha para no quedarse sin stock entre visitas'),
  ('tope_devolucion_pct',     '10', 'Si una sucursal devuelve más de este % de un producto, el sugerido se reduce'),
  ('dias_historial_rotacion', '90', 'Días de historial para calcular rotación y devoluciones'),
  ('frecuencia_visita_def',   '7',  'Días entre visitas si la sucursal no tiene frecuencia')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------
-- 1. Visitas e inventario de percha
-- ---------------------------------------------------------------------
create table public.visitas (
  id             uuid primary key default gen_random_uuid(),   -- lo genera el celular (evita duplicados sin conexión)
  sucursal_id    uuid not null references public.sucursales(id),
  fecha          date not null default public.hoy_ec(),
  inicio         timestamptz not null default now(),
  fin            timestamptz,
  estado         text not null default 'en_curso' check (estado in ('en_curso','finalizada','anulada')),
  usuario        uuid default auth.uid(),
  observaciones  text,
  proxima_visita date,
  pedido_id      uuid references public.pedidos(id),
  creado         timestamptz not null default now()
);
create index on public.visitas (sucursal_id, inicio desc);

create table public.visita_items (
  visita_id    uuid not null references public.visitas(id) on delete cascade,
  producto_id  uuid not null references public.productos(id),
  percha       int not null default 0 check (percha >= 0),
  bodega       int not null default 0 check (bodega >= 0),
  vence_proximo date,                     -- la fecha de vencimiento más cercana vista en percha
  por_vencer   int not null default 0 check (por_vencer >= 0),
  inv_anterior int,
  entregado    int,
  devuelto     int,
  dias         int,
  rotacion_dia numeric(10,3),
  sugerido     int,
  aprobado     int check (aprobado >= 0),
  nota         text,
  primary key (visita_id, producto_id)
);

create table public.visita_fotos (
  id         uuid primary key default gen_random_uuid(),
  visita_id  uuid not null references public.visitas(id) on delete cascade,
  path       text not null,
  nota       text,
  creado     timestamptz not null default now()
);

-- Espacio de exhibición negociado por sucursal y producto (tope del sugerido)
create table public.percha_capacidad (
  sucursal_id uuid not null references public.sucursales(id) on delete cascade,
  producto_id uuid not null references public.productos(id) on delete cascade,
  capacidad   int not null check (capacidad >= 0),
  primary key (sucursal_id, producto_id)
);

-- Una visita finalizada ya no se modifica
create or replace function public.visita_bloqueo() returns trigger language plpgsql as $$
declare est text;
begin
  if current_setting('maboli.visita', true) = 'si' then return coalesce(new, old); end if;
  if tg_table_name = 'visitas' then
    if tg_op = 'DELETE' then est := old.estado;
    elsif old.estado = 'finalizada' and (new.estado <> old.estado or new.sucursal_id <> old.sucursal_id or new.fecha <> old.fecha) then est := 'finalizada';
    end if;
    if est = 'finalizada' then raise exception 'La visita ya está finalizada'; end if;
    return coalesce(new, old);
  end if;
  select estado into est from visitas where id = coalesce(new.visita_id, old.visita_id);
  if est = 'finalizada' then raise exception 'La visita ya está finalizada'; end if;
  return coalesce(new, old);
end $$;
create trigger visitas_bloqueo before update or delete on public.visitas for each row execute function public.visita_bloqueo();
create trigger visita_items_bloqueo before insert or update or delete on public.visita_items for each row execute function public.visita_bloqueo();

-- ---------------------------------------------------------------------
-- 2. Devoluciones (no regresan al inventario comercializable)
-- ---------------------------------------------------------------------
create table public.devoluciones (
  id             uuid primary key default gen_random_uuid(),
  fecha          date not null default public.hoy_ec(),
  sucursal_id    uuid not null references public.sucursales(id),
  producto_id    uuid not null references public.productos(id),
  lote           text,
  vencimiento    date,
  cantidad       int not null check (cantidad > 0),
  motivo         text not null check (motivo in ('vencido','por_vencer','empaque_danado','producto_danado','baja_rotacion','error_pedido','transporte','calidad','otro')),
  valor_unitario numeric(12,4) not null default 0 check (valor_unitario >= 0),
  destino        text not null default 'pendiente' check (destino in ('pendiente','destruido','reproceso','donacion','otro')),
  nota_credito   text,
  nc_estado      text not null default 'pendiente' check (nc_estado in ('no_aplica','pendiente','emitida','aplicada')),
  visita_id      uuid references public.visitas(id) on delete set null,
  foto_path      text,
  observaciones  text,
  es_prueba      boolean not null default false,
  registrado_por uuid default auth.uid(),
  creado         timestamptz not null default now(),
  actualizado    timestamptz not null default now()
);
create index on public.devoluciones (sucursal_id, producto_id, fecha);
create trigger devoluciones_tocar before update on public.devoluciones for each row execute function public.tocar();

create view public.v_devoluciones with (security_invoker = true) as
select d.*, round(d.cantidad * d.valor_unitario, 2) as valor, s.nombre as sucursal_nombre, s.cadena_id, c.nombre as cadena_nombre,
       p.nombre_comercial, p.codigo_interno
from public.devoluciones d join public.sucursales s on s.id = d.sucursal_id join public.cadenas c on c.id = s.cadena_id
join public.productos p on p.id = d.producto_id;

-- Unidades despachadas por sucursal y producto (para rotación y % de devolución)
create view public.v_entregas_sucursal as
select pe.sucursal_id, m.producto_id, m.creado as momento, m.fecha, -m.cantidad as cantidad, pe.id as pedido_id
from public.producto_movimientos m join public.pedidos pe on pe.id = m.pedido_id
where m.tipo = 'despacho' and pe.sucursal_id is not null
  and (public.tiene_permiso('visitas') or public.tiene_permiso('devoluciones') or public.tiene_permiso('inventario'));

-- Incidencia de devoluciones en los últimos N días
create view public.v_devolucion_incidencia as
with ent as (
  select sucursal_id, producto_id, sum(cantidad) as entregado from public.v_entregas_sucursal
  where fecha >= public.hoy_ec() - public.param_int('dias_historial_rotacion', 90) group by 1, 2),
dev as (
  select sucursal_id, producto_id, sum(cantidad) as devuelto, round(sum(cantidad * valor_unitario), 2) as valor
  from public.devoluciones where fecha >= public.hoy_ec() - public.param_int('dias_historial_rotacion', 90) group by 1, 2)
select coalesce(e.sucursal_id, d.sucursal_id) as sucursal_id, coalesce(e.producto_id, d.producto_id) as producto_id,
       coalesce(e.entregado, 0)::int as entregado, coalesce(d.devuelto, 0)::int as devuelto, coalesce(d.valor, 0) as valor,
       case when coalesce(e.entregado, 0) > 0 then round(coalesce(d.devuelto, 0) * 100.0 / e.entregado, 1) end as tasa_pct
from ent e full join dev d on d.sucursal_id = e.sucursal_id and d.producto_id = e.producto_id
where public.tiene_permiso('devoluciones') or public.tiene_permiso('visitas');

-- ---------------------------------------------------------------------
-- 3. Cálculo de rotación y sugerido de reposición
-- ---------------------------------------------------------------------
-- Rotación = (inventario anterior + entregas − inventario actual − devoluciones) / días.
-- Sugerido = rotación × (días hasta la próxima visita + días de seguridad), con topes por
-- espacio de percha y vida útil, reducido si hay muchas devoluciones, menos lo que hay y lo ya pedido.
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
  select * into ant from visitas where sucursal_id = v.sucursal_id and estado = 'finalizada' and inicio < v.inicio order by inicio desc limit 1;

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
      where v2.sucursal_id = s.id and v2.estado = 'finalizada' and vi2.producto_id = r.producto_id and vi2.rotacion_dia is not null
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
    select coalesce(sum(i.cantidad - i.despachado), 0) into pend from pedido_items i join pedidos pe on pe.id = i.pedido_id
      where pe.sucursal_id = s.id and i.producto_id = r.producto_id and estado_reserva(pe.estado);
    sug := greatest(0, ceil(obj - actual - pend))::int;
    update visita_items set inv_anterior = inv_ant, entregado = ent, devuelto = dev, dias = case when ant.id is null then null else n_dias end,
           rotacion_dia = round(rot, 3), sugerido = sug
     where visita_id = p_visita and producto_id = r.producto_id;
  end loop;
  return query select * from visita_items where visita_id = p_visita;
end $$;

create or replace function public.visita_finalizar(p_visita uuid, p_proxima date default null, p_observaciones text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v visitas; frec int;
begin
  if not tiene_permiso('visitas', true) then raise exception 'No tienes permiso para registrar visitas'; end if;
  select * into v from visitas where id = p_visita for update;
  if not found then raise exception 'Visita no encontrada'; end if;
  if v.estado <> 'en_curso' then raise exception 'La visita ya está %', v.estado; end if;
  perform visita_calcular(p_visita);
  update visita_items set aprobado = coalesce(aprobado, sugerido) where visita_id = p_visita;
  select coalesce(frecuencia_visita_dias, param_int('frecuencia_visita_def', 7)) into frec from sucursales where id = v.sucursal_id;
  update visitas set estado = 'finalizada', fin = now(), proxima_visita = coalesce(p_proxima, v.fecha + frec),
         observaciones = coalesce(p_observaciones, observaciones) where id = p_visita;
  update sucursales set ultimo_perchado = greatest(coalesce(ultimo_perchado, v.fecha), v.fecha) where id = v.sucursal_id;
end $$;

-- Cambiar lo aprobado de un sugerido ya finalizado (antes de convertirlo en pedido)
create or replace function public.visita_aprobar(p_visita uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare it jsonb; v visitas;
begin
  if not tiene_permiso('visitas', true) then raise exception 'No tienes permiso'; end if;
  select * into v from visitas where id = p_visita;
  if v.pedido_id is not null then raise exception 'Este sugerido ya se convirtió en pedido'; end if;
  perform set_config('maboli.visita', 'si', true);
  for it in select * from jsonb_array_elements(p_items) loop
    update visita_items set aprobado = greatest(0, (it->>'aprobado')::int) where visita_id = p_visita and producto_id = (it->>'producto_id')::uuid;
  end loop;
  perform set_config('maboli.visita', '', true);
end $$;

create or replace function public.visita_vincular_pedido(p_visita uuid, p_pedido uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not tiene_permiso('pedidos', true) then raise exception 'No tienes permiso'; end if;
  perform set_config('maboli.visita', 'si', true);
  update visitas set pedido_id = p_pedido where id = p_visita and pedido_id is null;
  perform set_config('maboli.visita', '', true);
end $$;

-- La próxima visita programada manda sobre la frecuencia
create or replace view public.v_sucursales with (security_invoker = true) as
select s.*,
       c.nombre as cadena_nombre,
       coalesce(s.plazo_pago_dias, c.plazo_pago_dias) as plazo_pago_efectivo,
       coalesce((select v.proxima_visita from public.visitas v where v.sucursal_id = s.id and v.estado = 'finalizada' order by v.inicio desc limit 1),
                case when s.ultimo_perchado is not null and s.frecuencia_visita_dias is not null
                     then s.ultimo_perchado + s.frecuencia_visita_dias end) as proximo_perchado
from public.sucursales s join public.cadenas c on c.id = s.cadena_id;

-- ---------------------------------------------------------------------
-- 4. Pedidos desde sugeridos, despacho parcial
-- ---------------------------------------------------------------------
alter table public.pedidos drop constraint if exists pedidos_origen_check;
alter table public.pedidos add constraint pedidos_origen_check check (origen in ('manual','pdf','sugerido'));

-- Despachar sólo algunas cantidades. p_items = [{item_id, cantidad}]
create or replace function public.pedido_despachar_parcial(p_pedido uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare pe pedidos; it jsonb; i pedido_items; q int; minimo int; hubo boolean := false;
begin
  if not (tiene_permiso('pedidos', true) or tiene_permiso('distribucion', true)) then raise exception 'No tienes permiso para despachar'; end if;
  select * into pe from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not estado_reserva(pe.estado) then raise exception 'Este pedido ya fue despachado o cancelado'; end if;
  select vida_util_minima_dias into minimo from cadenas where id = pe.cadena_id;
  perform set_config('maboli.despachando', 'si', true);
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'cantidad')::int;
    continue when q is null or q <= 0;
    select * into i from pedido_items where id = (it->>'item_id')::uuid and pedido_id = p_pedido for update;
    if not found then raise exception 'Línea no encontrada'; end if;
    if q > i.cantidad - i.despachado then raise exception 'Se intenta despachar más de lo pendiente'; end if;
    perform _producto_salida(i.producto_id, q, 'despacho', 'Pedido ' || pe.numero || ' (parcial)', p_pedido, null,
                             greatest(hoy_ec(), pe.fecha_entrega + coalesce(minimo, 0)));
    update pedido_items set despachado = despachado + q where id = i.id;
    hubo := true;
  end loop;
  if not hubo then raise exception 'Escribe al menos una cantidad'; end if;
  update pedidos set estado = case when exists (select 1 from pedido_items where pedido_id = p_pedido and despachado < cantidad)
                                   then 'en_preparacion' else 'despachado' end where id = p_pedido;
  perform set_config('maboli.despachando', '', true);
end $$;

-- Cerrar un pedido despachado en parte: lo que faltó queda registrado como diferencia y libera la reserva
create or replace function public.pedido_cerrar_parcial(p_pedido uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare pe pedidos;
begin
  if not (tiene_permiso('pedidos', true) or tiene_permiso('distribucion', true)) then raise exception 'No tienes permiso'; end if;
  select * into pe from pedidos where id = p_pedido for update;
  if not estado_reserva(pe.estado) then raise exception 'Este pedido ya fue despachado o cancelado'; end if;
  if not exists (select 1 from pedido_items where pedido_id = p_pedido and despachado > 0) then raise exception 'Aún no se despachó nada; cancélalo si no va'; end if;
  perform set_config('maboli.despachando', 'si', true);
  update pedidos set estado = 'despachado',
         observaciones = concat_ws(E'\n', observaciones, 'Cerrado con faltantes: ' || coalesce(p_motivo, 'sin motivo') ||
           ' (' || (select string_agg(p.nombre_comercial || ' ' || (i.cantidad - i.despachado), ', ') from pedido_items i join productos p on p.id = i.producto_id
                    where i.pedido_id = p_pedido and i.despachado < i.cantidad) || ')')
   where id = p_pedido;
  perform set_config('maboli.despachando', '', true);
end $$;

-- ---------------------------------------------------------------------
-- 5. Distribución: rutas y comprobantes de entrega
-- ---------------------------------------------------------------------
create table public.rutas (
  id          uuid primary key default gen_random_uuid(),
  fecha       date not null default public.hoy_ec(),
  nombre      text not null,
  zona        text,
  responsable text,
  vehiculo    text,
  estado      text not null default 'planificada' check (estado in ('planificada','en_ruta','cerrada')),
  notas       text,
  creado_por  uuid default auth.uid(),
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create trigger rutas_tocar before update on public.rutas for each row execute function public.tocar();

create table public.ruta_paradas (
  id               uuid primary key default gen_random_uuid(),
  ruta_id          uuid not null references public.rutas(id) on delete cascade,
  pedido_id        uuid not null references public.pedidos(id),
  orden            int not null default 0,
  estado           text not null default 'pendiente' check (estado in ('pendiente','entregado','con_diferencias','no_entregado')),
  recibido_por     text,
  diferencias      text,
  comprobante_path text,
  entregado_en     timestamptz,
  unique (ruta_id, pedido_id)
);

-- Confirmar la entrega en la sucursal (el pedido debe estar despachado)
create or replace function public.entrega_confirmar(p_parada uuid, p_estado text, p_recibido_por text default null,
  p_diferencias text default null, p_comprobante text default null) returns void
language plpgsql security definer set search_path = public as $$
declare pa ruta_paradas; pe pedidos;
begin
  if not tiene_permiso('distribucion', true) then raise exception 'No tienes permiso para registrar entregas'; end if;
  if p_estado not in ('entregado','con_diferencias','no_entregado') then raise exception 'Estado no válido'; end if;
  select * into pa from ruta_paradas where id = p_parada for update;
  if not found then raise exception 'Parada no encontrada'; end if;
  select * into pe from pedidos where id = pa.pedido_id for update;
  if p_estado <> 'no_entregado' and pe.estado <> 'despachado' then raise exception 'Primero despacha el pedido (descuenta de bodega)'; end if;
  if p_estado = 'con_diferencias' and coalesce(trim(p_diferencias), '') = '' then raise exception 'Describe las diferencias'; end if;
  update ruta_paradas set estado = p_estado, recibido_por = p_recibido_por, diferencias = p_diferencias,
         comprobante_path = coalesce(p_comprobante, comprobante_path), entregado_en = now() where id = p_parada;
  if p_estado <> 'no_entregado' then
    update pedidos set estado = 'entregado',
           observaciones = case when p_estado = 'con_diferencias' then concat_ws(E'\n', observaciones, 'Entrega con diferencias: ' || p_diferencias) else observaciones end
     where id = pe.id;
  end if;
  update rutas set estado = case when not exists (select 1 from ruta_paradas where ruta_id = pa.ruta_id and estado = 'pendiente') then 'cerrada' else 'en_ruta' end
   where id = pa.ruta_id;
end $$;

-- Lotes disponibles para armar el despacho (sin costos)
create view public.v_lotes_despacho as
select l.producto_id, l.id as lote_id, l.lote, l.vencimiento, l.saldo
from public.producto_lotes l
where l.saldo > 0 and l.estado = 'disponible' and (l.vencimiento is null or l.vencimiento >= public.hoy_ec())
  and (public.tiene_permiso('distribucion') or public.tiene_permiso('inventario'));

-- ---------------------------------------------------------------------
-- 6. Fotos y comprobantes
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visitas', 'visitas', false, 5242880, array['image/webp','image/jpeg','image/png','application/pdf'])
on conflict (id) do nothing;
create policy visitas_leer on storage.objects for select to authenticated
  using (bucket_id = 'visitas' and (public.tiene_permiso('visitas') or public.tiene_permiso('distribucion') or public.tiene_permiso('devoluciones')));
create policy visitas_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'visitas' and (public.tiene_permiso('visitas', true) or public.tiene_permiso('distribucion', true) or public.tiene_permiso('devoluciones', true)));

-- ---------------------------------------------------------------------
-- 7. Auditoría y seguridad
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['visitas','visita_items','visita_fotos','percha_capacidad','devoluciones','rutas','ruta_paradas'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy vis_leer on public.visitas for select to authenticated using (tiene_permiso('visitas') or tiene_permiso('pedidos'));
create policy vis_ins  on public.visitas for insert to authenticated with check (tiene_permiso('visitas', true) and estado = 'en_curso');
create policy vis_act  on public.visitas for update to authenticated using (tiene_permiso('visitas', true)) with check (tiene_permiso('visitas', true) and estado in ('en_curso','anulada'));
create policy vis_borr on public.visitas for delete to authenticated using (tiene_permiso('visitas', true) and estado = 'en_curso');
create policy vi_leer on public.visita_items for select to authenticated using (tiene_permiso('visitas') or tiene_permiso('pedidos'));
create policy vi_esc  on public.visita_items for all to authenticated using (tiene_permiso('visitas', true)) with check (tiene_permiso('visitas', true));
create policy vf_leer on public.visita_fotos for select to authenticated using (tiene_permiso('visitas'));
create policy vf_esc  on public.visita_fotos for all to authenticated using (tiene_permiso('visitas', true)) with check (tiene_permiso('visitas', true));
create policy cap_leer on public.percha_capacidad for select to authenticated using (tiene_permiso('visitas') or tiene_permiso('clientes'));
create policy cap_esc  on public.percha_capacidad for all to authenticated using (tiene_permiso('visitas', true)) with check (tiene_permiso('visitas', true));
create policy dev_leer on public.devoluciones for select to authenticated using (tiene_permiso('devoluciones') or tiene_permiso('visitas'));
create policy dev_ins  on public.devoluciones for insert to authenticated with check (tiene_permiso('devoluciones', true) or tiene_permiso('visitas', true));
create policy dev_act  on public.devoluciones for update to authenticated using (tiene_permiso('devoluciones', true)) with check (tiene_permiso('devoluciones', true));
create policy dev_borr on public.devoluciones for delete to authenticated using (tiene_permiso('devoluciones', true) and nc_estado in ('pendiente','no_aplica'));
create policy rut_leer on public.rutas for select to authenticated using (tiene_permiso('distribucion'));
create policy rut_esc  on public.rutas for all to authenticated using (tiene_permiso('distribucion', true)) with check (tiene_permiso('distribucion', true));
create policy rp_leer on public.ruta_paradas for select to authenticated using (tiene_permiso('distribucion'));
create policy rp_esc  on public.ruta_paradas for all to authenticated using (tiene_permiso('distribucion', true) and estado = 'pendiente')
  with check (tiene_permiso('distribucion', true) and estado = 'pendiente');

grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;
