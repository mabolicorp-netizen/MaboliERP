-- =====================================================================
-- Maboli ERP · Fase 1
-- Seguridad (usuarios, roles, permisos, auditoría), parámetros, feriados,
-- catálogo visual de productos, cadenas/clientes y sucursales.
-- Ejecutar una sola vez en Supabase: SQL Editor > New query > pegar > Run.
-- Moneda: USD. Zona horaria: America/Guayaquil.
-- =====================================================================

set timezone = 'America/Guayaquil';
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Roles, perfiles y permisos
-- ---------------------------------------------------------------------
create table public.roles (
  id          text primary key,
  nombre      text not null,
  descripcion text,
  sistema     boolean not null default false   -- los roles del sistema no se borran
);

insert into public.roles (id, nombre, descripcion, sistema) values
  ('admin',      'Administradora general', 'Acceso completo', true),
  ('produccion', 'Personal de producción', 'Asistencia, planificación, producción, recetas autorizadas, calidad y roles propios', true),
  ('comercial',  'Personal comercial',     'Visitas, percha, sugeridos, pedidos y entregas', true),
  ('contador',   'Contador',               'Finanzas y personal según permisos', true),
  ('sin_rol',    'Pendiente de aprobación','Usuario nuevo sin acceso hasta que la administradora asigne un rol', true);

create table public.modulos (
  id     text primary key,
  nombre text not null,
  fase   int  not null
);

insert into public.modulos (id, nombre, fase) values
  ('dashboard',     'Dashboard gerencial', 1),
  ('catalogo',      'Catálogo de productos', 1),
  ('costos',        'Costos de fabricación', 1),
  ('precios',       'Precios y códigos por cliente', 1),
  ('clientes',      'Supermercados y sucursales', 1),
  ('configuracion', 'Parámetros y feriados', 1),
  ('usuarios',      'Usuarios y permisos', 1),
  ('auditoria',     'Auditoría', 1),
  ('pedidos',       'Pedidos', 2),
  ('inventario',    'Inventarios', 2),
  ('recetas',       'Recetas', 2),
  ('produccion',    'Producción', 3),
  ('compras',       'Compras', 3),
  ('personal',      'Personal', 3),
  ('visitas',       'Visitas y sugeridos', 4),
  ('distribucion',  'Distribución', 4),
  ('devoluciones',  'Devoluciones', 4),
  ('finanzas',      'Finanzas', 5),
  ('reportes',      'Reportes', 6),
  ('calidad',       'Calidad', 6),
  ('maquinaria',    'Maquinaria', 6),
  ('asistente',     'Asistente inteligente', 7);

create table public.rol_permisos (
  rol      text not null references public.roles(id) on delete cascade,
  modulo   text not null references public.modulos(id) on delete cascade,
  leer     boolean not null default false,
  escribir boolean not null default false,
  primary key (rol, modulo)
);

-- Permisos iniciales (la administradora siempre tiene todo, no necesita filas)
insert into public.rol_permisos (rol, modulo, leer, escribir) values
  ('comercial', 'catalogo', true, false),
  ('comercial', 'precios', true, false),
  ('comercial', 'clientes', true, true),
  ('comercial', 'pedidos', true, true),
  ('comercial', 'visitas', true, true),
  ('comercial', 'distribucion', true, true),
  ('comercial', 'devoluciones', true, true),
  ('produccion', 'catalogo', true, false),
  ('produccion', 'recetas', true, false),
  ('produccion', 'produccion', true, true),
  ('produccion', 'personal', true, false),
  ('produccion', 'calidad', true, true),
  ('contador', 'dashboard', true, false),
  ('contador', 'catalogo', true, false),
  ('contador', 'costos', true, false),
  ('contador', 'precios', true, false),
  ('contador', 'clientes', true, false),
  ('contador', 'finanzas', true, true),
  ('contador', 'personal', true, false),
  ('contador', 'reportes', true, false);

create table public.perfiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  nombre     text not null default '',
  email      text,
  rol        text not null default 'sin_rol' references public.roles(id),
  activo     boolean not null default true,
  creado     timestamptz not null default now()
);

-- Permisos individuales que suman o quitan sobre los del rol
create table public.usuario_permisos (
  usuario  uuid not null references public.perfiles(id) on delete cascade,
  modulo   text not null references public.modulos(id) on delete cascade,
  leer     boolean not null default false,
  escribir boolean not null default false,
  primary key (usuario, modulo)
);

-- ¿El usuario actual es administradora activa?
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and rol = 'admin' and activo);
$$;

-- ¿El usuario actual puede leer / escribir un módulo?
create or replace function public.tiene_permiso(p_modulo text, p_escribir boolean default false)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_admin() or exists (
    select 1 from perfiles pf
    left join usuario_permisos up on up.usuario = pf.id and up.modulo = p_modulo
    left join rol_permisos rp on rp.rol = pf.rol and rp.modulo = p_modulo
    where pf.id = auth.uid() and pf.activo
      and coalesce(up.leer, rp.leer, false)
      and (not p_escribir or coalesce(up.escribir, rp.escribir, false))
  );
$$;

-- Al registrarse alguien se crea su perfil. La primera cuenta es la administradora;
-- las demás quedan "sin_rol" hasta que la administradora las apruebe.
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into perfiles (id, nombre, email, rol)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
          new.email,
          case when exists (select 1 from perfiles) then 'sin_rol' else 'admin' end);
  return new;
end $$;

create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.crear_perfil();

-- ---------------------------------------------------------------------
-- 2. Auditoría (historial de cambios de cualquier tabla)
-- ---------------------------------------------------------------------
create table public.auditoria (
  id          bigint generated always as identity primary key,
  tabla       text not null,
  registro_id text,
  accion      text not null,           -- INSERT, UPDATE, DELETE
  antes       jsonb,
  despues     jsonb,
  usuario     uuid default auth.uid(),
  fecha       timestamptz not null default now()
);

create or replace function public.auditar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into auditoria (tabla, registro_id, accion, antes, despues)
  values (tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'id',
                   (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'clave'),
          tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

-- Marca de "actualizado"
create or replace function public.tocar() returns trigger language plpgsql as $$
begin new.actualizado = now(); return new; end $$;

-- ---------------------------------------------------------------------
-- 3. Parámetros de la empresa y feriados
-- ---------------------------------------------------------------------
create table public.parametros (
  clave       text primary key,
  valor       jsonb not null,
  descripcion text,
  actualizado timestamptz not null default now()
);

insert into public.parametros (clave, valor, descripcion) values
  ('empresa_nombre',        '"Maboli"', 'Nombre comercial'),
  ('moneda',                '"USD"', 'Moneda del sistema'),
  ('zona_horaria',          '"America/Guayaquil"', 'Zona horaria'),
  ('ciudad_produccion',     '"Azogues"', 'Ciudad de la planta (para feriados locales)'),
  ('dias_produccion',       '[1,2,3]', 'Días habituales de producción (1 = lunes … 7 = domingo)'),
  ('max_sabores_dia',       '3', 'Máximo de sabores por jornada'),
  ('sabores_dia_preferido', '2', 'Sabores por jornada preferidos'),
  ('horas_mes_referencia',  '80', 'Horas mensuales de referencia del personal'),
  ('alertas_horas',         '[75,90,100]', 'Porcentajes de alerta de horas planificadas'),
  ('dias_alerta_vencimiento','30', 'Días antes del vencimiento para alertar');

create table public.feriados (
  id      uuid primary key default gen_random_uuid(),
  fecha   date not null,
  nombre  text not null,
  ambito  text not null default 'nacional' check (ambito in ('nacional','local')),
  unique (fecha, nombre)
);
-- Los feriados se cargan desde la pantalla Configuración > Feriados
-- (deben revisarse cada año con el decreto oficial).

-- ---------------------------------------------------------------------
-- 4. Catálogo visual de productos
-- ---------------------------------------------------------------------
create table public.categorias (
  id     uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  activo boolean not null default true
);

create table public.lineas (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null unique,
  descripcion text,
  activo      boolean not null default true
);

create table public.sabores (
  id     uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  color  text not null default '#E8D5C4' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  activo boolean not null default true
);

create table public.productos (
  id               uuid primary key default gen_random_uuid(),
  codigo_interno   text not null unique,
  codigo_barras    text unique,
  nombre_comercial text not null,
  categoria_id     uuid references public.categorias(id),
  linea_id         uuid references public.lineas(id),
  sabor_id         uuid references public.sabores(id),
  gramaje_g        numeric(10,2) check (gramaje_g > 0),
  unidades_caja    int check (unidades_caja > 0),
  vida_util_dias   int check (vida_util_dias > 0),
  stock_minimo     int not null default 0 check (stock_minimo >= 0),
  stock_maximo     int check (stock_maximo is null or stock_maximo >= stock_minimo),
  stock_seguridad  int not null default 0 check (stock_seguridad >= 0),
  receta_id        uuid,                 -- se enlaza en la Fase 2 (recetas)
  estado           text not null default 'activo' check (estado in ('activo','inactivo','en_desarrollo')),
  foto_path        text,                 -- ruta en el bucket "catalogo"
  es_prueba        boolean not null default false,
  creado           timestamptz not null default now(),
  actualizado      timestamptz not null default now()
);
create trigger productos_tocar before update on public.productos for each row execute function public.tocar();

-- Costos separados: el personal de producción ve el catálogo pero no los costos
create table public.producto_costos (
  producto_id       uuid primary key references public.productos(id) on delete cascade,
  costo_fabricacion numeric(12,4) not null default 0 check (costo_fabricacion >= 0),
  actualizado       timestamptz not null default now()
);
create trigger producto_costos_tocar before update on public.producto_costos for each row execute function public.tocar();

-- ---------------------------------------------------------------------
-- 5. Cadenas, clientes y sucursales
-- ---------------------------------------------------------------------
create table public.cadenas (
  id                  uuid primary key default gen_random_uuid(),
  nombre              text not null unique,
  tipo                text not null default 'cadena' check (tipo in ('cadena','cliente_directo','independiente')),
  ruc                 text,
  plazo_pago_dias     int not null default 30 check (plazo_pago_dias >= 0),
  condiciones         text,
  politica_devolucion text,
  activo              boolean not null default true,
  es_prueba           boolean not null default false,
  creado              timestamptz not null default now(),
  actualizado         timestamptz not null default now()
);
create trigger cadenas_tocar before update on public.cadenas for each row execute function public.tocar();

create table public.sucursales (
  id                     uuid primary key default gen_random_uuid(),
  cadena_id              uuid not null references public.cadenas(id),
  nombre                 text not null,
  ciudad                 text,
  direccion              text,
  zona                   text,              -- para agrupar rutas
  latitud                numeric(9,6),
  longitud               numeric(9,6),
  contacto_nombre        text,
  contacto_telefono      text,
  contacto_email         text,
  horario_recepcion      text,
  frecuencia_visita_dias int check (frecuencia_visita_dias > 0),
  ultimo_perchado        date,
  plazo_pago_dias        int check (plazo_pago_dias >= 0),   -- vacío = el de la cadena
  condiciones            text,
  politica_devolucion    text,
  observaciones          text,
  activo                 boolean not null default true,
  es_prueba              boolean not null default false,
  creado                 timestamptz not null default now(),
  actualizado            timestamptz not null default now(),
  unique (cadena_id, nombre)
);
create trigger sucursales_tocar before update on public.sucursales for each row execute function public.tocar();

-- Próximo perchado calculado (no se guarda dos veces)
create view public.v_sucursales with (security_invoker = true) as
select s.*,
       c.nombre as cadena_nombre,
       coalesce(s.plazo_pago_dias, c.plazo_pago_dias) as plazo_pago_efectivo,
       case when s.ultimo_perchado is not null and s.frecuencia_visita_dias is not null
            then s.ultimo_perchado + s.frecuencia_visita_dias end as proximo_perchado
from public.sucursales s join public.cadenas c on c.id = s.cadena_id;

-- Productos codificados y precio negociado por cadena (y opcionalmente por sucursal)
create table public.producto_cliente (
  id               uuid primary key default gen_random_uuid(),
  producto_id      uuid not null references public.productos(id) on delete cascade,
  cadena_id        uuid not null references public.cadenas(id) on delete cascade,
  sucursal_id      uuid references public.sucursales(id) on delete cascade,
  codigo_comercial text,
  precio           numeric(12,4) check (precio >= 0),   -- precio al que vende Maboli, no PVP
  vigente_desde    date not null default current_date,
  activo           boolean not null default true,
  creado           timestamptz not null default now(),
  actualizado      timestamptz not null default now()
);
create unique index producto_cliente_unico
  on public.producto_cliente (producto_id, cadena_id, coalesce(sucursal_id, '00000000-0000-0000-0000-000000000000'::uuid), vigente_desde);
create trigger producto_cliente_tocar before update on public.producto_cliente for each row execute function public.tocar();

-- ---------------------------------------------------------------------
-- 6. Auditoría en las tablas de la fase
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['perfiles','rol_permisos','usuario_permisos','parametros','feriados','categorias','lineas',
                           'sabores','productos','producto_costos','cadenas','sucursales','producto_cliente'] loop
    execute format('create trigger %I_auditar after insert or update or delete on public.%I
                    for each row execute function public.auditar()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 7. Seguridad por filas (RLS): los permisos se aplican en el servidor
-- ---------------------------------------------------------------------
alter table public.roles            enable row level security;
alter table public.modulos          enable row level security;
alter table public.rol_permisos     enable row level security;
alter table public.perfiles         enable row level security;
alter table public.usuario_permisos enable row level security;
alter table public.auditoria        enable row level security;
alter table public.parametros       enable row level security;
alter table public.feriados         enable row level security;
alter table public.categorias       enable row level security;
alter table public.lineas           enable row level security;
alter table public.sabores          enable row level security;
alter table public.productos        enable row level security;
alter table public.producto_costos  enable row level security;
alter table public.cadenas          enable row level security;
alter table public.sucursales       enable row level security;
alter table public.producto_cliente enable row level security;

-- Catálogos de seguridad: todos los usuarios activos leen; sólo la admin cambia
create policy roles_leer   on public.roles   for select to authenticated using (true);
create policy roles_admin  on public.roles   for all    to authenticated using (es_admin()) with check (es_admin());
create policy modulos_leer on public.modulos for select to authenticated using (true);
create policy rp_leer      on public.rol_permisos for select to authenticated using (true);
create policy rp_admin     on public.rol_permisos for all to authenticated using (es_admin()) with check (es_admin());

-- Perfiles: cada quien ve el suyo; la admin ve y cambia todos
create policy perfiles_propio on public.perfiles for select to authenticated using (id = auth.uid() or es_admin());
create policy perfiles_admin  on public.perfiles for update to authenticated using (es_admin()) with check (es_admin());
create policy up_leer  on public.usuario_permisos for select to authenticated using (usuario = auth.uid() or es_admin());
create policy up_admin on public.usuario_permisos for all to authenticated using (es_admin()) with check (es_admin());

-- Auditoría: sólo lectura para quien tenga el permiso
create policy auditoria_leer on public.auditoria for select to authenticated using (tiene_permiso('auditoria'));

-- Parámetros y feriados
create policy parametros_leer on public.parametros for select to authenticated using (true);
create policy parametros_esc  on public.parametros for all to authenticated
  using (tiene_permiso('configuracion', true)) with check (tiene_permiso('configuracion', true));
create policy feriados_leer on public.feriados for select to authenticated using (true);
create policy feriados_esc  on public.feriados for all to authenticated
  using (tiene_permiso('configuracion', true)) with check (tiene_permiso('configuracion', true));

-- Catálogo
create policy cat_leer on public.categorias for select to authenticated using (tiene_permiso('catalogo'));
create policy cat_esc  on public.categorias for all to authenticated using (tiene_permiso('catalogo', true)) with check (tiene_permiso('catalogo', true));
create policy lin_leer on public.lineas for select to authenticated using (tiene_permiso('catalogo'));
create policy lin_esc  on public.lineas for all to authenticated using (tiene_permiso('catalogo', true)) with check (tiene_permiso('catalogo', true));
create policy sab_leer on public.sabores for select to authenticated using (tiene_permiso('catalogo'));
create policy sab_esc  on public.sabores for all to authenticated using (tiene_permiso('catalogo', true)) with check (tiene_permiso('catalogo', true));
create policy prod_leer on public.productos for select to authenticated using (tiene_permiso('catalogo'));
create policy prod_esc  on public.productos for all to authenticated using (tiene_permiso('catalogo', true)) with check (tiene_permiso('catalogo', true));
create policy costo_leer on public.producto_costos for select to authenticated using (tiene_permiso('costos'));
create policy costo_esc  on public.producto_costos for all to authenticated using (tiene_permiso('costos', true)) with check (tiene_permiso('costos', true));

-- Clientes y sucursales
create policy cad_leer on public.cadenas for select to authenticated using (tiene_permiso('clientes'));
create policy cad_esc  on public.cadenas for all to authenticated using (tiene_permiso('clientes', true)) with check (tiene_permiso('clientes', true));
create policy suc_leer on public.sucursales for select to authenticated using (tiene_permiso('clientes'));
create policy suc_esc  on public.sucursales for all to authenticated using (tiene_permiso('clientes', true)) with check (tiene_permiso('clientes', true));
create policy pc_leer  on public.producto_cliente for select to authenticated using (tiene_permiso('precios'));
create policy pc_esc   on public.producto_cliente for all to authenticated using (tiene_permiso('precios', true)) with check (tiene_permiso('precios', true));

-- ---------------------------------------------------------------------
-- 8. Fotos del catálogo (Storage)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalogo', 'catalogo', false, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

create policy catalogo_leer on storage.objects for select to authenticated
  using (bucket_id = 'catalogo' and public.tiene_permiso('catalogo'));
create policy catalogo_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'catalogo' and public.tiene_permiso('catalogo', true));
create policy catalogo_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'catalogo' and public.tiene_permiso('catalogo', true));
create policy catalogo_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'catalogo' and public.tiene_permiso('catalogo', true));

-- ---------------------------------------------------------------------
-- 9. Datos base de Maboli (editables desde la aplicación)
-- ---------------------------------------------------------------------
insert into public.categorias (nombre) values ('Galletas'), ('Merengues');
insert into public.cadenas (nombre, tipo) values
  ('Conorque / Tiendas del Sur', 'cadena'),
  ('Mega Santa Cecilia', 'cadena'),
  ('Coral', 'cadena'),
  ('La Bodega', 'cadena');
