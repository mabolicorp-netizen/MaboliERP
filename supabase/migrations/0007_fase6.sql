-- =====================================================================
-- Maboli ERP · Fase 6
-- Maquinaria y mantenimiento, presupuestos, calidad (controles, acciones correctivas,
-- documentación sanitaria), máquinas usadas en cada producción y cierres de informes.
-- Requiere 0001 a 0006. Ejecutar una sola vez en Supabase.
-- =====================================================================

set timezone = 'America/Guayaquil';

insert into public.parametros (clave, valor, descripcion) values
  ('estab_verde_pct',        '5',  'Estabilidad: desviación máxima (%) frente a lo esperado para estar en verde'),
  ('estab_amarillo_pct',     '10', 'Estabilidad: desviación máxima (%) para amarillo; más que esto es rojo'),
  ('tolerancia_peso_pct',    '3',  'Peso neto: tolerancia (%) por debajo del gramaje declarado'),
  ('dias_alerta_documentos', '60', 'Días de anticipación para avisar renovaciones de documentos sanitarios'),
  ('dias_liquidez_minima',   '30', 'Días de gastos fijos que deberían estar cubiertos con el dinero disponible')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------
-- 1. Maquinaria y mantenimiento
-- ---------------------------------------------------------------------
create table public.maquinas (
  id                 uuid primary key default gen_random_uuid(),
  nombre             text not null unique,
  tipo               text,
  marca_modelo       text,
  fecha_adquisicion  date,
  inversion          numeric(12,2) not null default 0 check (inversion >= 0),
  capacidad          text,                      -- descripción libre: "12 kg por parada"
  capacidad_kg_hora  numeric(10,2) check (capacidad_kg_hora >= 0),
  vida_util_anios    numeric(5,1) check (vida_util_anios > 0),
  frecuencia_mant_dias int check (frecuencia_mant_dias > 0),
  estado             text not null default 'activa' check (estado in ('activa','en_mantenimiento','baja')),
  notas              text,
  es_prueba          boolean not null default false,
  creado             timestamptz not null default now(),
  actualizado        timestamptz not null default now()
);
create trigger maquinas_tocar before update on public.maquinas for each row execute function public.tocar();

create table public.mantenimientos (
  id               uuid primary key default gen_random_uuid(),
  maquina_id       uuid not null references public.maquinas(id) on delete cascade,
  tipo             text not null check (tipo in ('preventivo','correctivo')),
  fecha_programada date,
  fecha_realizada  date,
  costo            numeric(12,2) not null default 0 check (costo >= 0),
  horas_parada     numeric(8,2) check (horas_parada >= 0),
  descripcion      text not null,
  responsable      text,
  estado           text not null default 'programado' check (estado in ('programado','realizado','cancelado')),
  creado_por       uuid default auth.uid(),
  creado           timestamptz not null default now(),
  check (fecha_programada is not null or fecha_realizada is not null)
);
create index on public.mantenimientos (maquina_id, coalesce(fecha_realizada, fecha_programada));

-- Máquinas usadas en cada registro de producción (para comparar antes y después)
create table public.registro_maquinas (
  registro_id uuid not null references public.produccion_registros(id) on delete cascade,
  maquina_id  uuid not null references public.maquinas(id),
  primary key (registro_id, maquina_id)
);

-- ---------------------------------------------------------------------
-- 2. Presupuestos mensuales por categoría
-- ---------------------------------------------------------------------
create table public.presupuestos (
  id           uuid primary key default gen_random_uuid(),
  mes          date not null check (extract(day from mes) = 1),
  categoria_id uuid not null references public.categorias_financieras(id),
  valor        numeric(14,2) not null check (valor >= 0),
  nota         text,
  actualizado  timestamptz not null default now(),
  unique (mes, categoria_id)
);
create trigger presupuestos_tocar before update on public.presupuestos for each row execute function public.tocar();

-- ---------------------------------------------------------------------
-- 3. Calidad
-- ---------------------------------------------------------------------
create table public.controles_calidad (
  id            uuid primary key default gen_random_uuid(),
  fecha         date not null default public.hoy_ec(),
  tipo          text not null check (tipo in ('limpieza','higiene','almacenamiento','peso_neto','mantenimiento','materia_prima','producto','otro')),
  area          text,
  producto_id   uuid references public.productos(id),
  lote          text,
  registro_id   uuid references public.produccion_registros(id) on delete set null,
  resultado     text not null check (resultado in ('conforme','observacion','no_conforme')),
  mediciones    jsonb,                -- p. ej. pesos de la muestra [101.2, 99.8, ...]
  objetivo      numeric(10,3),        -- p. ej. gramaje declarado
  detalle       text,
  responsable   text,
  foto_path     text,
  registrado_por uuid default auth.uid(),
  creado        timestamptz not null default now()
);
create index on public.controles_calidad (fecha);

create table public.acciones_correctivas (
  id           uuid primary key default gen_random_uuid(),
  fecha        date not null default public.hoy_ec(),
  origen       text not null check (origen in ('control','produccion','estabilidad','devolucion','cliente','mantenimiento','otro')),
  referencia   text,
  control_id   uuid references public.controles_calidad(id) on delete set null,
  producto_id  uuid references public.productos(id),
  lote         text,
  descripcion  text not null,
  causa        text,
  accion       text,
  responsable  text,
  fecha_limite date,
  estado       text not null default 'abierta' check (estado in ('abierta','en_proceso','cerrada')),
  verificacion text,
  cerrada_en   date,
  creado_por   uuid default auth.uid(),
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now(),
  check (estado <> 'cerrada' or coalesce(trim(verificacion), '') <> '')
);
create trigger acciones_tocar before update on public.acciones_correctivas for each row execute function public.tocar();

create table public.documentos_sanitarios (
  id           uuid primary key default gen_random_uuid(),
  tipo         text not null check (tipo in ('notificacion_sanitaria','ficha_tecnica','permiso_funcionamiento','certificado','analisis','calificacion_artesanal','otro')),
  nombre       text not null,
  numero       text,
  entidad      text,
  producto_id  uuid references public.productos(id),
  emision      date,
  vencimiento  date,
  archivo_path text,
  notas        text,
  activo       boolean not null default true,
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now()
);
create trigger documentos_tocar before update on public.documentos_sanitarios for each row execute function public.tocar();

-- ---------------------------------------------------------------------
-- 4. Cierres de informes mensuales (versiones históricas)
-- ---------------------------------------------------------------------
create table public.informes (
  id         uuid primary key default gen_random_uuid(),
  mes        date not null check (extract(day from mes) = 1),
  tipo       text not null,
  datos      jsonb not null,
  nota       text,
  creado_por uuid default auth.uid(),
  creado     timestamptz not null default now()
);
create index on public.informes (mes, tipo);

-- Trazabilidad: lote de producto → registro, consumos y despachos
create view public.v_trazabilidad_lotes with (security_invoker = true) as
select l.id as lote_id, l.producto_id, p.nombre_comercial, p.codigo_interno, l.lote, l.fecha_elaboracion, l.vencimiento,
       l.cantidad_inicial, l.saldo, l.estado, l.motivo_estado,
       r.id as registro_id, r.fecha as fecha_produccion, r.personal, r.paradas, r.kg, r.unidades as unidades_registro
from public.producto_lotes l
join public.productos p on p.id = l.producto_id
left join public.produccion_registros r on r.producto_id = l.producto_id and r.estado = 'aprobado'
  and coalesce(nullif(r.lote, ''), p.codigo_interno || '-' || to_char(r.fecha, 'YYMMDD')) = l.lote;

-- ---------------------------------------------------------------------
-- 5. Auditoría y seguridad
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['maquinas','mantenimientos','registro_maquinas','presupuestos','controles_calidad','acciones_correctivas','documentos_sanitarios','informes'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy maq_leer on public.maquinas for select to authenticated using (tiene_permiso('maquinaria') or tiene_permiso('produccion') or tiene_permiso('calidad'));
create policy maq_esc  on public.maquinas for all to authenticated using (tiene_permiso('maquinaria', true)) with check (tiene_permiso('maquinaria', true));
create policy man_leer on public.mantenimientos for select to authenticated using (tiene_permiso('maquinaria') or tiene_permiso('produccion') or tiene_permiso('calidad'));
create policy man_esc  on public.mantenimientos for all to authenticated
  using (tiene_permiso('maquinaria', true) or tiene_permiso('calidad', true)) with check (tiene_permiso('maquinaria', true) or tiene_permiso('calidad', true));
create policy rm_leer on public.registro_maquinas for select to authenticated using (tiene_permiso('produccion') or tiene_permiso('maquinaria'));
create policy rm_esc  on public.registro_maquinas for all to authenticated using (tiene_permiso('produccion', true)) with check (tiene_permiso('produccion', true));
create policy pre_leer on public.presupuestos for select to authenticated using (tiene_permiso('finanzas'));
create policy pre_esc  on public.presupuestos for all to authenticated using (es_admin()) with check (es_admin());
create policy cc_leer on public.controles_calidad for select to authenticated using (tiene_permiso('calidad'));
create policy cc_ins  on public.controles_calidad for insert to authenticated with check (tiene_permiso('calidad', true));
create policy cc_act  on public.controles_calidad for update to authenticated using (es_admin()) with check (es_admin());
create policy ac_leer on public.acciones_correctivas for select to authenticated using (tiene_permiso('calidad') or tiene_permiso('produccion'));
create policy ac_ins  on public.acciones_correctivas for insert to authenticated with check (tiene_permiso('calidad', true) or tiene_permiso('produccion', true));
create policy ac_act  on public.acciones_correctivas for update to authenticated using (tiene_permiso('calidad', true)) with check (tiene_permiso('calidad', true));
create policy ds_leer on public.documentos_sanitarios for select to authenticated using (tiene_permiso('calidad'));
create policy ds_esc  on public.documentos_sanitarios for all to authenticated using (es_admin()) with check (es_admin());
create policy inf_leer on public.informes for select to authenticated using (tiene_permiso('reportes'));
create policy inf_ins  on public.informes for insert to authenticated with check (tiene_permiso('reportes') and (es_admin() or tiene_permiso('finanzas', true)));

-- Calidad necesita ver lotes, registros y despachos para la trazabilidad
create policy lotes_leer_cal on public.producto_lotes for select to authenticated using (tiene_permiso('calidad'));
create policy pmov_leer_cal on public.producto_movimientos for select to authenticated using (tiene_permiso('calidad'));
create policy reg_leer_cal on public.produccion_registros for select to authenticated using (tiene_permiso('calidad'));
create policy cons_leer_cal on public.produccion_consumos for select to authenticated using (tiene_permiso('calidad'));
-- Reportes (contador) lee la operación para los informes
create policy reg_leer_rep on public.produccion_registros for select to authenticated using (tiene_permiso('reportes'));
create policy ped_leer_rep on public.pedidos for select to authenticated using (tiene_permiso('reportes'));
create policy pedi_leer_rep on public.pedido_items for select to authenticated using (tiene_permiso('reportes'));

create policy mat_leer_cal on public.materiales for select to authenticated using (tiene_permiso('calidad') or tiene_permiso('reportes'));
create policy matl_leer_cal on public.material_lotes for select to authenticated using (tiene_permiso('calidad') or tiene_permiso('reportes'));
create policy matm_leer_cal on public.material_movimientos for select to authenticated using (tiene_permiso('calidad') or tiene_permiso('reportes'));
create policy ped_leer_cal on public.pedidos for select to authenticated using (tiene_permiso('calidad'));
create policy suc_leer_cal on public.sucursales for select to authenticated using (tiene_permiso('calidad'));
create policy dev_leer_cal on public.devoluciones for select to authenticated using (tiene_permiso('calidad') or tiene_permiso('reportes'));
create policy vis_leer_rep on public.visitas for select to authenticated using (tiene_permiso('reportes'));
create policy rec_leer_rep on public.recepciones for select to authenticated using (tiene_permiso('reportes'));
create policy po_leer_rep on public.produccion_ordenes for select to authenticated using (tiene_permiso('reportes'));
create policy pc_leer_rep on public.produccion_consumos for select to authenticated using (tiene_permiso('reportes'));
create policy pl_leer_rep on public.producto_lotes for select to authenticated using (tiene_permiso('reportes'));
create policy maq_leer_rep on public.maquinas for select to authenticated using (tiene_permiso('reportes'));
create policy man_leer_rep on public.mantenimientos for select to authenticated using (tiene_permiso('reportes'));
create policy rm_leer_rep on public.registro_maquinas for select to authenticated using (tiene_permiso('reportes'));
create policy cc_leer_rep on public.controles_calidad for select to authenticated using (tiene_permiso('reportes'));
create policy ac_leer_rep on public.acciones_correctivas for select to authenticated using (tiene_permiso('reportes'));

-- Calidad también puede bloquear o liberar lotes no aptos
create or replace function public.producto_lote_estado(p_lote uuid, p_estado text, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l producto_lotes;
begin
  if not (tiene_permiso('inventario', true) or tiene_permiso('calidad', true)) then raise exception 'No tienes permiso para cambiar el estado del lote'; end if;
  if p_estado not in ('disponible','bloqueado','no_comercializable') then raise exception 'Estado no válido'; end if;
  if p_estado <> 'disponible' and coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo'; end if;
  select * into l from producto_lotes where id = p_lote for update;
  if not found then raise exception 'Lote no encontrado'; end if;
  update producto_lotes set estado = p_estado, motivo_estado = p_motivo where id = p_lote;
  insert into producto_movimientos (producto_id, lote_id, tipo, cantidad, nota)
  values (l.producto_id, p_lote, 'estado', 0, l.estado || ' → ' || p_estado || coalesce(': ' || p_motivo, ''));
end $$;

-- Archivos de calidad en el bucket privado "documentos" (carpeta calidad/)
create policy documentos_subir_cal on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and name like 'calidad/%' and public.tiene_permiso('calidad', true));
create policy documentos_leer_cal on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and name like 'calidad/%' and public.tiene_permiso('calidad'));

grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._material_salida(uuid, numeric, text, date, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._producto_salida(uuid, int, text, text, uuid, uuid, date) from public, anon, authenticated;
revoke execute on function public._cobro_acreditar(uuid, date) from public, anon, authenticated;

-- Producción también lleva el control de máquinas y mantenimientos
insert into public.rol_permisos (rol, modulo, leer, escribir) values ('produccion', 'maquinaria', true, true)
on conflict do nothing;
