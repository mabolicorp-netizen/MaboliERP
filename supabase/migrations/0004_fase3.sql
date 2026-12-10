-- =====================================================================
-- Maboli ERP · Fase 3
-- Personal (trabajadores, sueldos con vigencia, horarios, marcaciones),
-- producción (órdenes planificadas, registro diario, consumo, aprobación),
-- compras (proveedores, precios, órdenes de compra, recepción).
-- Requiere 0001, 0002 y 0003. Ejecutar una sola vez en Supabase.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('paradas_max_dia',      '6',   'Máximo de paradas por jornada (capacidad de maquinaria)'),
  ('minutos_por_parada',   '60',  'Minutos de trabajo por parada (para comparar con las horas del personal)'),
  ('horas_produccion_dia', '8',   'Horas de personal disponibles por jornada si no hay horario cargado'),
  ('semanas_planificacion','2',   'Semanas que mira el plan de producción'),
  ('dias_cobertura_compra','14',  'Días de producción que cubre el sugerido de compras')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------
-- 1. Personal
-- ---------------------------------------------------------------------
create table public.trabajadores (
  id              uuid primary key default gen_random_uuid(),
  perfil_id       uuid unique references public.perfiles(id) on delete set null,  -- su usuario para entrar
  nombre          text not null,
  cedula          text unique,
  cargo           text,
  telefono        text,
  fecha_ingreso   date,
  horas_mes_ref   numeric(6,2) not null default 80 check (horas_mes_ref > 0),
  tipo_contrato   text,
  notas           text,
  activo          boolean not null default true,
  es_prueba       boolean not null default false,
  creado          timestamptz not null default now(),
  actualizado     timestamptz not null default now()
);
create trigger trabajadores_tocar before update on public.trabajadores for each row execute function public.tocar();

-- Sueldo con historial de vigencia (no se sobrescribe)
create table public.trabajador_sueldos (
  id             uuid primary key default gen_random_uuid(),
  trabajador_id  uuid not null references public.trabajadores(id) on delete cascade,
  sueldo_mensual numeric(12,2) not null check (sueldo_mensual >= 0),
  vigente_desde  date not null default public.hoy_ec(),
  nota           text,
  creado         timestamptz not null default now(),
  unique (trabajador_id, vigente_desde)
);

create table public.horarios (
  id            uuid primary key default gen_random_uuid(),
  trabajador_id uuid not null references public.trabajadores(id) on delete cascade,
  fecha         date not null,
  hora_inicio   time not null,
  hora_fin      time not null check (hora_fin > hora_inicio),
  actividad     text,
  creado        timestamptz not null default now()
);
create index on public.horarios (fecha);

create table public.marcaciones (
  id             bigint generated always as identity primary key,
  trabajador_id  uuid not null references public.trabajadores(id) on delete cascade,
  tipo           text not null check (tipo in ('entrada','inicio_descanso','fin_descanso','salida')),
  momento        timestamptz not null default now(),
  origen         text not null default 'celular' check (origen in ('celular','manual')),
  nota           text,
  registrado_por uuid default auth.uid(),
  creado         timestamptz not null default now()
);
create index on public.marcaciones (trabajador_id, momento);

-- ¿El trabajador es el usuario actual?
create or replace function public.es_mi_trabajador(p_trabajador uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajadores where id = p_trabajador and perfil_id = auth.uid())
$$;

-- Marcar desde el celular: siempre con la hora del servidor (no se puede cambiar la hora)
create or replace function public.marcar(p_tipo text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t uuid; ult text; m timestamptz;
begin
  select id into t from trabajadores where perfil_id = auth.uid() and activo;
  if t is null then raise exception 'Tu usuario no está vinculado a una ficha de trabajador. Pídele a la administradora que lo vincule.'; end if;
  if p_tipo not in ('entrada','inicio_descanso','fin_descanso','salida') then raise exception 'Tipo no válido'; end if;
  select tipo into ult from marcaciones where trabajador_id = t
    and (momento at time zone 'America/Guayaquil')::date = hoy_ec() order by momento desc limit 1;
  if p_tipo = 'entrada' and ult in ('entrada','inicio_descanso','fin_descanso') then raise exception 'Ya marcaste entrada hoy'; end if;
  if p_tipo <> 'entrada' and ult is null then raise exception 'Primero marca la entrada'; end if;
  if p_tipo = 'fin_descanso' and ult is distinct from 'inicio_descanso' then raise exception 'No hay un descanso abierto'; end if;
  if p_tipo = 'inicio_descanso' and ult not in ('entrada','fin_descanso') then raise exception 'Primero marca la entrada'; end if;
  if p_tipo = 'salida' and ult = 'salida' then raise exception 'Ya marcaste la salida'; end if;
  insert into marcaciones (trabajador_id, tipo, origen) values (t, p_tipo, 'celular') returning momento into m;
  return m;
end $$;

-- Jornadas: minutos trabajados por día (entrada→descanso/salida, fin de descanso→salida)
create view public.v_jornadas with (security_invoker = true) as
with m as (
  select trabajador_id, tipo, momento, (momento at time zone 'America/Guayaquil')::date as fecha,
         lead(tipo) over w as sig_tipo, lead(momento) over w as sig_momento
  from public.marcaciones
  window w as (partition by trabajador_id, (momento at time zone 'America/Guayaquil')::date order by momento))
select trabajador_id, fecha,
       min(momento) filter (where tipo = 'entrada') as entrada,
       max(momento) filter (where tipo = 'salida') as salida,
       round(coalesce(sum(extract(epoch from sig_momento - momento) / 60)
             filter (where tipo in ('entrada','fin_descanso') and sig_tipo in ('salida','inicio_descanso')), 0))::int as minutos,
       bool_or(tipo in ('entrada','fin_descanso') and sig_tipo is null) as abierta
from m group by trabajador_id, fecha;

-- ---------------------------------------------------------------------
-- 2. Producción
-- ---------------------------------------------------------------------
create table public.produccion_ordenes (
  id                uuid primary key default gen_random_uuid(),
  fecha             date not null,
  producto_id       uuid not null references public.productos(id),
  receta_version_id uuid references public.receta_versiones(id),
  unidades_plan     int not null check (unidades_plan > 0),
  paradas           numeric(8,2) not null check (paradas > 0),
  estado            text not null default 'planificada' check (estado in ('planificada','aprobada','en_proceso','terminada','cancelada')),
  motivo            text,          -- pedido o reposición que la origina
  notas             text,
  creado_por        uuid default auth.uid(),
  creado            timestamptz not null default now(),
  actualizado       timestamptz not null default now()
);
create index on public.produccion_ordenes (fecha);
create trigger produccion_ordenes_tocar before update on public.produccion_ordenes for each row execute function public.tocar();

create table public.produccion_registros (
  id              uuid primary key default gen_random_uuid(),
  orden_id        uuid references public.produccion_ordenes(id),
  fecha           date not null default public.hoy_ec(),
  producto_id     uuid not null references public.productos(id),
  lote            text,
  unidades        int not null check (unidades >= 0),
  kg              numeric(10,3) check (kg >= 0),
  paradas         numeric(8,2) not null check (paradas > 0),
  merma_unidades  int not null default 0 check (merma_unidades >= 0),
  hora_inicio     time,
  hora_fin        time,
  personal        text,             -- quiénes trabajaron
  observaciones   text,
  estado          text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado')),
  motivo_rechazo  text,
  registrado_por  uuid default auth.uid(),
  aprobado_por    uuid,
  aprobado_en     timestamptz,
  creado          timestamptz not null default now()
);
create index on public.produccion_registros (fecha);

create table public.produccion_consumos (
  id          uuid primary key default gen_random_uuid(),
  registro_id uuid not null references public.produccion_registros(id) on delete cascade,
  material_id uuid not null references public.materiales(id),
  cantidad    numeric(14,3) not null check (cantidad >= 0),     -- real
  teorico     numeric(14,3),                                     -- según receta
  unique (registro_id, material_id)
);

-- Un registro aprobado ya no se modifica
create or replace function public.registro_bloqueo() returns trigger language plpgsql as $$
declare est text;
begin
  if current_setting('maboli.aprobando', true) = 'si' then return coalesce(new, old); end if;
  if tg_table_name = 'produccion_registros' then est := old.estado;
  else select estado into est from produccion_registros where id = coalesce(new.registro_id, old.registro_id); end if;
  if est is not null and est <> 'pendiente' then raise exception 'Este registro ya fue revisado y no se puede cambiar'; end if;
  return coalesce(new, old);
end $$;
create trigger produccion_registros_bloqueo before update or delete on public.produccion_registros for each row execute function public.registro_bloqueo();
create trigger produccion_consumos_bloqueo before insert or update or delete on public.produccion_consumos for each row execute function public.registro_bloqueo();

-- Aprobar: entra el producto terminado a bodega y se descuentan los ingredientes y empaques
create or replace function public.produccion_aprobar(p_registro uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r produccion_registros; c record; pr productos; total int;
begin
  if not tiene_permiso('inventario', true) then raise exception 'Sólo quien maneja inventario puede aprobar la producción'; end if;
  select * into r from produccion_registros where id = p_registro for update;
  if not found then raise exception 'Registro no encontrado'; end if;
  if r.estado <> 'pendiente' then raise exception 'Este registro ya fue revisado'; end if;
  select * into pr from productos where id = r.producto_id;
  perform set_config('maboli.aprobando', 'si', true);
  if r.unidades > 0 then
    perform producto_entrada(r.producto_id, r.unidades, coalesce(nullif(r.lote, ''), pr.codigo_interno || '-' || to_char(r.fecha, 'YYMMDD')),
                             r.fecha, null, 'produccion', 'Producción del ' || to_char(r.fecha, 'DD/MM/YYYY'));
  end if;
  for c in select * from produccion_consumos where registro_id = p_registro and cantidad > 0 loop
    perform _material_salida(c.material_id, c.cantidad, 'consumo', r.fecha, 'Producción ' || pr.codigo_interno || ' ' || to_char(r.fecha, 'DD/MM'), null, null);
  end loop;
  update produccion_registros set estado = 'aprobado', aprobado_por = auth.uid(), aprobado_en = now() where id = p_registro;
  if r.orden_id is not null then
    select coalesce(sum(unidades), 0) into total from produccion_registros where orden_id = r.orden_id and estado = 'aprobado';
    update produccion_ordenes set estado = case when total >= unidades_plan then 'terminada' else 'en_proceso' end where id = r.orden_id;
  end if;
  perform set_config('maboli.aprobando', '', true);
end $$;

create or replace function public.produccion_rechazar(p_registro uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not tiene_permiso('inventario', true) then raise exception 'Sólo quien maneja inventario puede revisar la producción'; end if;
  perform set_config('maboli.aprobando', 'si', true);
  update produccion_registros set estado = 'rechazado', motivo_rechazo = p_motivo, aprobado_por = auth.uid(), aprobado_en = now()
   where id = p_registro and estado = 'pendiente';
  if not found then raise exception 'Este registro ya fue revisado'; end if;
  perform set_config('maboli.aprobando', '', true);
end $$;

-- Materiales comprometidos por órdenes aprobadas o en proceso (lo que falta producir)
create view public.v_material_reservas as
with pend as (
  select o.id, o.receta_version_id, o.producto_id,
         greatest(0, o.unidades_plan - coalesce((select sum(unidades) from public.produccion_registros r
                                                  where r.orden_id = o.id and r.estado = 'aprobado'), 0)) as unidades_pend,
         o.paradas, o.unidades_plan
  from public.produccion_ordenes o where o.estado in ('aprobada','en_proceso'))
select material_id, sum(cantidad) as reservado from (
  select ri.material_id, ri.cantidad * pend.paradas * pend.unidades_pend / pend.unidades_plan as cantidad
  from pend join public.receta_ingredientes ri on ri.version_id = pend.receta_version_id
  union all
  select pe.material_id, pe.cantidad_por_unidad * pend.unidades_pend
  from pend join public.producto_empaques pe on pe.producto_id = pend.producto_id) x
where public.tiene_permiso('inventario') or public.tiene_permiso('produccion') or public.tiene_permiso('compras')
group by material_id;

-- ---------------------------------------------------------------------
-- 3. Compras
-- ---------------------------------------------------------------------
create table public.proveedores (
  id                 uuid primary key default gen_random_uuid(),
  nombre             text not null unique,
  ruc                text,
  contacto           text,
  telefono           text,
  email              text,
  direccion          text,
  credito_dias       int not null default 0 check (credito_dias >= 0),
  entrega_dias       int check (entrega_dias >= 0),
  calificacion       int check (calificacion between 1 and 5),
  notas              text,
  activo             boolean not null default true,
  es_prueba          boolean not null default false,
  creado             timestamptz not null default now(),
  actualizado        timestamptz not null default now()
);
create trigger proveedores_tocar before update on public.proveedores for each row execute function public.tocar();

-- Qué vende cada proveedor y a qué precio (por unidad de compra del material)
create table public.proveedor_materiales (
  proveedor_id  uuid not null references public.proveedores(id) on delete cascade,
  material_id   uuid not null references public.materiales(id) on delete cascade,
  precio        numeric(12,4) check (precio >= 0),
  actualizado   date not null default public.hoy_ec(),
  primary key (proveedor_id, material_id)
);

create sequence public.ordenes_compra_numero start 1;
create table public.ordenes_compra (
  id             uuid primary key default gen_random_uuid(),
  numero         int not null unique default nextval('public.ordenes_compra_numero'),
  proveedor_id   uuid not null references public.proveedores(id),
  fecha          date not null default public.hoy_ec(),
  fecha_esperada date,
  estado         text not null default 'borrador' check (estado in ('borrador','enviada','parcial','recibida','cancelada')),
  notas          text,
  creado_por     uuid default auth.uid(),
  creado         timestamptz not null default now(),
  actualizado    timestamptz not null default now()
);
create trigger ordenes_compra_tocar before update on public.ordenes_compra for each row execute function public.tocar();

create table public.orden_compra_items (
  id              uuid primary key default gen_random_uuid(),
  orden_id        uuid not null references public.ordenes_compra(id) on delete cascade,
  material_id     uuid not null references public.materiales(id),
  cantidad        numeric(14,3) not null check (cantidad > 0),          -- en unidad de compra
  precio_unitario numeric(12,4) not null default 0 check (precio_unitario >= 0),
  recibido        numeric(14,3) not null default 0 check (recibido >= 0),
  unique (orden_id, material_id)
);

create table public.recepciones (
  id           uuid primary key default gen_random_uuid(),
  orden_id     uuid not null references public.ordenes_compra(id),
  fecha        date not null default public.hoy_ec(),
  factura      text,
  factura_path text,
  vence_pago   date,
  total        numeric(12,2) not null default 0,
  nota         text,
  registrado_por uuid default auth.uid(),
  creado       timestamptz not null default now()
);

create or replace function public.compra_bloqueo() returns trigger language plpgsql as $$
declare est text;
begin
  if current_setting('maboli.recibiendo', true) = 'si' then return coalesce(new, old); end if;
  select estado into est from ordenes_compra where id = coalesce(new.orden_id, old.orden_id);
  if est is not null and est not in ('borrador','enviada') then raise exception 'Esta orden ya tiene recepciones y no se puede cambiar'; end if;
  return coalesce(new, old);
end $$;
create trigger orden_compra_items_bloqueo before insert or update or delete on public.orden_compra_items for each row execute function public.compra_bloqueo();

create view public.v_ordenes_compra with (security_invoker = true) as
select o.*, p.nombre as proveedor_nombre, p.credito_dias,
       coalesce(t.total, 0) as total, coalesce(t.items, 0) as items, coalesce(t.pendiente, 0) as pendiente
from public.ordenes_compra o join public.proveedores p on p.id = o.proveedor_id
left join (select orden_id, round(sum(cantidad * precio_unitario), 2) as total, count(*) as items,
                  sum(greatest(cantidad - recibido, 0)) as pendiente
           from public.orden_compra_items group by orden_id) t on t.orden_id = o.id;

-- Recepción parcial o completa: entra a inventario, actualiza costo promedio y registra la factura.
-- p_items = [{item_id, cantidad (unidad de compra), lote, vencimiento}]
create or replace function public.compra_recibir(p_orden uuid, p_items jsonb, p_factura text default null,
  p_fecha date default null, p_factura_path text default null, p_nota text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare o ordenes_compra; it jsonb; i orden_compra_items; q numeric; tot numeric := 0; rid uuid; prov proveedores; f date := coalesce(p_fecha, hoy_ec());
begin
  if not tiene_permiso('compras', true) then raise exception 'No tienes permiso para recibir compras'; end if;
  select * into o from ordenes_compra where id = p_orden for update;
  if not found then raise exception 'Orden no encontrada'; end if;
  if o.estado not in ('enviada','parcial','borrador') then raise exception 'Esta orden está %', o.estado; end if;
  select * into prov from proveedores where id = o.proveedor_id;
  perform set_config('maboli.recibiendo', 'si', true);
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'cantidad')::numeric;
    continue when q is null or q <= 0;
    select * into i from orden_compra_items where id = (it->>'item_id')::uuid and orden_id = p_orden for update;
    if not found then raise exception 'Línea no encontrada'; end if;
    perform material_entrada(i.material_id, q, true, round(q * i.precio_unitario, 4), nullif(it->>'lote', ''),
                             nullif(it->>'vencimiento', '')::date, 'compra', f,
                             'OC ' || o.numero || coalesce(' · Fact. ' || p_factura, ''), p_nota, null);
    update orden_compra_items set recibido = recibido + q where id = i.id;
    insert into proveedor_materiales (proveedor_id, material_id, precio, actualizado)
    values (o.proveedor_id, i.material_id, i.precio_unitario, f)
    on conflict (proveedor_id, material_id) do update set precio = excluded.precio, actualizado = excluded.actualizado;
    tot := tot + q * i.precio_unitario;
  end loop;
  if tot = 0 and not exists (select 1 from jsonb_array_elements(p_items) x where (x->>'cantidad')::numeric > 0) then
    raise exception 'Escribe al menos una cantidad recibida';
  end if;
  insert into recepciones (orden_id, fecha, factura, factura_path, vence_pago, total, nota)
  values (p_orden, f, p_factura, p_factura_path, f + coalesce(prov.credito_dias, 0), round(tot, 2), p_nota) returning id into rid;
  update ordenes_compra set estado = case when exists (select 1 from orden_compra_items where orden_id = p_orden and recibido < cantidad)
                                         then 'parcial' else 'recibida' end where id = p_orden;
  perform set_config('maboli.recibiendo', '', true);
  return rid;
end $$;


-- La recepción de compras (compra_recibir) también puede ingresar material a bodega
create or replace function public.material_entrada(
  p_material uuid, p_cantidad numeric, p_en_unidad_compra boolean default false,
  p_costo_total numeric default null, p_lote text default null, p_vencimiento date default null,
  p_tipo text default 'compra', p_fecha date default null, p_referencia text default null,
  p_nota text default null, p_ubicacion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  m materiales; q numeric; cu numeric; prom numeric; stock_ant numeric; v_lote uuid; f date := coalesce(p_fecha, hoy_ec());
begin
  if not (tiene_permiso('inventario', true) or current_setting('maboli.recibiendo', true) = 'si') then
    raise exception 'No tienes permiso para mover inventario'; end if;
  if p_tipo not in ('inicial','compra','ajuste_entrada') then raise exception 'Tipo de entrada no válido'; end if;
  select * into m from materiales where id = p_material for update;
  if not found or not m.activo then raise exception 'Material no encontrado o inactivo'; end if;
  q := case when p_en_unidad_compra then p_cantidad * m.factor_compra else p_cantidad end;
  if q is null or q <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  if p_costo_total is not null and p_costo_total < 0 then raise exception 'El costo no puede ser negativo'; end if;

  select coalesce(sum(saldo), 0) into stock_ant from material_lotes where material_id = p_material;
  select coalesce(costo_promedio, 0) into prom from material_costos where material_id = p_material;
  prom := coalesce(prom, 0);
  cu := case when p_costo_total is null then prom else p_costo_total / q end;

  insert into material_lotes (material_id, lote, fecha_ingreso, vencimiento, cantidad_inicial, saldo, costo_unitario, ubicacion)
  values (p_material,
          coalesce(nullif(trim(p_lote), ''), 'L' || to_char(f, 'YYMMDD') || '-' || upper(substr(md5(random()::text), 1, 4))),
          f, p_vencimiento, q, q, cu, coalesce(p_ubicacion, m.ubicacion))
  returning id into v_lote;

  insert into material_movimientos (material_id, lote_id, tipo, cantidad, costo_unitario, fecha, referencia, nota)
  values (p_material, v_lote, p_tipo, q, cu, f, p_referencia, p_nota);

  insert into material_costos (material_id, costo_promedio, ultimo_precio_compra)
  values (p_material, cu, case when p_tipo = 'compra' and p_costo_total is not null then cu * m.factor_compra end)
  on conflict (material_id) do update set
    costo_promedio = case when stock_ant + q > 0 then (stock_ant * prom + q * cu) / (stock_ant + q) else cu end,
    ultimo_precio_compra = coalesce(excluded.ultimo_precio_compra, material_costos.ultimo_precio_compra),
    actualizado = now();
  return v_lote;
end $$;

-- Lo que ya está pedido a proveedores y falta llegar (en unidad de consumo)
create view public.v_material_por_recibir as
select i.material_id, sum((i.cantidad - i.recibido) * m.factor_compra) as por_recibir
from public.orden_compra_items i join public.ordenes_compra o on o.id = i.orden_id join public.materiales m on m.id = i.material_id
where o.estado in ('enviada','parcial') and i.cantidad > i.recibido
  and (public.tiene_permiso('compras') or public.tiene_permiso('inventario'))
group by i.material_id;

-- Documentos (facturas de compra)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 5242880, array['application/pdf','image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;
create policy documentos_leer on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and (public.tiene_permiso('compras') or public.tiene_permiso('finanzas')));
create policy documentos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and public.tiene_permiso('compras', true));

-- ---------------------------------------------------------------------
-- 4. Auditoría y seguridad
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['trabajadores','trabajador_sueldos','horarios','marcaciones','produccion_ordenes','produccion_registros',
                           'produccion_consumos','proveedores','proveedor_materiales','ordenes_compra','orden_compra_items','recepciones'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Personal: la ficha propia la ve cada trabajador; todas, quien edita personal o ve finanzas
create policy trab_leer on public.trabajadores for select to authenticated
  using (perfil_id = auth.uid() or tiene_permiso('personal', true) or tiene_permiso('finanzas'));
create policy trab_esc  on public.trabajadores for all to authenticated using (tiene_permiso('personal', true)) with check (tiene_permiso('personal', true));
create policy sueldo_leer on public.trabajador_sueldos for select to authenticated
  using (es_mi_trabajador(trabajador_id) or tiene_permiso('personal', true) or tiene_permiso('finanzas'));
create policy sueldo_esc  on public.trabajador_sueldos for insert to authenticated with check (tiene_permiso('personal', true));
create policy hor_leer on public.horarios for select to authenticated
  using (es_mi_trabajador(trabajador_id) or tiene_permiso('personal') or tiene_permiso('produccion'));
create policy hor_esc  on public.horarios for all to authenticated using (tiene_permiso('personal', true)) with check (tiene_permiso('personal', true));
create policy marc_leer on public.marcaciones for select to authenticated
  using (es_mi_trabajador(trabajador_id) or tiene_permiso('personal', true) or tiene_permiso('finanzas'));
create policy marc_manual on public.marcaciones for insert to authenticated with check (tiene_permiso('personal', true) and origen = 'manual');
create policy marc_corr on public.marcaciones for update to authenticated using (tiene_permiso('personal', true)) with check (tiene_permiso('personal', true));
create policy marc_borr on public.marcaciones for delete to authenticated using (tiene_permiso('personal', true));

-- Producción
create policy po_leer on public.produccion_ordenes for select to authenticated using (tiene_permiso('produccion') or tiene_permiso('inventario'));
create policy po_esc  on public.produccion_ordenes for all to authenticated using (tiene_permiso('produccion', true) and tiene_permiso('inventario')) with check (tiene_permiso('produccion', true) and tiene_permiso('inventario'));
create policy pr_leer on public.produccion_registros for select to authenticated using (tiene_permiso('produccion') or tiene_permiso('inventario'));
create policy pr_ins  on public.produccion_registros for insert to authenticated with check (tiene_permiso('produccion', true) and estado = 'pendiente');
create policy pr_act  on public.produccion_registros for update to authenticated using (tiene_permiso('produccion', true)) with check (tiene_permiso('produccion', true) and estado = 'pendiente');
create policy pr_borr on public.produccion_registros for delete to authenticated using (tiene_permiso('produccion', true) and estado = 'pendiente');
create policy pc_leer2 on public.produccion_consumos for select to authenticated using (tiene_permiso('produccion') or tiene_permiso('inventario'));
create policy pc_esc2  on public.produccion_consumos for all to authenticated using (tiene_permiso('produccion', true)) with check (tiene_permiso('produccion', true));

-- Compras
create policy prov_leer on public.proveedores for select to authenticated using (tiene_permiso('compras') or tiene_permiso('inventario'));
create policy prov_esc  on public.proveedores for all to authenticated using (tiene_permiso('compras', true)) with check (tiene_permiso('compras', true));
create policy pm_leer2 on public.proveedor_materiales for select to authenticated using (tiene_permiso('compras'));
create policy pm_esc2  on public.proveedor_materiales for all to authenticated using (tiene_permiso('compras', true)) with check (tiene_permiso('compras', true));
create policy oc_leer on public.ordenes_compra for select to authenticated using (tiene_permiso('compras') or tiene_permiso('finanzas'));
create policy oc_esc  on public.ordenes_compra for all to authenticated using (tiene_permiso('compras', true)) with check (tiene_permiso('compras', true));
create policy oci_leer on public.orden_compra_items for select to authenticated using (tiene_permiso('compras') or tiene_permiso('finanzas'));
create policy oci_esc  on public.orden_compra_items for all to authenticated using (tiene_permiso('compras', true)) with check (tiene_permiso('compras', true));
create policy rec_leer2 on public.recepciones for select to authenticated using (tiene_permiso('compras') or tiene_permiso('finanzas'));

grant usage on sequence public.ordenes_compra_numero to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;
