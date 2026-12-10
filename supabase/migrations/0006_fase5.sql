-- =====================================================================
-- Maboli ERP · Fase 5
-- Tesorería (cuentas, ingresos y egresos sin borrado, reversos, conciliación, cierre mensual),
-- facturas y cuentas por cobrar, cobros y cheques, cuentas por pagar con aprobación,
-- fondos empresariales y distribución de cada cobro, roles de pago y anticipos.
-- Requiere 0001 a 0005. Ejecutar una sola vez en Supabase.
-- =====================================================================

set timezone = 'America/Guayaquil';

-- Valores laborales de referencia: EDITABLES y por verificar con el contador
insert into public.parametros (clave, valor, descripcion) values
  ('sbu',                       '482',   'Salario básico unificado vigente (USD). Verificar cada año'),
  ('aporte_personal_pct',       '9.45',  'Aporte personal al IESS (%) — verificar con el contador'),
  ('aporte_patronal_pct',       '11.15', 'Aporte patronal al IESS (%) — verificar régimen (general o artesanal)'),
  ('decimos_mensualizados',     'true',  'true = décimos se pagan cada mes en el rol; false = se acumulan'),
  ('fondos_reserva_mensualizado','true', 'true = fondos de reserva se pagan en el rol (desde el 2.º año)'),
  ('regimen_artesanal',         'false', 'true = Maboli tiene calificación artesanal vigente: no se calculan décimos ni fondos de reserva de operarios y aprendices (verificar con el contador)'),
  ('horas_jornada_completa',    '240',   'Horas al mes de una jornada completa (para proporcionales)'),
  ('remuneracion_propietaria',  '0',     'Remuneración mensual objetivo de la propietaria (USD)'),
  ('dia_pago_propietaria',      '30',    'Día del mes en que se paga la remuneración de la propietaria'),
  ('ahorro_pct',                '10',    '% de los excedentes que va a ahorro'),
  ('reinversion_pct',           '10',    '% de los excedentes que va a reinversión')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------
-- 1. Tesorería
-- ---------------------------------------------------------------------
create table public.cuentas_financieras (
  id                  uuid primary key default gen_random_uuid(),
  nombre              text not null unique,
  tipo                text not null check (tipo in ('banco','efectivo','caja_chica','otra')),
  banco               text,
  numero              text,                 -- sólo los últimos dígitos
  saldo_inicial       numeric(14,2) not null default 0,
  fecha_saldo_inicial date not null default public.hoy_ec(),
  activo              boolean not null default true,
  creado              timestamptz not null default now()
);

create table public.categorias_financieras (
  id      uuid primary key default gen_random_uuid(),
  nombre  text not null,
  tipo    text not null check (tipo in ('ingreso','egreso')),
  grupo   text not null default 'operativo' check (grupo in ('ventas','produccion','operativo','personal','impuestos','financiero','propietaria','personal_propietaria','otro')),
  fijo    boolean not null default false,
  activo  boolean not null default true,
  unique (nombre, tipo)
);
insert into public.categorias_financieras (nombre, tipo, grupo, fijo) values
  ('Cobro a clientes','ingreso','ventas',false), ('Venta directa','ingreso','ventas',false), ('Préstamo recibido','ingreso','financiero',false),
  ('Aporte de la propietaria','ingreso','propietaria',false), ('Otros ingresos','ingreso','otro',false),
  ('Materias primas','egreso','produccion',false), ('Empaques','egreso','produccion',false), ('Sueldos','egreso','personal',true),
  ('IESS y beneficios','egreso','personal',true), ('Servicios básicos','egreso','operativo',true), ('Transporte','egreso','operativo',false),
  ('Arriendo','egreso','operativo',true), ('Mantenimiento','egreso','operativo',false), ('Maquinaria','egreso','financiero',false),
  ('Impuestos','egreso','impuestos',false), ('Pago de deudas','egreso','financiero',false), ('Impulsaciones y promociones','egreso','operativo',false),
  ('Remuneración de la propietaria','egreso','propietaria',true), ('Retiro personal de la propietaria','egreso','personal_propietaria',false),
  ('Distribución de utilidades','egreso','propietaria',false), ('Gastos personales (no de la empresa)','egreso','personal_propietaria',false),
  ('Otros gastos','egreso','otro',false)
on conflict do nothing;

create table public.cierres_mensuales (
  mes        date primary key check (extract(day from mes) = 1),
  cerrado_por uuid default auth.uid(),
  cerrado_en timestamptz not null default now(),
  resumen    jsonb
);

-- Movimientos: no se borran ni se editan; se corrigen con un reverso documentado
create table public.movimientos (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null default public.hoy_ec(),
  tipo             text not null check (tipo in ('ingreso','egreso','transferencia')),
  cuenta_id        uuid not null references public.cuentas_financieras(id),
  cuenta_destino_id uuid references public.cuentas_financieras(id),
  categoria_id     uuid references public.categorias_financieras(id),
  concepto         text not null,
  valor            numeric(14,2) not null check (valor > 0),
  metodo           text not null default 'transferencia' check (metodo in ('cheque','transferencia','efectivo','deposito','compensacion','tarjeta','otro')),
  comprobante      text,
  comprobante_path text,
  responsable      text,
  es_personal      boolean not null default false,
  origen           text not null default 'manual' check (origen in ('manual','cobro','pago','nomina','anticipo','reverso','propietaria')),
  origen_id        uuid,
  reverso_de       uuid references public.movimientos(id),
  reversado        boolean not null default false,
  motivo_reverso   text,
  conciliado       boolean not null default false,
  conciliado_en    date,
  creado_por       uuid default auth.uid(),
  creado           timestamptz not null default now(),
  check (tipo <> 'transferencia' or (cuenta_destino_id is not null and cuenta_destino_id <> cuenta_id)),
  check (tipo = 'transferencia' or categoria_id is not null)
);
create index on public.movimientos (fecha);
create index on public.movimientos (cuenta_id, fecha);
-- Control de duplicados: el mismo comprobante no se registra dos veces en la misma cuenta
create unique index movimientos_comprobante_unico on public.movimientos (cuenta_id, tipo, lower(comprobante))
  where comprobante is not null and reverso_de is null and not reversado;

create or replace function public.movimiento_reglas() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Los movimientos financieros no se borran; usa "Reversar"'; end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from cierres_mensuales where mes = date_trunc('month', new.fecha)::date) then
      raise exception 'El mes % ya está cerrado; registra el movimiento en el mes actual', to_char(new.fecha, 'MM/YYYY');
    end if;
    return new;
  end if;
  -- UPDATE: sólo conciliación y marca de reverso (hecha por el sistema)
  if (new.fecha, new.tipo, new.cuenta_id, new.cuenta_destino_id, new.categoria_id, new.concepto, new.valor, new.metodo, new.es_personal, new.origen, new.origen_id)
     is distinct from (old.fecha, old.tipo, old.cuenta_id, old.cuenta_destino_id, old.categoria_id, old.concepto, old.valor, old.metodo, old.es_personal, old.origen, old.origen_id) then
    raise exception 'Un movimiento confirmado no se modifica; reviértelo y registra uno nuevo';
  end if;
  if new.reversado <> old.reversado and current_setting('maboli.reversando', true) is distinct from 'si' then
    raise exception 'Usa el botón "Reversar"';
  end if;
  return new;
end $$;
create trigger movimientos_reglas before insert or update or delete on public.movimientos for each row execute function public.movimiento_reglas();

create or replace function public.movimiento_reversar(p_mov uuid, p_motivo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare m movimientos; nid uuid;
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo del reverso'; end if;
  select * into m from movimientos where id = p_mov for update;
  if not found then raise exception 'Movimiento no encontrado'; end if;
  if m.reversado or m.reverso_de is not null then raise exception 'Este movimiento ya fue reversado o es un reverso'; end if;
  insert into movimientos (fecha, tipo, cuenta_id, cuenta_destino_id, categoria_id, concepto, valor, metodo, comprobante, responsable, es_personal, origen, origen_id, reverso_de, motivo_reverso)
  values (greatest(hoy_ec(), m.fecha),
          case m.tipo when 'ingreso' then 'egreso' when 'egreso' then 'ingreso' else 'transferencia' end,
          case when m.tipo = 'transferencia' then m.cuenta_destino_id else m.cuenta_id end,
          case when m.tipo = 'transferencia' then m.cuenta_id end,
          (select c2.id from categorias_financieras c1 join categorias_financieras c2 on c2.nombre = c1.nombre
             and c2.tipo = case m.tipo when 'ingreso' then 'egreso' else 'ingreso' end where c1.id = m.categoria_id)
          , 'Reverso: ' || m.concepto, m.valor, m.metodo, m.comprobante, null, m.es_personal, 'reverso', m.id, m.id, p_motivo)
  returning id into nid;
  perform set_config('maboli.reversando', 'si', true);
  update movimientos set reversado = true, motivo_reverso = p_motivo where id = p_mov;
  perform set_config('maboli.reversando', '', true);
  return nid;
exception when not_null_violation or check_violation then
  raise exception 'No se pudo reversar: crea la categoría "%" del tipo contrario', (select nombre from categorias_financieras where id = m.categoria_id);
end $$;
-- Para que todo reverso tenga categoría: crear el par contrario de cada categoría
insert into public.categorias_financieras (nombre, tipo, grupo, activo)
select nombre, case tipo when 'ingreso' then 'egreso' else 'ingreso' end, grupo, false from public.categorias_financieras
on conflict do nothing;

create view public.v_saldos with (security_invoker = true) as
select c.id, c.nombre, c.tipo, c.banco, c.numero, c.activo, c.saldo_inicial,
       round(c.saldo_inicial + coalesce(sum(case
         when m.tipo = 'ingreso' and m.cuenta_id = c.id then m.valor
         when m.tipo = 'egreso' and m.cuenta_id = c.id then -m.valor
         when m.tipo = 'transferencia' and m.cuenta_id = c.id then -m.valor
         when m.tipo = 'transferencia' and m.cuenta_destino_id = c.id then m.valor end), 0), 2) as saldo,
       round(c.saldo_inicial + coalesce(sum(case
         when not m.conciliado then 0
         when m.tipo = 'ingreso' and m.cuenta_id = c.id then m.valor
         when m.tipo = 'egreso' and m.cuenta_id = c.id then -m.valor
         when m.tipo = 'transferencia' and m.cuenta_id = c.id then -m.valor
         when m.tipo = 'transferencia' and m.cuenta_destino_id = c.id then m.valor end), 0), 2) as saldo_conciliado
from public.cuentas_financieras c
left join public.movimientos m on (m.cuenta_id = c.id or m.cuenta_destino_id = c.id) and m.fecha >= c.fecha_saldo_inicial
group by c.id;

-- ---------------------------------------------------------------------
-- 2. Facturas y cuentas por cobrar
-- ---------------------------------------------------------------------
create table public.facturas (
  id                uuid primary key default gen_random_uuid(),
  numero            text not null unique,
  pedido_id         uuid unique references public.pedidos(id),
  cadena_id         uuid not null references public.cadenas(id),
  sucursal_id       uuid references public.sucursales(id),
  fecha_emision     date not null default public.hoy_ec(),
  fecha_vencimiento date not null,
  subtotal          numeric(14,2) not null check (subtotal >= 0),
  iva               numeric(14,2) not null default 0 check (iva >= 0),
  total             numeric(14,2) not null check (total >= 0),
  retencion_renta   numeric(14,2) not null default 0 check (retencion_renta >= 0),
  retencion_iva     numeric(14,2) not null default 0 check (retencion_iva >= 0),
  anulada           boolean not null default false,
  motivo_anulacion  text,
  notas             text,
  es_prueba         boolean not null default false,
  creado_por        uuid default auth.uid(),
  creado            timestamptz not null default now(),
  actualizado       timestamptz not null default now(),
  check (fecha_vencimiento >= fecha_emision)
);
create trigger facturas_tocar before update on public.facturas for each row execute function public.tocar();

create table public.notas_credito (
  id          uuid primary key default gen_random_uuid(),
  factura_id  uuid not null references public.facturas(id),
  numero      text not null,
  fecha       date not null default public.hoy_ec(),
  valor       numeric(14,2) not null check (valor > 0),
  motivo      text,
  creado      timestamptz not null default now(),
  unique (factura_id, numero)
);

create table public.cheques (
  id              uuid primary key default gen_random_uuid(),
  numero          text not null,
  banco           text not null,
  emisor          text not null,
  beneficiario    text not null default 'Maboli',
  valor           numeric(14,2) not null check (valor > 0),
  fecha_emision   date,
  fecha_cobro     date,                 -- posfechado: desde cuándo se puede depositar
  estado          text not null default 'recibido' check (estado in ('anunciado','recibido','depositado','acreditado','devuelto','anulado','reemplazado')),
  cuenta_id       uuid references public.cuentas_financieras(id),   -- dónde se depositó
  fecha_deposito  date,
  fecha_acreditado date,
  reemplazado_por uuid references public.cheques(id),
  motivo          text,
  comprobante_path text,
  notas           text,
  creado          timestamptz not null default now(),
  actualizado     timestamptz not null default now(),
  unique (banco, numero, emisor)
);
create trigger cheques_tocar before update on public.cheques for each row execute function public.tocar();

-- Un cobro sólo es dinero disponible cuando está acreditado
create table public.cobros (
  id           uuid primary key default gen_random_uuid(),
  fecha        date not null default public.hoy_ec(),
  cadena_id    uuid not null references public.cadenas(id),
  metodo       text not null check (metodo in ('cheque','transferencia','efectivo','deposito','compensacion','otro')),
  valor        numeric(14,2) not null check (valor > 0),
  cuenta_id    uuid references public.cuentas_financieras(id),
  cheque_id    uuid unique references public.cheques(id),
  referencia   text,
  estado       text not null default 'pendiente' check (estado in ('pendiente','acreditado','anulado')),
  fecha_acreditado date,
  movimiento_id uuid references public.movimientos(id),
  notas        text,
  creado_por   uuid default auth.uid(),
  creado       timestamptz not null default now()
);

create table public.cobro_aplicaciones (
  cobro_id   uuid not null references public.cobros(id) on delete cascade,
  factura_id uuid not null references public.facturas(id),
  valor      numeric(14,2) not null check (valor > 0),
  primary key (cobro_id, factura_id)
);

create view public.v_facturas with (security_invoker = true) as
with nc as (select factura_id, sum(valor) as nc from public.notas_credito group by 1),
ap as (select a.factura_id,
              sum(a.valor) filter (where c.estado = 'acreditado') as cobrado,
              sum(a.valor) filter (where c.estado = 'pendiente') as en_transito
       from public.cobro_aplicaciones a join public.cobros c on c.id = a.cobro_id group by 1)
select f.*, ca.nombre as cadena_nombre, s.nombre as sucursal_nombre, pe.numero as pedido_numero,
       coalesce(nc.nc, 0) as notas_credito, coalesce(ap.cobrado, 0) as cobrado, coalesce(ap.en_transito, 0) as en_transito,
       case when f.anulada then 0 else round(f.total - f.retencion_renta - f.retencion_iva - coalesce(nc.nc, 0) - coalesce(ap.cobrado, 0), 2) end as saldo,
       case when f.anulada then 'anulada'
            when f.total - f.retencion_renta - f.retencion_iva - coalesce(nc.nc, 0) - coalesce(ap.cobrado, 0) <= 0.004 then 'cobrada'
            when f.fecha_vencimiento < public.hoy_ec() then 'vencida'
            when coalesce(ap.cobrado, 0) > 0 then 'parcial'
            else 'por_cobrar' end as estado,
       public.hoy_ec() - f.fecha_vencimiento as dias_vencida
from public.facturas f join public.cadenas ca on ca.id = f.cadena_id
left join public.sucursales s on s.id = f.sucursal_id left join public.pedidos pe on pe.id = f.pedido_id
left join nc on nc.factura_id = f.id left join ap on ap.factura_id = f.id;

-- Facturar un pedido entregado o despachado (los valores salen del pedido)
create or replace function public.factura_desde_pedido(p_pedido uuid, p_numero text, p_fecha date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pe v_pedidos; plazo int; fid uuid; f date := coalesce(p_fecha, hoy_ec());
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso para facturar'; end if;
  if coalesce(trim(p_numero), '') = '' then raise exception 'Escribe el número de factura'; end if;
  select * into pe from v_pedidos where id = p_pedido;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if pe.estado not in ('despachado','entregado') then raise exception 'Sólo se facturan pedidos despachados o entregados (este está %)', pe.estado; end if;
  select coalesce(s.plazo_pago_dias, c.plazo_pago_dias) into plazo from cadenas c left join sucursales s on s.id = pe.sucursal_id where c.id = pe.cadena_id;
  -- Se factura lo despachado
  insert into facturas (numero, pedido_id, cadena_id, sucursal_id, fecha_emision, fecha_vencimiento, subtotal, iva, total, es_prueba)
  select trim(p_numero), pe.id, pe.cadena_id, pe.sucursal_id, f, f + coalesce(plazo, 30), round(st, 2), round(st * pe.iva_pct / 100, 2), round(st * (1 + pe.iva_pct / 100), 2), pe.es_prueba
  from (select sum(despachado * precio_unitario * (1 - descuento_pct / 100)) as st from pedido_items where pedido_id = pe.id) x
  returning id into fid;
  update pedidos set estado = 'facturado' where id = pe.id;
  return fid;
end $$;

-- Registrar un cobro (si es cheque, se crea el cheque y queda pendiente hasta acreditarse)
-- p = {fecha, cadena_id, metodo, valor, cuenta_id, referencia, notas, cheque:{numero,banco,emisor,fecha_emision,fecha_cobro}, aplicaciones:[{factura_id, valor}]}
create or replace function public.cobro_registrar(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; chid uuid; a jsonb; tot numeric := 0; v numeric := (p->>'valor')::numeric; m text := p->>'metodo'; sal numeric;
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso'; end if;
  if v is null or v <= 0 then raise exception 'El valor debe ser mayor que cero'; end if;
  if m = 'cheque' then
    insert into cheques (numero, banco, emisor, valor, fecha_emision, fecha_cobro, estado)
    values (p->'cheque'->>'numero', p->'cheque'->>'banco', p->'cheque'->>'emisor', v, nullif(p->'cheque'->>'fecha_emision', '')::date,
            nullif(p->'cheque'->>'fecha_cobro', '')::date, coalesce(nullif(p->'cheque'->>'estado', ''), 'recibido'))
    returning id into chid;
  elsif nullif(p->>'cuenta_id', '') is null then raise exception 'Elige la cuenta donde entró el dinero';
  end if;
  insert into cobros (fecha, cadena_id, metodo, valor, cuenta_id, cheque_id, referencia, notas)
  values (coalesce(nullif(p->>'fecha', '')::date, hoy_ec()), (p->>'cadena_id')::uuid, m, v, nullif(p->>'cuenta_id', '')::uuid, chid,
          nullif(p->>'referencia', ''), nullif(p->>'notas', ''))
  returning id into cid;
  for a in select * from jsonb_array_elements(coalesce(p->'aplicaciones', '[]')) loop
    continue when coalesce((a->>'valor')::numeric, 0) <= 0;
    select saldo into sal from v_facturas where id = (a->>'factura_id')::uuid and cadena_id = (p->>'cadena_id')::uuid;
    if sal is null then raise exception 'Factura no encontrada para este cliente'; end if;
    if (a->>'valor')::numeric > sal + 0.004 then raise exception 'Se aplica más que el saldo de una factura'; end if;
    insert into cobro_aplicaciones (cobro_id, factura_id, valor) values (cid, (a->>'factura_id')::uuid, (a->>'valor')::numeric);
    tot := tot + (a->>'valor')::numeric;
  end loop;
  if tot > v + 0.004 then raise exception 'Lo aplicado a facturas (%) supera el valor del cobro (%)', tot, v; end if;
  if m <> 'cheque' then perform _cobro_acreditar(cid, coalesce(nullif(p->>'fecha', '')::date, hoy_ec())); end if;
  return cid;
end $$;

create or replace function public._cobro_acreditar(p_cobro uuid, p_fecha date) returns void
language plpgsql security definer set search_path = public as $$
declare c cobros; mid uuid; cat uuid; cli text;
begin
  select * into c from cobros where id = p_cobro for update;
  if c.estado <> 'pendiente' then raise exception 'El cobro ya está %', c.estado; end if;
  if c.cuenta_id is null then raise exception 'Falta la cuenta donde se acreditó'; end if;
  select id into cat from categorias_financieras where nombre = 'Cobro a clientes' and tipo = 'ingreso';
  select nombre into cli from cadenas where id = c.cadena_id;
  insert into movimientos (fecha, tipo, cuenta_id, categoria_id, concepto, valor, metodo, comprobante, origen, origen_id)
  values (p_fecha, 'ingreso', c.cuenta_id, cat, 'Cobro ' || cli || coalesce(' · ' || c.referencia, ''), c.valor,
          case when c.metodo in ('cheque','transferencia','efectivo','deposito','compensacion') then c.metodo else 'otro' end,
          coalesce(c.referencia, (select 'CH ' || numero || ' ' || banco from cheques where id = c.cheque_id)), 'cobro', c.id)
  returning id into mid;
  update cobros set estado = 'acreditado', fecha_acreditado = p_fecha, movimiento_id = mid where id = p_cobro;
end $$;
revoke execute on function public._cobro_acreditar(uuid, date) from public, anon, authenticated;

-- Cambiar el estado de un cheque. Sólo "acreditado" lo vuelve dinero disponible.
create or replace function public.cheque_estado(p_cheque uuid, p_estado text, p_fecha date default null, p_cuenta uuid default null, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare ch cheques; c cobros; f date := coalesce(p_fecha, hoy_ec());
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso'; end if;
  select * into ch from cheques where id = p_cheque for update;
  if not found then raise exception 'Cheque no encontrado'; end if;
  if ch.estado in ('acreditado','anulado','reemplazado') then raise exception 'El cheque ya está %', ch.estado; end if;
  if p_estado not in ('recibido','depositado','acreditado','devuelto','anulado','reemplazado') then raise exception 'Estado no válido'; end if;
  if p_estado = 'depositado' and ch.fecha_cobro is not null and f < ch.fecha_cobro then raise exception 'Es posfechado: se puede depositar desde el %', to_char(ch.fecha_cobro, 'DD/MM/YYYY'); end if;
  select * into c from cobros where cheque_id = p_cheque for update;
  update cheques set estado = p_estado, cuenta_id = coalesce(p_cuenta, cuenta_id), motivo = coalesce(p_motivo, motivo),
         fecha_deposito = case when p_estado = 'depositado' then f else fecha_deposito end,
         fecha_acreditado = case when p_estado = 'acreditado' then f else fecha_acreditado end
   where id = p_cheque;
  if c.id is not null then
    if p_cuenta is not null then update cobros set cuenta_id = p_cuenta where id = c.id; end if;
    if p_estado = 'acreditado' then perform _cobro_acreditar(c.id, f);
    elsif p_estado in ('devuelto','anulado','reemplazado') then update cobros set estado = 'anulado', notas = concat_ws(' · ', notas, 'Cheque ' || p_estado || coalesce(': ' || p_motivo, '')) where id = c.id;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Cuentas por pagar (las compras recibidas entran solas, sin duplicar)
-- ---------------------------------------------------------------------
create table public.cuentas_pagar (
  id                uuid primary key default gen_random_uuid(),
  proveedor_id      uuid references public.proveedores(id),
  acreedor          text,
  concepto          text not null,
  categoria_id      uuid not null references public.categorias_financieras(id),
  documento         text,
  documento_path    text,
  fecha_emision     date not null default public.hoy_ec(),
  fecha_vencimiento date not null,
  valor             numeric(14,2) not null check (valor > 0),
  recepcion_id      uuid unique references public.recepciones(id),
  anulada           boolean not null default false,
  notas             text,
  creado_por        uuid default auth.uid(),
  creado            timestamptz not null default now(),
  check (proveedor_id is not null or acreedor is not null)
);

create table public.pagos (
  id              uuid primary key default gen_random_uuid(),
  cuenta_pagar_id uuid references public.cuentas_pagar(id),
  fecha           date not null default public.hoy_ec(),
  valor           numeric(14,2) not null check (valor > 0),
  cuenta_id       uuid not null references public.cuentas_financieras(id),
  metodo          text not null default 'transferencia' check (metodo in ('cheque','transferencia','efectivo','deposito','compensacion','tarjeta','otro')),
  referencia      text,
  fondo_id        uuid,              -- fondo del que sale (opcional)
  estado          text not null default 'por_aprobar' check (estado in ('por_aprobar','aprobado','rechazado')),
  aprobado_por    uuid,
  aprobado_en     timestamptz,
  movimiento_id   uuid references public.movimientos(id),
  notas           text,
  creado_por      uuid default auth.uid(),
  creado          timestamptz not null default now()
);

create view public.v_cuentas_pagar with (security_invoker = true) as
with pg as (select cuenta_pagar_id, sum(valor) filter (where estado = 'aprobado') as pagado, sum(valor) filter (where estado = 'por_aprobar') as por_aprobar
            from public.pagos group by 1)
select cp.*, coalesce(p.nombre, cp.acreedor) as acreedor_nombre, cf.nombre as categoria,
       coalesce(pg.pagado, 0) as pagado, coalesce(pg.por_aprobar, 0) as por_aprobar,
       case when cp.anulada then 0 else round(cp.valor - coalesce(pg.pagado, 0), 2) end as saldo,
       case when cp.anulada then 'anulada' when cp.valor - coalesce(pg.pagado, 0) <= 0.004 then 'pagada'
            when cp.fecha_vencimiento < public.hoy_ec() then 'vencida' when coalesce(pg.pagado, 0) > 0 then 'parcial' else 'por_pagar' end as estado
from public.cuentas_pagar cp left join public.proveedores p on p.id = cp.proveedor_id
join public.categorias_financieras cf on cf.id = cp.categoria_id left join pg on pg.cuenta_pagar_id = cp.id;

create or replace function public.recepcion_a_cuenta_pagar() returns trigger
language plpgsql security definer set search_path = public as $$
declare o ordenes_compra; cat uuid; emp boolean;
begin
  if new.total <= 0 then return new; end if;
  select * into o from ordenes_compra where id = new.orden_id;
  select bool_and(m.tipo = 'empaque') into emp from orden_compra_items i join materiales m on m.id = i.material_id where i.orden_id = o.id;
  select id into cat from categorias_financieras where nombre = case when emp then 'Empaques' else 'Materias primas' end and tipo = 'egreso';
  insert into cuentas_pagar (proveedor_id, concepto, categoria_id, documento, documento_path, fecha_emision, fecha_vencimiento, valor, recepcion_id)
  values (o.proveedor_id, 'Compra OC-' || o.numero, cat, new.factura, new.factura_path, new.fecha, coalesce(new.vence_pago, new.fecha), new.total, new.id)
  on conflict (recepcion_id) do nothing;
  return new;
end $$;
create trigger recepciones_cuenta_pagar after insert on public.recepciones for each row execute function public.recepcion_a_cuenta_pagar();
-- Compras ya recibidas antes de esta fase
insert into public.cuentas_pagar (proveedor_id, concepto, categoria_id, documento, documento_path, fecha_emision, fecha_vencimiento, valor, recepcion_id)
select o.proveedor_id, 'Compra OC-' || o.numero, (select id from public.categorias_financieras where nombre = 'Materias primas' and tipo = 'egreso'),
       r.factura, r.factura_path, r.fecha, coalesce(r.vence_pago, r.fecha), r.total, r.id
from public.recepciones r join public.ordenes_compra o on o.id = r.orden_id where r.total > 0
on conflict (recepcion_id) do nothing;

-- ---------------------------------------------------------------------
-- 4. Fondos empresariales (reservas internas: no son gastos)
-- ---------------------------------------------------------------------
create table public.fondos (
  id               uuid primary key default gen_random_uuid(),
  nombre           text not null unique,
  prioridad        int not null default 50,
  objetivo_mensual numeric(14,2) not null default 0 check (objetivo_mensual >= 0),
  porcentaje_excedente numeric(5,2) not null default 0 check (porcentaje_excedente between 0 and 100),
  categoria_id     uuid references public.categorias_financieras(id),   -- gasto que normalmente cubre
  activo           boolean not null default true
);
insert into public.fondos (nombre, prioridad, categoria_id) values
  ('Sueldos del personal', 10, (select id from public.categorias_financieras where nombre='Sueldos' and tipo='egreso')),
  ('IESS y beneficios laborales', 11, (select id from public.categorias_financieras where nombre='IESS y beneficios' and tipo='egreso')),
  ('Remuneración de la propietaria', 12, (select id from public.categorias_financieras where nombre='Remuneración de la propietaria' and tipo='egreso')),
  ('Proveedores', 15, null),
  ('Materias primas', 20, (select id from public.categorias_financieras where nombre='Materias primas' and tipo='egreso')),
  ('Empaques', 21, (select id from public.categorias_financieras where nombre='Empaques' and tipo='egreso')),
  ('Servicios básicos', 25, (select id from public.categorias_financieras where nombre='Servicios básicos' and tipo='egreso')),
  ('Transporte', 26, (select id from public.categorias_financieras where nombre='Transporte' and tipo='egreso')),
  ('Impuestos', 30, (select id from public.categorias_financieras where nombre='Impuestos' and tipo='egreso')),
  ('Deudas', 31, (select id from public.categorias_financieras where nombre='Pago de deudas' and tipo='egreso')),
  ('Mantenimiento', 40, (select id from public.categorias_financieras where nombre='Mantenimiento' and tipo='egreso')),
  ('Emergencias', 60, null), ('Maquinaria', 61, (select id from public.categorias_financieras where nombre='Maquinaria' and tipo='egreso')),
  ('Expansión comercial', 62, null), ('Capital de trabajo', 90, null), ('Utilidades acumuladas', 99, null)
on conflict (nombre) do nothing;
update public.fondos set porcentaje_excedente = 10 where nombre in ('Emergencias','Maquinaria');

create table public.distribuciones (
  id           uuid primary key default gen_random_uuid(),
  cobro_id     uuid unique references public.cobros(id),
  fecha        date not null default public.hoy_ec(),
  valor_total  numeric(14,2) not null check (valor_total > 0),
  nota         text,
  aprobado_por uuid default auth.uid(),
  creado       timestamptz not null default now()
);

create table public.fondo_movimientos (
  id              uuid primary key default gen_random_uuid(),
  fondo_id        uuid not null references public.fondos(id),
  fecha           date not null default public.hoy_ec(),
  tipo            text not null check (tipo in ('asignacion','uso','liberacion')),
  valor           numeric(14,2) not null check (valor > 0),
  distribucion_id uuid references public.distribuciones(id),
  movimiento_id   uuid references public.movimientos(id),
  nota            text,
  creado_por      uuid default auth.uid(),
  creado          timestamptz not null default now()
);
alter table public.pagos add constraint pagos_fondo_fk foreign key (fondo_id) references public.fondos(id);

create view public.v_fondos with (security_invoker = true) as
select f.*,
       round(coalesce(sum(case m.tipo when 'asignacion' then m.valor else -m.valor end), 0), 2) as reservado,
       round(coalesce(sum(m.valor) filter (where m.tipo = 'asignacion' and m.fecha >= date_trunc('month', public.hoy_ec())), 0), 2) as asignado_mes,
       round(coalesce(sum(m.valor) filter (where m.tipo = 'uso' and m.fecha >= date_trunc('month', public.hoy_ec())), 0), 2) as usado_mes
from public.fondos f left join public.fondo_movimientos m on m.fondo_id = f.id group by f.id;

-- Aprobar la distribución de un cobro acreditado (o de un valor libre). p_items = [{fondo_id, valor}]
create or replace function public.distribucion_aprobar(p_cobro uuid, p_valor numeric, p_items jsonb, p_nota text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare did uuid; it jsonb; tot numeric := 0; c cobros; disp numeric;
begin
  if not es_admin() then raise exception 'Sólo la administradora aprueba la distribución de fondos'; end if;
  if p_cobro is not null then
    select * into c from cobros where id = p_cobro;
    if c.estado <> 'acreditado' then raise exception 'Sólo se distribuye dinero acreditado (un cheque sin acreditar no es dinero disponible)'; end if;
    if p_valor > c.valor then raise exception 'No se puede distribuir más que el cobro'; end if;
  end if;
  -- No reservar más de lo que hay en cuentas sin reservar
  select coalesce(sum(saldo), 0) - coalesce((select sum(reservado) from v_fondos), 0) into disp from v_saldos where activo;
  if p_valor > disp + 0.004 then raise exception 'Sólo hay % libres para reservar (saldo en cuentas menos lo ya reservado)', round(disp, 2); end if;
  insert into distribuciones (cobro_id, valor_total, nota) values (p_cobro, p_valor, p_nota) returning id into did;
  for it in select * from jsonb_array_elements(p_items) loop
    continue when coalesce((it->>'valor')::numeric, 0) <= 0;
    insert into fondo_movimientos (fondo_id, tipo, valor, distribucion_id, nota) values ((it->>'fondo_id')::uuid, 'asignacion', (it->>'valor')::numeric, did, p_nota);
    tot := tot + (it->>'valor')::numeric;
  end loop;
  if abs(tot - p_valor) > 0.01 then raise exception 'La suma por fondos (%) no coincide con el valor a distribuir (%)', tot, p_valor; end if;
  return did;
end $$;

-- ---------------------------------------------------------------------
-- 5. Pagos con aprobación (generan el egreso y descuentan del fondo)
-- ---------------------------------------------------------------------
create or replace function public.pago_aprobar(p_pago uuid, p_aprobar boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare pg pagos; cp v_cuentas_pagar; mid uuid;
begin
  if not es_admin() then raise exception 'Sólo la administradora aprueba pagos'; end if;
  select * into pg from pagos where id = p_pago for update;
  if pg.estado <> 'por_aprobar' then raise exception 'Este pago ya fue %', pg.estado; end if;
  if not p_aprobar then update pagos set estado = 'rechazado', aprobado_por = auth.uid(), aprobado_en = now() where id = p_pago; return; end if;
  select * into cp from v_cuentas_pagar where id = pg.cuenta_pagar_id;
  if pg.cuenta_pagar_id is not null and pg.valor > cp.saldo + 0.004 then raise exception 'El pago supera el saldo pendiente (%)', cp.saldo; end if;
  insert into movimientos (fecha, tipo, cuenta_id, categoria_id, concepto, valor, metodo, comprobante, origen, origen_id)
  values (pg.fecha, 'egreso', pg.cuenta_id, cp.categoria_id, 'Pago ' || cp.acreedor_nombre || ' · ' || cp.concepto, pg.valor, pg.metodo,
          coalesce(pg.referencia, cp.documento), 'pago', pg.id)
  returning id into mid;
  update pagos set estado = 'aprobado', aprobado_por = auth.uid(), aprobado_en = now(), movimiento_id = mid where id = p_pago;
  if pg.fondo_id is not null and coalesce((select reservado from v_fondos where id = pg.fondo_id), 0) > 0 then
    insert into fondo_movimientos (fondo_id, fecha, tipo, valor, movimiento_id, nota)
    values (pg.fondo_id, pg.fecha, 'uso', least(pg.valor, (select reservado from v_fondos where id = pg.fondo_id)), mid, 'Pago ' || cp.concepto);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Nómina: anticipos y roles de pago
-- ---------------------------------------------------------------------
create table public.anticipos (
  id             uuid primary key default gen_random_uuid(),
  trabajador_id  uuid not null references public.trabajadores(id),
  fecha          date not null default public.hoy_ec(),
  valor          numeric(12,2) not null check (valor > 0),
  cuenta_id      uuid not null references public.cuentas_financieras(id),
  movimiento_id  uuid references public.movimientos(id),
  rol_id         uuid,             -- rol en el que se descontó
  nota           text,
  creado         timestamptz not null default now()
);

create table public.roles_pago (
  id                 uuid primary key default gen_random_uuid(),
  trabajador_id      uuid not null references public.trabajadores(id),
  mes                date not null check (extract(day from mes) = 1),
  horas_trabajadas   numeric(8,2) not null default 0,
  horas_referencia   numeric(8,2) not null default 0,
  sueldo             numeric(12,2) not null default 0,
  horas_extra        numeric(12,2) not null default 0,
  decimo_tercero     numeric(12,2) not null default 0,
  decimo_cuarto      numeric(12,2) not null default 0,
  fondos_reserva     numeric(12,2) not null default 0,
  otros_ingresos     numeric(12,2) not null default 0,
  aporte_personal    numeric(12,2) not null default 0,
  anticipos          numeric(12,2) not null default 0,
  otros_descuentos   numeric(12,2) not null default 0,
  liquido            numeric(12,2) not null default 0,
  aporte_patronal    numeric(12,2) not null default 0,
  provision_decimos  numeric(12,2) not null default 0,   -- si no se mensualizan
  costo_total        numeric(12,2) not null default 0,
  detalle            jsonb,
  estado             text not null default 'borrador' check (estado in ('borrador','aprobado','pagado')),
  cuenta_id          uuid references public.cuentas_financieras(id),
  movimiento_id      uuid references public.movimientos(id),
  pagado_en          date,
  creado             timestamptz not null default now(),
  actualizado        timestamptz not null default now(),
  unique (trabajador_id, mes)
);
create trigger roles_pago_tocar before update on public.roles_pago for each row execute function public.tocar();
alter table public.anticipos add constraint anticipos_rol_fk foreign key (rol_id) references public.roles_pago(id);

create or replace function public.rol_bloqueo() returns trigger language plpgsql as $$
begin
  if current_setting('maboli.pagando', true) = 'si' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' and old.estado <> 'borrador' then raise exception 'Sólo se borran roles en borrador'; end if;
  if tg_op = 'UPDATE' and old.estado = 'pagado' then raise exception 'Un rol pagado no se modifica'; end if;
  if tg_op = 'UPDATE' and new.estado = 'pagado' then raise exception 'Usa el botón "Pagar"'; end if;
  return coalesce(new, old);
end $$;
create trigger roles_pago_bloqueo before update or delete on public.roles_pago for each row execute function public.rol_bloqueo();

create or replace function public.anticipo_registrar(p_trabajador uuid, p_valor numeric, p_cuenta uuid, p_fecha date default null, p_nota text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare aid uuid; mid uuid; cat uuid; nom text;
begin
  if not (tiene_permiso('finanzas', true) and tiene_permiso('personal', true)) and not es_admin() then raise exception 'No tienes permiso'; end if;
  select id into cat from categorias_financieras where nombre = 'Sueldos' and tipo = 'egreso';
  select nombre into nom from trabajadores where id = p_trabajador;
  insert into anticipos (trabajador_id, fecha, valor, cuenta_id, nota) values (p_trabajador, coalesce(p_fecha, hoy_ec()), p_valor, p_cuenta, p_nota) returning id into aid;
  insert into movimientos (fecha, tipo, cuenta_id, categoria_id, concepto, valor, metodo, origen, origen_id)
  values (coalesce(p_fecha, hoy_ec()), 'egreso', p_cuenta, cat, 'Anticipo de sueldo · ' || nom, p_valor, 'efectivo', 'anticipo', aid) returning id into mid;
  update anticipos set movimiento_id = mid where id = aid;
  return aid;
end $$;

-- Pagar un rol aprobado: egreso por el líquido y uso del fondo de sueldos
create or replace function public.rol_pagar(p_rol uuid, p_cuenta uuid, p_fecha date default null, p_metodo text default 'transferencia') returns void
language plpgsql security definer set search_path = public as $$
declare r roles_pago; mid uuid; cat uuid; nom text; fid uuid; f date := coalesce(p_fecha, hoy_ec());
begin
  if not es_admin() then raise exception 'Sólo la administradora paga roles'; end if;
  select * into r from roles_pago where id = p_rol for update;
  if r.estado <> 'aprobado' then raise exception 'Primero aprueba el rol'; end if;
  select id into cat from categorias_financieras where nombre = 'Sueldos' and tipo = 'egreso';
  select nombre into nom from trabajadores where id = r.trabajador_id;
  if r.liquido > 0 then
    insert into movimientos (fecha, tipo, cuenta_id, categoria_id, concepto, valor, metodo, origen, origen_id)
    values (f, 'egreso', p_cuenta, cat, 'Rol de pago ' || to_char(r.mes, 'MM/YYYY') || ' · ' || nom, r.liquido, p_metodo, 'nomina', r.id) returning id into mid;
    select id into fid from fondos where nombre = 'Sueldos del personal';
    if fid is not null and (select reservado from v_fondos where id = fid) > 0 then
      insert into fondo_movimientos (fondo_id, fecha, tipo, valor, movimiento_id, nota)
      values (fid, f, 'uso', least(r.liquido, (select reservado from v_fondos where id = fid)), mid, 'Rol ' || nom);
    end if;
  end if;
  perform set_config('maboli.pagando', 'si', true);
  update roles_pago set estado = 'pagado', cuenta_id = p_cuenta, movimiento_id = mid, pagado_en = f where id = p_rol;
  update anticipos set rol_id = p_rol where trabajador_id = r.trabajador_id and rol_id is null and fecha < (r.mes + interval '1 month')::date;
  perform set_config('maboli.pagando', '', true);
end $$;

-- ---------------------------------------------------------------------
-- 7. Pedido → facturado / cobrado (los estados siguen la vida financiera)
-- ---------------------------------------------------------------------
create or replace function public.pedido_cobrado_auto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update pedidos p set estado = 'cobrado'
  from v_facturas f where f.pedido_id = p.id and f.estado = 'cobrada' and p.estado = 'facturado'
    and f.id in (select factura_id from cobro_aplicaciones where cobro_id = new.id);
  return new;
end $$;
create trigger cobros_pedido_cobrado after update of estado on public.cobros for each row when (new.estado = 'acreditado') execute function public.pedido_cobrado_auto();

-- ---------------------------------------------------------------------
-- 8. Auditoría y seguridad
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['cuentas_financieras','categorias_financieras','cierres_mensuales','movimientos','facturas','notas_credito','cheques',
                           'cobros','cobro_aplicaciones','cuentas_pagar','pagos','fondos','distribuciones','fondo_movimientos','anticipos','roles_pago'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy cf_leer on public.cuentas_financieras for select to authenticated using (tiene_permiso('finanzas'));
create policy cf_esc  on public.cuentas_financieras for insert to authenticated with check (es_admin());
create policy cf_act  on public.cuentas_financieras for update to authenticated using (es_admin()) with check (es_admin());
create policy cat_leer on public.categorias_financieras for select to authenticated using (tiene_permiso('finanzas'));
create policy cat_esc  on public.categorias_financieras for all to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy cie_leer on public.cierres_mensuales for select to authenticated using (tiene_permiso('finanzas'));
create policy cie_ins  on public.cierres_mensuales for insert to authenticated with check (es_admin());
create policy mov_leer on public.movimientos for select to authenticated using (tiene_permiso('finanzas'));
create policy mov_ins  on public.movimientos for insert to authenticated with check (tiene_permiso('finanzas', true) and origen = 'manual' and reverso_de is null and not reversado);
create policy mov_conc on public.movimientos for update to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy fac_leer on public.facturas for select to authenticated using (tiene_permiso('finanzas'));
create policy fac_ins  on public.facturas for insert to authenticated with check (tiene_permiso('finanzas', true));
create policy fac_act  on public.facturas for update to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy nc_leer on public.notas_credito for select to authenticated using (tiene_permiso('finanzas'));
create policy nc_ins  on public.notas_credito for insert to authenticated with check (tiene_permiso('finanzas', true));
create policy ch_leer on public.cheques for select to authenticated using (tiene_permiso('finanzas'));
create policy ch_act  on public.cheques for update to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy cob_leer on public.cobros for select to authenticated using (tiene_permiso('finanzas'));
create policy coba_leer on public.cobro_aplicaciones for select to authenticated using (tiene_permiso('finanzas'));
create policy cp_leer on public.cuentas_pagar for select to authenticated using (tiene_permiso('finanzas'));
create policy cp_ins  on public.cuentas_pagar for insert to authenticated with check (tiene_permiso('finanzas', true));
create policy cp_act  on public.cuentas_pagar for update to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy pag_leer on public.pagos for select to authenticated using (tiene_permiso('finanzas'));
create policy pag_ins  on public.pagos for insert to authenticated with check (tiene_permiso('finanzas', true) and estado = 'por_aprobar' and movimiento_id is null);
create policy fon_leer on public.fondos for select to authenticated using (tiene_permiso('finanzas'));
create policy fon_esc  on public.fondos for all to authenticated using (es_admin()) with check (es_admin());
create policy dis_leer on public.distribuciones for select to authenticated using (tiene_permiso('finanzas'));
create policy fm_leer on public.fondo_movimientos for select to authenticated using (tiene_permiso('finanzas'));
create policy fm_lib  on public.fondo_movimientos for insert to authenticated with check (es_admin() and tipo in ('liberacion','uso') and distribucion_id is null);
create policy ant_leer on public.anticipos for select to authenticated using (es_mi_trabajador(trabajador_id) or tiene_permiso('finanzas'));
-- Roles de pago: cada trabajador ve los suyos; contador y administradora todos
create policy rol_leer on public.roles_pago for select to authenticated using ((es_mi_trabajador(trabajador_id) and estado <> 'borrador') or tiene_permiso('finanzas'));
create policy rol_ins  on public.roles_pago for insert to authenticated with check (tiene_permiso('finanzas', true) and estado = 'borrador');
create policy rol_act  on public.roles_pago for update to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true) and estado in ('borrador','aprobado'));
create policy rol_borr on public.roles_pago for delete to authenticated using (tiene_permiso('finanzas', true) and estado = 'borrador');

-- Finanzas necesita ver los pedidos para facturarlos
create policy ped_leer_fin on public.pedidos for select to authenticated using (tiene_permiso('finanzas'));
create policy prov_leer_fin on public.proveedores for select to authenticated using (tiene_permiso('finanzas'));
create policy pedi_leer_fin on public.pedido_items for select to authenticated using (tiene_permiso('finanzas'));

-- Comprobantes de finanzas en el bucket privado "documentos" (carpeta finanzas/)
create policy documentos_subir_fin on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and name like 'finanzas/%' and public.tiene_permiso('finanzas', true));

-- Los trabajadores consultan horas y sueldo propio para su rol (ya cubierto por políticas de la fase 3)
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;
revoke execute on function public._cobro_acreditar(uuid, date) from public, anon, authenticated;
