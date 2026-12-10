-- =====================================================================
-- Maboli ERP · Fase 2
-- Materias primas, empaques e insumos (lotes, movimientos, costo promedio),
-- productos terminados por lote (FEFO, reservado, disponible, por vencer),
-- recetas con versiones y costos, pedidos manuales e importados.
-- Requiere 0001 y 0002. Ejecutar una sola vez en Supabase (SQL Editor > Run).
-- =====================================================================

set timezone = 'America/Guayaquil';

-- Fecha de hoy en Ecuador (el servidor de Supabase trabaja en UTC)
create or replace function public.hoy_ec() returns date
language sql stable as $$ select (now() at time zone 'America/Guayaquil')::date $$;

create or replace function public.param_int(p_clave text, p_defecto int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (valor #>> '{}')::int from parametros where clave = p_clave), p_defecto)
$$;

insert into public.parametros (clave, valor, descripcion) values
  ('iva_porcentaje', '15', 'IVA aplicado a los pedidos (%)')
on conflict (clave) do nothing;

-- Vida útil mínima que exige cada cliente al recibir (FEFO respeta esta condición)
alter table public.cadenas add column if not exists vida_util_minima_dias int not null default 0
  check (vida_util_minima_dias >= 0);

-- ---------------------------------------------------------------------
-- 1. Materias primas, empaques e insumos
-- ---------------------------------------------------------------------
create table public.materiales (
  id                     uuid primary key default gen_random_uuid(),
  tipo                   text not null check (tipo in ('materia_prima','empaque','insumo','limpieza')),
  codigo                 text unique,
  nombre                 text not null,
  unidad                 text not null,                    -- unidad de consumo: g, ml, unidad…
  unidad_compra          text,                             -- ej. "saco 50 kg"
  factor_compra          numeric(14,4) not null default 1 check (factor_compra > 0), -- unidades de consumo por unidad de compra
  stock_minimo           numeric(14,3) not null default 0 check (stock_minimo >= 0),
  stock_maximo           numeric(14,3) check (stock_maximo is null or stock_maximo >= stock_minimo),
  ubicacion              text,
  proveedor              text,
  tiempo_reposicion_dias int check (tiempo_reposicion_dias >= 0),
  activo                 boolean not null default true,
  es_prueba              boolean not null default false,
  creado                 timestamptz not null default now(),
  actualizado            timestamptz not null default now(),
  unique (tipo, nombre)
);
create trigger materiales_tocar before update on public.materiales for each row execute function public.tocar();

-- Costos aparte: quien no tiene permiso de costos no los ve
create table public.material_costos (
  material_id          uuid primary key references public.materiales(id) on delete cascade,
  costo_promedio       numeric(16,6) not null default 0 check (costo_promedio >= 0), -- por unidad de consumo
  ultimo_precio_compra numeric(14,4),                                                -- por unidad de compra
  actualizado          timestamptz not null default now()
);

create table public.material_lotes (
  id               uuid primary key default gen_random_uuid(),
  material_id      uuid not null references public.materiales(id),
  lote             text not null,
  fecha_ingreso    date not null default public.hoy_ec(),
  vencimiento      date,
  cantidad_inicial numeric(14,3) not null check (cantidad_inicial > 0),
  saldo            numeric(14,3) not null check (saldo >= 0),
  costo_unitario   numeric(16,6) not null default 0 check (costo_unitario >= 0),
  ubicacion        text,
  creado           timestamptz not null default now()
);
create index on public.material_lotes (material_id) where saldo > 0;

-- Historial: sólo se agregan filas (las correcciones son ajustes)
create table public.material_movimientos (
  id             bigint generated always as identity primary key,
  material_id    uuid not null references public.materiales(id),
  lote_id        uuid references public.material_lotes(id),
  tipo           text not null check (tipo in ('inicial','compra','ajuste_entrada','consumo','merma','ajuste_salida','devolucion_proveedor','baja')),
  cantidad       numeric(14,3) not null check (cantidad <> 0),   -- + entra, − sale (unidades de consumo)
  costo_unitario numeric(16,6),
  fecha          date not null default public.hoy_ec(),
  referencia     text,
  nota           text,
  usuario        uuid default auth.uid(),
  creado         timestamptz not null default now()
);
create index on public.material_movimientos (material_id, creado desc);

create view public.v_materiales with (security_invoker = true) as
select m.*,
       coalesce(s.stock, 0) as stock,
       s.proximo_vencimiento,
       coalesce(s.stock, 0) < m.stock_minimo as bajo_minimo
from public.materiales m
left join (select material_id, sum(saldo) as stock,
                  min(vencimiento) filter (where saldo > 0) as proximo_vencimiento
           from public.material_lotes group by material_id) s on s.material_id = m.id;

-- Entrada (compra, inventario inicial o ajuste). Crea un lote y recalcula el costo promedio ponderado.
create or replace function public.material_entrada(
  p_material uuid, p_cantidad numeric, p_en_unidad_compra boolean default false,
  p_costo_total numeric default null, p_lote text default null, p_vencimiento date default null,
  p_tipo text default 'compra', p_fecha date default null, p_referencia text default null,
  p_nota text default null, p_ubicacion text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  m materiales; q numeric; cu numeric; prom numeric; stock_ant numeric; v_lote uuid; f date := coalesce(p_fecha, hoy_ec());
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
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

-- Salida interna (sin revisar permisos): primero lo que vence antes (FEFO)
create or replace function public._material_salida(
  p_material uuid, p_cantidad numeric, p_tipo text, p_fecha date, p_referencia text, p_nota text, p_lote uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; resta numeric := p_cantidad; toma numeric; total numeric; prom numeric; nom text;
begin
  if p_tipo not in ('consumo','merma','ajuste_salida','devolucion_proveedor','baja') then raise exception 'Tipo de salida no válido'; end if;
  if p_cantidad is null or p_cantidad <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  select coalesce(sum(saldo), 0) into total from material_lotes
   where material_id = p_material and saldo > 0 and (p_lote is null or id = p_lote);
  if total < p_cantidad then
    select nombre into nom from materiales where id = p_material;
    raise exception 'Stock insuficiente de %: hay %, se piden %', nom, total, p_cantidad;
  end if;
  select coalesce(costo_promedio, 0) into prom from material_costos where material_id = p_material;
  for r in select id, saldo from material_lotes
           where material_id = p_material and saldo > 0 and (p_lote is null or id = p_lote)
           order by vencimiento nulls last, fecha_ingreso, creado for update loop
    exit when resta <= 0;
    toma := least(r.saldo, resta);
    update material_lotes set saldo = saldo - toma where id = r.id;
    insert into material_movimientos (material_id, lote_id, tipo, cantidad, costo_unitario, fecha, referencia, nota)
    values (p_material, r.id, p_tipo, -toma, coalesce(prom, 0), coalesce(p_fecha, hoy_ec()), p_referencia, p_nota);
    resta := resta - toma;
  end loop;
end $$;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;

create or replace function public.material_salida(
  p_material uuid, p_cantidad numeric, p_tipo text default 'consumo', p_fecha date default null,
  p_referencia text default null, p_nota text default null, p_lote uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
  perform _material_salida(p_material, p_cantidad, p_tipo, p_fecha, p_referencia, p_nota, p_lote);
end $$;

-- Conteo físico: deja el stock en la cantidad contada con un ajuste documentado
create or replace function public.material_conteo(p_material uuid, p_contado numeric, p_nota text default null)
returns numeric language plpgsql security definer set search_path = public as $$
declare actual numeric; dif numeric;
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'El conteo no puede ser negativo'; end if;
  select coalesce(sum(saldo), 0) into actual from material_lotes where material_id = p_material;
  dif := p_contado - actual;
  if dif > 0 then
    perform material_entrada(p_material, dif, false, null, null, null, 'ajuste_entrada', null, 'Conteo físico', p_nota);
  elsif dif < 0 then
    perform _material_salida(p_material, -dif, 'ajuste_salida', null, 'Conteo físico', p_nota, null);
  end if;
  return dif;
end $$;

-- ---------------------------------------------------------------------
-- 2. Recetas y fichas técnicas (con versiones)
-- ---------------------------------------------------------------------
create table public.recetas (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null unique,
  linea_id    uuid references public.lineas(id),
  sabor_id    uuid references public.sabores(id),
  descripcion text,
  activo      boolean not null default true,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create trigger recetas_tocar before update on public.recetas for each row execute function public.tocar();

alter table public.productos
  add constraint productos_receta_fk foreign key (receta_id) references public.recetas(id) on delete set null;

create table public.receta_versiones (
  id              uuid primary key default gen_random_uuid(),
  receta_id       uuid not null references public.recetas(id) on delete cascade,
  version         int not null,
  estado          text not null default 'borrador' check (estado in ('borrador','vigente','historica')),
  masa_kg_parada  numeric(10,3) not null check (masa_kg_parada > 0),     -- kg de masa por parada
  merma_pct       numeric(5,2) not null default 0 check (merma_pct >= 0 and merma_pct < 100),
  procedimiento   text,
  temperatura     text,
  tiempo_min      int check (tiempo_min >= 0),
  notas           text,
  vigente_desde   date,
  creado_por      uuid default auth.uid(),
  creado          timestamptz not null default now(),
  unique (receta_id, version)
);
create unique index receta_una_vigente  on public.receta_versiones (receta_id) where estado = 'vigente';
create unique index receta_un_borrador  on public.receta_versiones (receta_id) where estado = 'borrador';

create table public.receta_ingredientes (
  id          uuid primary key default gen_random_uuid(),
  version_id  uuid not null references public.receta_versiones(id) on delete cascade,
  material_id uuid not null references public.materiales(id),
  cantidad    numeric(14,3) not null check (cantidad > 0),   -- por parada, en la unidad del material
  nota        text,
  unique (version_id, material_id)
);

-- Mano de obra, energía e indirectos por parada (sólo con permiso de costos)
create table public.receta_version_costos (
  version_id       uuid primary key references public.receta_versiones(id) on delete cascade,
  mano_obra_parada numeric(12,4) not null default 0 check (mano_obra_parada >= 0),
  energia_parada   numeric(12,4) not null default 0 check (energia_parada >= 0),
  indirectos_parada numeric(12,4) not null default 0 check (indirectos_parada >= 0)
);

-- Empaques que usa cada unidad de producto terminado
create table public.producto_empaques (
  producto_id         uuid not null references public.productos(id) on delete cascade,
  material_id         uuid not null references public.materiales(id),
  cantidad_por_unidad numeric(12,4) not null check (cantidad_por_unidad > 0),
  primary key (producto_id, material_id)
);

-- Una versión vigente o histórica no se modifica: se crea una nueva
create or replace function public.receta_bloqueo() returns trigger language plpgsql as $$
declare est text;
begin
  if tg_table_name = 'receta_versiones' then
    if old.estado <> 'borrador' and (to_jsonb(new) - 'estado') <> (to_jsonb(old) - 'estado') then
      raise exception 'Esta versión ya fue aprobada y no se puede cambiar. Crea una versión nueva.';
    end if;
    if old.estado = 'historica' and new.estado <> 'historica' then
      raise exception 'Una versión histórica no vuelve a estar vigente; crea una versión nueva.';
    end if;
    return new;
  end if;
  select estado into est from receta_versiones where id = coalesce(new.version_id, old.version_id);
  if est is distinct from 'borrador' and est is not null then
    raise exception 'Esta versión ya fue aprobada y no se puede cambiar. Crea una versión nueva.';
  end if;
  return coalesce(new, old);
end $$;
create trigger receta_versiones_bloqueo before update on public.receta_versiones for each row execute function public.receta_bloqueo();
create trigger receta_ingredientes_bloqueo before insert or update or delete on public.receta_ingredientes for each row execute function public.receta_bloqueo();
create trigger receta_version_costos_bloqueo before insert or update or delete on public.receta_version_costos for each row execute function public.receta_bloqueo();

create or replace function public.receta_aprobar(p_version uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not tiene_permiso('recetas', true) then raise exception 'No tienes permiso para aprobar recetas'; end if;
  select receta_id into rid from receta_versiones where id = p_version and estado = 'borrador';
  if rid is null then raise exception 'Sólo se aprueba un borrador'; end if;
  if not exists (select 1 from receta_ingredientes where version_id = p_version) then
    raise exception 'Agrega al menos un ingrediente antes de aprobar';
  end if;
  update receta_versiones set estado = 'historica' where receta_id = rid and estado = 'vigente';
  update receta_versiones set estado = 'vigente', vigente_desde = hoy_ec() where id = p_version;
end $$;

-- Copia la versión vigente (o la última) en un borrador nuevo
create or replace function public.receta_nueva_version(p_receta uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare base receta_versiones; nueva uuid; n int;
begin
  if not tiene_permiso('recetas', true) then raise exception 'No tienes permiso para editar recetas'; end if;
  select id into nueva from receta_versiones where receta_id = p_receta and estado = 'borrador';
  if nueva is not null then return nueva; end if;
  select * into base from receta_versiones where receta_id = p_receta order by (estado = 'vigente') desc, version desc limit 1;
  select coalesce(max(version), 0) + 1 into n from receta_versiones where receta_id = p_receta;
  insert into receta_versiones (receta_id, version, masa_kg_parada, merma_pct, procedimiento, temperatura, tiempo_min, notas)
  values (p_receta, n, coalesce(base.masa_kg_parada, 1), coalesce(base.merma_pct, 0), base.procedimiento, base.temperatura, base.tiempo_min, base.notas)
  returning id into nueva;
  if base.id is not null then
    insert into receta_ingredientes (version_id, material_id, cantidad, nota)
      select nueva, material_id, cantidad, nota from receta_ingredientes where version_id = base.id;
    insert into receta_version_costos (version_id, mano_obra_parada, energia_parada, indirectos_parada)
      select nueva, mano_obra_parada, energia_parada, indirectos_parada from receta_version_costos where version_id = base.id;
  end if;
  return nueva;
end $$;

-- Costo calculado de cada producto con receta vigente
create view public.v_costos_productos with (security_invoker = true) as
with ing as (
  select ri.version_id,
         sum(ri.cantidad * coalesce(mc.costo_promedio, 0)) as costo_ingredientes,
         count(*) filter (where coalesce(mc.costo_promedio, 0) = 0) as ingredientes_sin_costo
  from public.receta_ingredientes ri left join public.material_costos mc on mc.material_id = ri.material_id
  group by ri.version_id),
emp as (
  select pe.producto_id,
         sum(pe.cantidad_por_unidad * coalesce(mc.costo_promedio, 0)) as costo_empaque_unidad
  from public.producto_empaques pe left join public.material_costos mc on mc.material_id = pe.material_id
  group by pe.producto_id),
base as (
  select p.id as producto_id, p.nombre_comercial, p.codigo_interno, p.gramaje_g, p.sabor_id,
         r.id as receta_id, r.nombre as receta, v.id as version_id, v.version, v.masa_kg_parada, v.merma_pct,
         round(v.masa_kg_parada * (1 - v.merma_pct / 100), 3) as kg_utiles,
         case when p.gramaje_g > 0 then floor(v.masa_kg_parada * (1 - v.merma_pct / 100) * 1000 / p.gramaje_g) end as unidades_parada,
         coalesce(ing.costo_ingredientes, 0) as costo_ingredientes, coalesce(ing.ingredientes_sin_costo, 0) as ingredientes_sin_costo,
         coalesce(c.mano_obra_parada, 0) as mano_obra_parada, coalesce(c.energia_parada, 0) as energia_parada,
         coalesce(c.indirectos_parada, 0) as indirectos_parada,
         coalesce(emp.costo_empaque_unidad, 0) as costo_empaque_unidad,
         pc.costo_fabricacion as costo_registrado
  from public.productos p
  join public.recetas r on r.id = p.receta_id
  left join public.receta_versiones v on v.receta_id = r.id and v.estado = 'vigente'
  left join ing on ing.version_id = v.id
  left join public.receta_version_costos c on c.version_id = v.id
  left join emp on emp.producto_id = p.id
  left join public.producto_costos pc on pc.producto_id = p.id)
select base.*,
       costo_ingredientes + mano_obra_parada + energia_parada + indirectos_parada as costo_parada,
       case when kg_utiles > 0 then round((costo_ingredientes + mano_obra_parada + energia_parada + indirectos_parada) / kg_utiles, 4) end as costo_kg,
       case when unidades_parada > 0 then round((costo_ingredientes + mano_obra_parada + energia_parada + indirectos_parada) / unidades_parada + costo_empaque_unidad, 4) end as costo_unitario
from base;

-- ---------------------------------------------------------------------
-- 3. Pedidos
-- ---------------------------------------------------------------------
create table public.pedidos (
  id            uuid primary key default gen_random_uuid(),
  numero        text not null,
  origen        text not null default 'manual' check (origen in ('manual','pdf')),
  cadena_id     uuid not null references public.cadenas(id),
  sucursal_id   uuid references public.sucursales(id),
  fecha_pedido  date not null default public.hoy_ec(),
  fecha_entrega date not null,
  estado        text not null default 'recibido' check (estado in
                ('recibido','pendiente_produccion','en_preparacion','listo_despacho','despachado','entregado','facturado','cobrado','cancelado')),
  iva_pct       numeric(5,2) not null default 15 check (iva_pct >= 0),
  observaciones text,
  archivo_hash  text,
  es_prueba     boolean not null default false,
  creado_por    uuid default auth.uid(),
  creado        timestamptz not null default now(),
  actualizado   timestamptz not null default now(),
  unique (cadena_id, numero),
  check (fecha_entrega >= fecha_pedido)
);
create unique index pedidos_archivo_unico on public.pedidos (archivo_hash) where archivo_hash is not null;
create trigger pedidos_tocar before update on public.pedidos for each row execute function public.tocar();

create table public.pedido_items (
  id               uuid primary key default gen_random_uuid(),
  pedido_id        uuid not null references public.pedidos(id) on delete cascade,
  producto_id      uuid not null references public.productos(id),
  codigo_comercial text,
  cantidad         int not null check (cantidad > 0),
  precio_unitario  numeric(12,4) not null default 0 check (precio_unitario >= 0),
  descuento_pct    numeric(5,2) not null default 0 check (descuento_pct >= 0 and descuento_pct <= 100),
  despachado       int not null default 0 check (despachado >= 0 and despachado <= cantidad),
  unique (pedido_id, producto_id)
);

-- Estados que reservan inventario
create or replace function public.estado_reserva(e text) returns boolean language sql immutable as $$
  select e in ('recibido','pendiente_produccion','en_preparacion','listo_despacho')
$$;

-- Reglas de estado: no se marca despachado sin despachar, no se cancela lo ya despachado
create or replace function public.pedido_reglas() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.estado <> old.estado then
    if not estado_reserva(old.estado) and estado_reserva(new.estado) then
      raise exception 'Un pedido despachado no vuelve a un estado anterior';
    end if;
    if old.estado in ('despachado','entregado','facturado','cobrado') and new.estado = 'cancelado' then
      raise exception 'Un pedido despachado no se cancela; registra una devolución';
    end if;
    if old.estado = 'cancelado' then raise exception 'Un pedido cancelado no se reactiva; crea uno nuevo'; end if;
    if new.estado in ('despachado','entregado','facturado','cobrado') and estado_reserva(old.estado)
       and current_setting('maboli.despachando', true) is distinct from 'si' then
      raise exception 'Usa el botón "Despachar" para descontar el inventario';
    end if;
  end if;
  return new;
end $$;
create trigger pedidos_reglas before update on public.pedidos for each row execute function public.pedido_reglas();

create or replace function public.pedido_items_reglas() returns trigger language plpgsql as $$
declare est text;
begin
  select estado into est from pedidos where id = coalesce(new.pedido_id, old.pedido_id);
  if est is not null and not estado_reserva(est) and current_setting('maboli.despachando', true) is distinct from 'si' then
    raise exception 'Este pedido ya no se puede modificar (estado %)', est;
  end if;
  return coalesce(new, old);
end $$;
create trigger pedido_items_reglas before insert or update or delete on public.pedido_items for each row execute function public.pedido_items_reglas();

create view public.v_pedidos with (security_invoker = true) as
select p.*, c.nombre as cadena_nombre, s.nombre as sucursal_nombre,
       coalesce(t.unidades, 0) as unidades, coalesce(t.items, 0) as items,
       round(coalesce(t.subtotal, 0), 2) as subtotal,
       round(coalesce(t.subtotal, 0) * p.iva_pct / 100, 2) as iva,
       round(coalesce(t.subtotal, 0) * (1 + p.iva_pct / 100), 2) as total
from public.pedidos p
join public.cadenas c on c.id = p.cadena_id
left join public.sucursales s on s.id = p.sucursal_id
left join (select pedido_id, sum(cantidad) as unidades, count(*) as items,
                  sum(cantidad * precio_unitario * (1 - descuento_pct / 100)) as subtotal
           from public.pedido_items group by pedido_id) t on t.pedido_id = p.id;

-- Guarda un pedido con sus líneas en una sola operación (respeta permisos y reglas).
-- p = {id?, numero, origen, cadena_id, sucursal_id, fecha_pedido, fecha_entrega, iva_pct, observaciones,
--      archivo_hash, es_prueba, items: [{producto_id, codigo_comercial, cantidad, precio_unitario, descuento_pct}]}
create or replace function public.pedido_guardar(p jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; it jsonb; ids uuid[] := '{}';
begin
  if jsonb_array_length(coalesce(p->'items', '[]')) = 0 then raise exception 'El pedido no tiene productos'; end if;
  if v_id is null then
    insert into pedidos (numero, origen, cadena_id, sucursal_id, fecha_pedido, fecha_entrega, iva_pct, observaciones, archivo_hash, es_prueba)
    values (trim(p->>'numero'), coalesce(p->>'origen', 'manual'), (p->>'cadena_id')::uuid, nullif(p->>'sucursal_id', '')::uuid,
            coalesce(nullif(p->>'fecha_pedido', '')::date, hoy_ec()), (p->>'fecha_entrega')::date,
            coalesce((p->>'iva_pct')::numeric, param_int('iva_porcentaje', 15)), nullif(p->>'observaciones', ''),
            nullif(p->>'archivo_hash', ''), coalesce((p->>'es_prueba')::boolean, false))
    returning id into v_id;
  else
    update pedidos set numero = trim(p->>'numero'), cadena_id = (p->>'cadena_id')::uuid, sucursal_id = nullif(p->>'sucursal_id', '')::uuid,
           fecha_pedido = coalesce(nullif(p->>'fecha_pedido', '')::date, fecha_pedido), fecha_entrega = (p->>'fecha_entrega')::date,
           iva_pct = coalesce((p->>'iva_pct')::numeric, iva_pct), observaciones = nullif(p->>'observaciones', ''),
           es_prueba = coalesce((p->>'es_prueba')::boolean, es_prueba)
     where id = v_id;
    if not found then raise exception 'Pedido no encontrado o sin permiso'; end if;
  end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    ids := ids || (it->>'producto_id')::uuid;
    insert into pedido_items (pedido_id, producto_id, codigo_comercial, cantidad, precio_unitario, descuento_pct)
    values (v_id, (it->>'producto_id')::uuid, nullif(it->>'codigo_comercial', ''), (it->>'cantidad')::int,
            coalesce((it->>'precio_unitario')::numeric, 0), coalesce((it->>'descuento_pct')::numeric, 0))
    on conflict (pedido_id, producto_id) do update set codigo_comercial = excluded.codigo_comercial, cantidad = excluded.cantidad,
       precio_unitario = excluded.precio_unitario, descuento_pct = excluded.descuento_pct;
  end loop;
  delete from pedido_items where pedido_id = v_id and producto_id <> all (ids);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 4. Productos terminados por lote
-- ---------------------------------------------------------------------
create table public.producto_lotes (
  id                uuid primary key default gen_random_uuid(),
  producto_id       uuid not null references public.productos(id),
  lote              text not null,
  fecha_elaboracion date not null,
  vencimiento       date,
  cantidad_inicial  int not null check (cantidad_inicial > 0),
  saldo             int not null check (saldo >= 0),
  estado            text not null default 'disponible' check (estado in ('disponible','bloqueado','no_comercializable')),
  motivo_estado     text,
  creado            timestamptz not null default now(),
  unique (producto_id, lote)
);
create index on public.producto_lotes (producto_id) where saldo > 0;

create table public.producto_movimientos (
  id          bigint generated always as identity primary key,
  producto_id uuid not null references public.productos(id),
  lote_id     uuid references public.producto_lotes(id),
  tipo        text not null check (tipo in ('produccion','inicial','ajuste_entrada','despacho','ajuste_salida','baja','muestra','estado')),
  cantidad    int not null,
  pedido_id   uuid references public.pedidos(id),
  fecha       date not null default public.hoy_ec(),
  nota        text,
  usuario     uuid default auth.uid(),
  creado      timestamptz not null default now()
);
create index on public.producto_movimientos (producto_id, creado desc);

create or replace function public.producto_entrada(
  p_producto uuid, p_cantidad int, p_lote text default null, p_elaboracion date default null,
  p_vencimiento date default null, p_tipo text default 'produccion', p_nota text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare pr productos; f date := coalesce(p_elaboracion, hoy_ec()); v_lote uuid; nom text;
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
  if p_tipo not in ('produccion','inicial','ajuste_entrada') then raise exception 'Tipo de entrada no válido'; end if;
  if p_cantidad is null or p_cantidad <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  select * into pr from productos where id = p_producto;
  if not found then raise exception 'Producto no encontrado'; end if;
  nom := coalesce(nullif(trim(p_lote), ''), pr.codigo_interno || '-' || to_char(f, 'YYMMDD'));
  insert into producto_lotes (producto_id, lote, fecha_elaboracion, vencimiento, cantidad_inicial, saldo)
  values (p_producto, nom, f, coalesce(p_vencimiento, f + pr.vida_util_dias), p_cantidad, p_cantidad)
  on conflict (producto_id, lote) do update
    set cantidad_inicial = producto_lotes.cantidad_inicial + excluded.cantidad_inicial,
        saldo = producto_lotes.saldo + excluded.saldo
  returning id into v_lote;
  insert into producto_movimientos (producto_id, lote_id, tipo, cantidad, fecha, nota)
  values (p_producto, v_lote, p_tipo, p_cantidad, f, p_nota);
  return v_lote;
end $$;

-- Salida interna FEFO: sólo lotes disponibles, no vencidos y con la vida útil mínima pedida
create or replace function public._producto_salida(
  p_producto uuid, p_cantidad int, p_tipo text, p_nota text, p_pedido uuid, p_lote uuid, p_vence_despues date)
returns void language plpgsql security definer set search_path = public as $$
declare r record; resta int := p_cantidad; toma int; total int; nom text;
begin
  if p_tipo not in ('despacho','ajuste_salida','baja','muestra') then raise exception 'Tipo de salida no válido'; end if;
  if p_cantidad is null or p_cantidad <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  select coalesce(sum(saldo), 0) into total from producto_lotes
   where producto_id = p_producto and saldo > 0
     and (p_lote is not null and id = p_lote
          or p_lote is null and estado = 'disponible' and (vencimiento is null or vencimiento >= coalesce(p_vence_despues, hoy_ec())));
  if total < p_cantidad then
    select nombre_comercial into nom from productos where id = p_producto;
    raise exception 'No alcanza % : hay % unidades aptas, se necesitan %', nom, total, p_cantidad;
  end if;
  for r in select id, saldo from producto_lotes
           where producto_id = p_producto and saldo > 0
             and (p_lote is not null and id = p_lote
                  or p_lote is null and estado = 'disponible' and (vencimiento is null or vencimiento >= coalesce(p_vence_despues, hoy_ec())))
           order by vencimiento nulls last, fecha_elaboracion, creado for update loop
    exit when resta <= 0;
    toma := least(r.saldo, resta);
    update producto_lotes set saldo = saldo - toma where id = r.id;
    insert into producto_movimientos (producto_id, lote_id, tipo, cantidad, pedido_id, nota)
    values (p_producto, r.id, p_tipo, -toma, p_pedido, p_nota);
    resta := resta - toma;
  end loop;
end $$;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;

create or replace function public.producto_salida(
  p_producto uuid, p_cantidad int, p_tipo text default 'ajuste_salida', p_nota text default null, p_lote uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
  if p_tipo = 'despacho' then raise exception 'Los despachos se hacen desde el pedido'; end if;
  perform _producto_salida(p_producto, p_cantidad, p_tipo, p_nota, null, p_lote, null);
end $$;

create or replace function public.producto_lote_estado(p_lote uuid, p_estado text, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l producto_lotes;
begin
  if not tiene_permiso('inventario', true) then raise exception 'No tienes permiso para mover inventario'; end if;
  if p_estado not in ('disponible','bloqueado','no_comercializable') then raise exception 'Estado no válido'; end if;
  select * into l from producto_lotes where id = p_lote for update;
  if not found then raise exception 'Lote no encontrado'; end if;
  update producto_lotes set estado = p_estado, motivo_estado = p_motivo where id = p_lote;
  insert into producto_movimientos (producto_id, lote_id, tipo, cantidad, nota)
  values (l.producto_id, p_lote, 'estado', 0, l.estado || ' → ' || p_estado || coalesce(': ' || p_motivo, ''));
end $$;

-- Stock por producto: físico, reservado por pedidos, disponible, por vencer, no comercializable y a fabricar.
-- Lo leen quienes tienen inventario o pedidos (el personal comercial necesita ver si alcanza).
create view public.v_stock_productos as
with l as (
  select producto_id,
         sum(saldo) filter (where estado = 'disponible' and (vencimiento is null or vencimiento >= public.hoy_ec())) as fisico,
         sum(saldo) filter (where estado = 'disponible' and vencimiento between public.hoy_ec()
                            and public.hoy_ec() + public.param_int('dias_alerta_vencimiento', 30)) as por_vencer,
         sum(saldo) filter (where estado <> 'disponible' or vencimiento < public.hoy_ec()) as no_comercializable,
         min(vencimiento) filter (where estado = 'disponible' and vencimiento >= public.hoy_ec()) as proximo_vencimiento
  from public.producto_lotes where saldo > 0 group by producto_id),
r as (
  select i.producto_id, sum(i.cantidad - i.despachado) as reservado
  from public.pedido_items i join public.pedidos p on p.id = i.pedido_id
  where public.estado_reserva(p.estado) group by i.producto_id)
select p.id as producto_id, p.nombre_comercial, p.codigo_interno, p.sabor_id, p.gramaje_g, p.foto_path, p.estado,
       p.stock_minimo, p.stock_maximo, p.stock_seguridad,
       coalesce(l.fisico, 0)::int as fisico,
       coalesce(r.reservado, 0)::int as reservado,
       (coalesce(l.fisico, 0) - coalesce(r.reservado, 0))::int as disponible,
       coalesce(l.por_vencer, 0)::int as por_vencer,
       coalesce(l.no_comercializable, 0)::int as no_comercializable,
       l.proximo_vencimiento,
       greatest(0, coalesce(r.reservado, 0) - coalesce(l.fisico, 0))::int as faltante_pedidos,
       greatest(0, coalesce(r.reservado, 0) + greatest(p.stock_minimo, p.stock_seguridad) - coalesce(l.fisico, 0))::int as a_fabricar
from public.productos p
left join l on l.producto_id = p.id
left join r on r.producto_id = p.id
where public.tiene_permiso('inventario') or public.tiene_permiso('pedidos');

-- Faltante de cada línea de pedido: el stock se asigna primero a lo que se entrega antes
create view public.v_pedido_items_stock as
with pend as (
  select i.id, i.pedido_id, i.producto_id, (i.cantidad - i.despachado) as pendiente,
         sum(i.cantidad - i.despachado) over (partition by i.producto_id
           order by p.fecha_entrega, p.creado, i.id rows unbounded preceding) as acumulado
  from public.pedido_items i join public.pedidos p on p.id = i.pedido_id
  where public.estado_reserva(p.estado))
select pend.id, pend.pedido_id, pend.producto_id, pend.pendiente,
       greatest(0, least(pend.pendiente, pend.acumulado - coalesce(s.fisico, 0)))::int as faltante
from pend left join public.v_stock_productos s on s.producto_id = pend.producto_id
where public.tiene_permiso('pedidos') or public.tiene_permiso('inventario');

-- Despacho completo de un pedido (descuenta por FEFO). Todo o nada.
create or replace function public.pedido_despachar(p_pedido uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pe pedidos; i record; minimo int;
begin
  if not (tiene_permiso('pedidos', true) or tiene_permiso('distribucion', true)) then
    raise exception 'No tienes permiso para despachar';
  end if;
  select * into pe from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not estado_reserva(pe.estado) then raise exception 'Este pedido ya fue despachado o cancelado'; end if;
  select vida_util_minima_dias into minimo from cadenas where id = pe.cadena_id;
  perform set_config('maboli.despachando', 'si', true);
  for i in select * from pedido_items where pedido_id = p_pedido and cantidad > despachado loop
    perform _producto_salida(i.producto_id, i.cantidad - i.despachado, 'despacho', 'Pedido ' || pe.numero, p_pedido, null,
                             greatest(hoy_ec(), pe.fecha_entrega + coalesce(minimo, 0)));
    update pedido_items set despachado = cantidad where id = i.id;
  end loop;
  update pedidos set estado = 'despachado' where id = p_pedido;
  perform set_config('maboli.despachando', '', true);
end $$;

-- ---------------------------------------------------------------------
-- 5. Auditoría
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['materiales','material_costos','recetas','receta_versiones','receta_ingredientes',
                           'receta_version_costos','producto_empaques','pedidos','pedido_items','producto_lotes'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. Seguridad por filas
-- ---------------------------------------------------------------------
alter table public.materiales            enable row level security;
alter table public.material_costos       enable row level security;
alter table public.material_lotes        enable row level security;
alter table public.material_movimientos  enable row level security;
alter table public.recetas               enable row level security;
alter table public.receta_versiones      enable row level security;
alter table public.receta_ingredientes   enable row level security;
alter table public.receta_version_costos enable row level security;
alter table public.producto_empaques     enable row level security;
alter table public.pedidos               enable row level security;
alter table public.pedido_items          enable row level security;
alter table public.producto_lotes        enable row level security;
alter table public.producto_movimientos  enable row level security;

-- Materiales: los ve quien maneja inventario o recetas; sólo inventario los crea o edita
create policy mat_leer on public.materiales for select to authenticated using (tiene_permiso('inventario') or tiene_permiso('recetas'));
create policy mat_esc  on public.materiales for insert to authenticated with check (tiene_permiso('inventario', true));
create policy mat_act  on public.materiales for update to authenticated using (tiene_permiso('inventario', true)) with check (tiene_permiso('inventario', true));
create policy matc_leer on public.material_costos for select to authenticated using (tiene_permiso('costos'));
create policy matc_esc  on public.material_costos for update to authenticated using (tiene_permiso('costos', true)) with check (tiene_permiso('costos', true));
-- Lotes y movimientos: sólo lectura; se escriben con las funciones de entrada/salida
create policy matl_leer on public.material_lotes for select to authenticated using (tiene_permiso('inventario'));
create policy matm_leer on public.material_movimientos for select to authenticated using (tiene_permiso('inventario'));

create policy rec_leer on public.recetas for select to authenticated using (tiene_permiso('recetas'));
create policy rec_esc  on public.recetas for all to authenticated using (tiene_permiso('recetas', true)) with check (tiene_permiso('recetas', true));
create policy recv_leer on public.receta_versiones for select to authenticated using (tiene_permiso('recetas'));
create policy recv_ins  on public.receta_versiones for insert to authenticated with check (tiene_permiso('recetas', true));
create policy recv_act  on public.receta_versiones for update to authenticated using (tiene_permiso('recetas', true)) with check (tiene_permiso('recetas', true));
create policy recv_borr on public.receta_versiones for delete to authenticated using (tiene_permiso('recetas', true) and estado = 'borrador');
create policy reci_leer on public.receta_ingredientes for select to authenticated using (tiene_permiso('recetas'));
create policy reci_esc  on public.receta_ingredientes for all to authenticated using (tiene_permiso('recetas', true)) with check (tiene_permiso('recetas', true));
create policy recc_leer on public.receta_version_costos for select to authenticated using (tiene_permiso('costos'));
create policy recc_esc  on public.receta_version_costos for all to authenticated
  using (tiene_permiso('costos', true) and tiene_permiso('recetas', true)) with check (tiene_permiso('costos', true) and tiene_permiso('recetas', true));
create policy pemp_leer on public.producto_empaques for select to authenticated using (tiene_permiso('recetas') or tiene_permiso('inventario'));
create policy pemp_esc  on public.producto_empaques for all to authenticated using (tiene_permiso('recetas', true)) with check (tiene_permiso('recetas', true));

create policy ped_leer on public.pedidos for select to authenticated using (tiene_permiso('pedidos') or tiene_permiso('distribucion'));
create policy ped_ins  on public.pedidos for insert to authenticated with check (tiene_permiso('pedidos', true));
create policy ped_act  on public.pedidos for update to authenticated using (tiene_permiso('pedidos', true)) with check (tiene_permiso('pedidos', true));
create policy ped_borr on public.pedidos for delete to authenticated using (tiene_permiso('pedidos', true) and estado = 'recibido');
create policy pedi_leer on public.pedido_items for select to authenticated using (tiene_permiso('pedidos') or tiene_permiso('distribucion'));
create policy pedi_esc  on public.pedido_items for all to authenticated using (tiene_permiso('pedidos', true)) with check (tiene_permiso('pedidos', true));

create policy pl_leer on public.producto_lotes for select to authenticated using (tiene_permiso('inventario'));
create policy pm_leer on public.producto_movimientos for select to authenticated using (tiene_permiso('inventario'));

-- Acceso de la página (0002 lo hace para el futuro, lo repetimos por claridad)
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;
