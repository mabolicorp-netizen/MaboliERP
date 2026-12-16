-- =====================================================================
-- Maboli ERP · Resultado del mes (Financiero)
-- Formulario mensual de ingresos y gastos para calcular utilidad, punto de
-- equilibrio, ahorro sugerido y reserva para sueldos.
-- Requiere 0001 a 0011. Se puede ejecutar más de una vez.
-- =====================================================================
set timezone = 'America/Guayaquil';

create table if not exists public.finanzas_mes (
  mes         date primary key check (extract(day from mes) = 1),
  ahorro_pct  numeric(5,2) not null default 20 check (ahorro_pct between 0 and 100),
  fondo_meses numeric(4,1) not null default 3 check (fondo_meses >= 0),
  notas       text,
  cerrado     boolean not null default false,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  actualizado_por uuid default auth.uid()
);

create table if not exists public.finanzas_mes_lineas (
  id       uuid primary key default gen_random_uuid(),
  mes      date not null references public.finanzas_mes(mes) on delete cascade,
  grupo    text not null check (grupo in ('ingreso','costo_variable','sueldo','gasto_fijo','impuesto')),
  concepto text not null check (length(trim(concepto)) > 0),
  valor    numeric(14,2) not null default 0 check (valor >= 0),
  orden    int not null default 0,
  unique (mes, grupo, concepto)
);
create index if not exists fml_mes on public.finanzas_mes_lineas (mes);

-- Un mes cerrado no se modifica (sólo la administradora puede reabrirlo)
create or replace function public.finanzas_mes_bloqueo() returns trigger language plpgsql as $$
declare m date := coalesce(new.mes, old.mes);
begin
  if tg_table_name = 'finanzas_mes' then
    if tg_op = 'UPDATE' and old.cerrado and new.cerrado then raise exception 'El mes % está cerrado. Reábrelo para cambiarlo.', to_char(m, 'MM/YYYY'); end if;
    if tg_op = 'UPDATE' and old.cerrado and not new.cerrado and not es_admin() then raise exception 'Sólo la administradora puede reabrir un mes cerrado.'; end if;
    if tg_op = 'DELETE' and old.cerrado then raise exception 'No se puede borrar un mes cerrado.'; end if;
    if tg_op = 'UPDATE' then new.actualizado := now(); new.actualizado_por := auth.uid(); end if;
    return coalesce(new, old);
  end if;
  if exists (select 1 from public.finanzas_mes where mes = m and cerrado) then
    raise exception 'El mes % está cerrado. Reábrelo para cambiarlo.', to_char(m, 'MM/YYYY');
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists finanzas_mes_bloqueo on public.finanzas_mes;
create trigger finanzas_mes_bloqueo before update or delete on public.finanzas_mes for each row execute function public.finanzas_mes_bloqueo();
drop trigger if exists finanzas_mes_lineas_bloqueo on public.finanzas_mes_lineas;
create trigger finanzas_mes_lineas_bloqueo before insert or update or delete on public.finanzas_mes_lineas for each row execute function public.finanzas_mes_bloqueo();

do $$ declare t text; begin
  foreach t in array array['finanzas_mes','finanzas_mes_lineas'] loop
    execute format('drop trigger if exists %I_auditar on public.%I', t, t);
    execute format('create trigger %I_auditar after insert or update or delete on public.%I for each row execute function public.auditar()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists fm_leer on public.finanzas_mes;
drop policy if exists fm_esc on public.finanzas_mes;
drop policy if exists fml_leer on public.finanzas_mes_lineas;
drop policy if exists fml_esc on public.finanzas_mes_lineas;
create policy fm_leer on public.finanzas_mes for select to authenticated using (tiene_permiso('finanzas'));
create policy fm_esc on public.finanzas_mes for all to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
create policy fml_leer on public.finanzas_mes_lineas for select to authenticated using (tiene_permiso('finanzas'));
create policy fml_esc on public.finanzas_mes_lineas for all to authenticated using (tiene_permiso('finanzas', true)) with check (tiene_permiso('finanzas', true));
grant select, insert, update, delete on public.finanzas_mes, public.finanzas_mes_lineas to authenticated;

-- Guarda el formulario completo del mes en un solo paso
create or replace function public.finanzas_mes_guardar(p_mes date, p_ahorro_pct numeric, p_fondo_meses numeric, p_notas text, p_lineas jsonb)
returns void language plpgsql as $$
declare m date := date_trunc('month', p_mes)::date;
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso para registrar finanzas.'; end if;
  insert into public.finanzas_mes (mes, ahorro_pct, fondo_meses, notas) values (m, coalesce(p_ahorro_pct, 20), coalesce(p_fondo_meses, 3), p_notas)
  on conflict (mes) do update set ahorro_pct = excluded.ahorro_pct, fondo_meses = excluded.fondo_meses, notas = excluded.notas;
  delete from public.finanzas_mes_lineas where mes = m;
  insert into public.finanzas_mes_lineas (mes, grupo, concepto, valor, orden)
  select m, l->>'grupo', trim(l->>'concepto'), round(coalesce((l->>'valor')::numeric, 0), 2), (row_number() over ())::int
  from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) l
  where trim(coalesce(l->>'concepto', '')) <> ''
  on conflict (mes, grupo, concepto) do update set valor = public.finanzas_mes_lineas.valor + excluded.valor;
end $$;

create or replace function public.finanzas_mes_cerrar(p_mes date, p_cerrar boolean) returns void language plpgsql as $$
begin
  if not tiene_permiso('finanzas', true) then raise exception 'No tienes permiso.'; end if;
  update public.finanzas_mes set cerrado = p_cerrar where mes = date_trunc('month', p_mes)::date;
  if not found then raise exception 'Primero guarda el mes.'; end if;
end $$;
grant execute on function public.finanzas_mes_guardar(date, numeric, numeric, text, jsonb), public.finanzas_mes_cerrar(date, boolean) to authenticated;
