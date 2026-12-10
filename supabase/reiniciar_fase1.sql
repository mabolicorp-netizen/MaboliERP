-- Borra todo lo creado por 0001_fase1.sql para volver a ejecutarlo desde cero.
-- ÚSALO SÓLO ANTES DE CARGAR DATOS REALES: borra productos, sucursales, usuarios del sistema y permisos.
drop trigger if exists al_crear_usuario on auth.users;
drop policy if exists catalogo_leer on storage.objects;
drop policy if exists catalogo_subir on storage.objects;
drop policy if exists catalogo_cambiar on storage.objects;
drop policy if exists catalogo_borrar on storage.objects;
drop view if exists public.v_sucursales;
drop table if exists public.producto_cliente, public.sucursales, public.cadenas, public.producto_costos, public.productos,
  public.sabores, public.lineas, public.categorias, public.feriados, public.parametros, public.auditoria,
  public.usuario_permisos, public.perfiles, public.rol_permisos, public.modulos, public.roles cascade;
drop function if exists public.crear_perfil(), public.auditar(), public.tocar(), public.tiene_permiso(text, boolean), public.es_admin() cascade;
