-- =====================================================================
-- Maboli ERP · Ventas del facturador
-- Historial de facturas emitidas en el facturador externo (reporte "Ventas Detallado").
-- Sirve para análisis (ventas por mes, producto y cliente). NO crea cuentas por cobrar.
-- Requiere 0001 a 0010. Se puede ejecutar más de una vez.
-- =====================================================================

set timezone = 'America/Guayaquil';

-- Nombre con que el facturador escribe cada producto → producto del catálogo
create table if not exists public.producto_alias (
  texto       text primary key,                 -- descripción normalizada (mayúsculas, sin tildes)
  producto_id uuid not null references public.productos(id) on delete cascade,
  creado      timestamptz not null default now()
);

create table if not exists public.ventas_facturador (
  id          uuid primary key default gen_random_uuid(),
  numero      text not null unique,
  tipo        text not null default 'FACTURA',
  fecha       date not null,
  cliente     text not null,
  ruc         text,
  cadena_id   uuid references public.cadenas(id),
  subtotal    numeric(14,2) not null default 0,
  iva         numeric(14,2) not null default 0,
  total       numeric(14,2) not null default 0,
  importado   timestamptz not null default now(),
  importado_por uuid default auth.uid()
);
create index if not exists ventas_facturador_fecha on public.ventas_facturador (fecha);
create index if not exists ventas_facturador_cadena on public.ventas_facturador (cadena_id, fecha);

create table if not exists public.ventas_facturador_items (
  venta_id    uuid not null references public.ventas_facturador(id) on delete cascade,
  linea       int not null,
  descripcion text not null,
  producto_id uuid references public.productos(id),
  cantidad    numeric(12,2) not null,
  precio      numeric(12,4) not null,
  descuento   numeric(12,2) not null default 0,
  iva_pct     numeric(5,2) not null default 0,
  subtotal    numeric(14,2) not null,
  iva         numeric(14,2) not null default 0,
  total       numeric(14,2) not null,
  primary key (venta_id, linea)
);
create index if not exists vfi_producto on public.ventas_facturador_items (producto_id);

alter table public.producto_alias enable row level security;
alter table public.ventas_facturador enable row level security;
alter table public.ventas_facturador_items enable row level security;
drop policy if exists alias_leer on public.producto_alias;
drop policy if exists alias_esc on public.producto_alias;
drop policy if exists vf_leer on public.ventas_facturador;
drop policy if exists vfi_leer on public.ventas_facturador_items;
create policy alias_leer on public.producto_alias for select to authenticated using (tiene_permiso('finanzas') or tiene_permiso('catalogo'));
create policy alias_esc on public.producto_alias for all to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy vf_leer on public.ventas_facturador for select to authenticated using (tiene_permiso('finanzas'));
create policy vfi_leer on public.ventas_facturador_items for select to authenticated using (tiene_permiso('finanzas'));
grant select, insert, update, delete on public.producto_alias to authenticated;
grant select on public.ventas_facturador, public.ventas_facturador_items to authenticated;
revoke all on public.producto_alias, public.ventas_facturador, public.ventas_facturador_items from anon;

-- Importar: p_docs = [{numero, tipo, fecha, cliente, ruc, cadena_id, lineas:[{linea, descripcion, producto_id, cantidad, precio, descuento, iva_pct, subtotal, iva, total}]}]
-- Las facturas que ya estaban (mismo número) se dejan como están: no se duplican.
create or replace function public.ventas_importar(p_docs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; l jsonb; vid uuid; nuevos int := 0; repetidos int := 0; lineas int := 0;
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso para importar ventas'; end if;
  for d in select * from jsonb_array_elements(p_docs) loop
    if exists (select 1 from ventas_facturador where numero = d->>'numero') then repetidos := repetidos + 1; continue; end if;
    insert into ventas_facturador (numero, tipo, fecha, cliente, ruc, cadena_id, subtotal, iva, total)
    values (d->>'numero', coalesce(d->>'tipo', 'FACTURA'), (d->>'fecha')::date, d->>'cliente', nullif(d->>'ruc', ''),
            coalesce(nullif(d->>'cadena_id', '')::uuid, (select id from cadenas where ruc = d->>'ruc' and coalesce(d->>'ruc', '') <> '' limit 1)),
            (select coalesce(sum((x->>'subtotal')::numeric), 0) from jsonb_array_elements(d->'lineas') x),
            (select coalesce(sum((x->>'iva')::numeric), 0) from jsonb_array_elements(d->'lineas') x),
            (select coalesce(sum((x->>'total')::numeric), 0) from jsonb_array_elements(d->'lineas') x))
    returning id into vid;
    for l in select * from jsonb_array_elements(d->'lineas') loop
      insert into ventas_facturador_items (venta_id, linea, descripcion, producto_id, cantidad, precio, descuento, iva_pct, subtotal, iva, total)
      values (vid, (l->>'linea')::int, l->>'descripcion', nullif(l->>'producto_id', '')::uuid, (l->>'cantidad')::numeric, (l->>'precio')::numeric,
              coalesce((l->>'descuento')::numeric, 0), coalesce((l->>'iva_pct')::numeric, 0), (l->>'subtotal')::numeric,
              coalesce((l->>'iva')::numeric, 0), (l->>'total')::numeric);
      lineas := lineas + 1;
    end loop;
    nuevos := nuevos + 1;
  end loop;
  return jsonb_build_object('nuevos', nuevos, 'repetidos', repetidos, 'lineas', lineas);
end $$;

-- Volver a enlazar líneas sin producto cuando se agrega un alias nuevo
create or replace function public.ventas_reenlazar() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not tiene_permiso('finanzas', true) then raise exception 'Sin permiso'; end if;
  update ventas_facturador_items i set producto_id = a.producto_id
    from producto_alias a
   where i.producto_id is null
     and a.texto = trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           upper(translate(i.descripcion, 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')),
           '(\d+)\s*(GRS?|G)\M', '\1G', 'g'), '\mGALLETAS\M', 'GALLETA', 'g'), '\mCOC\M', 'COCO', 'g'), '\m(DE|CON|SABOR)\M', ' ', 'g'), '\s+', ' ', 'g'));
  get diagnostics n = row_count;
  update ventas_facturador v set cadena_id = c.id from cadenas c where v.cadena_id is null and v.ruc is not null and c.ruc = v.ruc;
  return n;
end $$;

-- Resumen por mes, cliente y producto (para los informes)
create or replace view public.v_ventas_facturador with (security_invoker = true) as
select v.fecha, date_trunc('month', v.fecha)::date as mes, v.numero, v.cliente, v.ruc, v.cadena_id, c.nombre as cadena_nombre,
       i.linea, i.descripcion, i.producto_id, p.nombre_comercial, p.categoria_id, i.cantidad, i.precio, i.subtotal, i.iva, i.total
from public.ventas_facturador v join public.ventas_facturador_items i on i.venta_id = v.id
left join public.cadenas c on c.id = v.cadena_id left join public.productos p on p.id = i.producto_id;
grant select on public.v_ventas_facturador to authenticated;

revoke all on function public.ventas_importar(jsonb), public.ventas_reenlazar() from public, anon;
grant execute on function public.ventas_importar(jsonb), public.ventas_reenlazar() to authenticated;
