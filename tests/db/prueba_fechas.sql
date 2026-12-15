-- Fechas reales: visitas y entregas registradas días después. Corre en una transacción y no deja datos.
\set ON_ERROR_STOP 1
begin;
create or replace function pg_temp.falla(q text, esperado text) returns text language plpgsql as $$
begin execute q; raise exception 'NO FALLÓ: %', q;
exception when others then
  if sqlerrm like 'NO FALLÓ%' then raise; end if;
  if esperado is not null and sqlerrm not ilike '%'||esperado||'%' then raise exception 'error inesperado en %: %', q, sqlerrm; end if;
  return 'ok: '||sqlerrm; end $$;
create or replace function pg_temp.igual(nombre text, obtenido anyelement, esperado anyelement) returns text language plpgsql as $$
begin if obtenido is distinct from esperado then raise exception 'FALLA %: se obtuvo %, se esperaba %', nombre, obtenido, esperado; end if; return 'ok: '||nombre; end $$;
reset role;
update perfiles set rol='admin' where id='00000000-0000-0000-0000-00000000000a';
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);

\echo == 1. Visita creada con la fecha de ayer
insert into visitas (id, sucursal_id, fecha) values ('77777777-0000-0000-0000-000000000001', (select id from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 1);
select pg_temp.igual('fecha de ayer', (select fecha from visitas where id='77777777-0000-0000-0000-000000000001'), hoy_ec() - 1);
select pg_temp.igual('inicio en ese día', (select (inicio at time zone 'America/Guayaquil')::date from visitas where id='77777777-0000-0000-0000-000000000001'), hoy_ec() - 1);
select pg_temp.falla($$insert into visitas (sucursal_id, fecha) values ((select id from sucursales where nombre='MEGA RICAURTE'), hoy_ec() + 1)$$, 'futura');
select pg_temp.falla($$insert into visitas (sucursal_id, fecha) values ((select id from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 400)$$, 'antigua');

\echo == 2. Corregir la fecha (en curso y finalizada)
select visita_cambiar_fecha('77777777-0000-0000-0000-000000000001', hoy_ec() - 2);
select pg_temp.igual('fecha corregida', (select fecha from visitas where id='77777777-0000-0000-0000-000000000001'), hoy_ec() - 2);
select visita_finalizar('77777777-0000-0000-0000-000000000001');
select pg_temp.igual('perchado = fecha real', (select ultimo_perchado from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 2);
select pg_temp.falla($$update visitas set fecha = hoy_ec() where id='77777777-0000-0000-0000-000000000001'$$, 'finalizada');
select visita_cambiar_fecha('77777777-0000-0000-0000-000000000001', hoy_ec() - 1);
select pg_temp.igual('finalizada corregida', (select fecha from visitas where id='77777777-0000-0000-0000-000000000001'), hoy_ec() - 1);
select pg_temp.igual('perchado corregido', (select ultimo_perchado from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 1);
select pg_temp.igual('próxima visita se mueve', (select proxima_visita - fecha from visitas where id='77777777-0000-0000-0000-000000000001'),
  (select coalesce(frecuencia_visita_dias, param_int('frecuencia_visita_def', 7)) from sucursales where nombre='MEGA RICAURTE'));
select pg_temp.falla($$select visita_cambiar_fecha('77777777-0000-0000-0000-000000000001', hoy_ec() + 3)$$, 'futura');

\echo == 3. Entrega confirmada con la fecha de ayer
select pedido_despachar((select id from pedidos where numero='C-0091'));
insert into rutas (id, fecha, nombre) values ('77777777-0000-0000-0000-0000000000a1', hoy_ec() - 1, 'Ruta prueba');
insert into ruta_paradas (id, ruta_id, pedido_id) values ('77777777-0000-0000-0000-0000000000b1', '77777777-0000-0000-0000-0000000000a1', (select id from pedidos where numero='C-0091'));
select pg_temp.falla($$select entrega_confirmar('77777777-0000-0000-0000-0000000000b1', 'entregado', 'Ana', null, null, hoy_ec() + 1)$$, 'futura');
select entrega_confirmar('77777777-0000-0000-0000-0000000000b1', 'entregado', 'Ana', null, null, hoy_ec() - 1);
select pg_temp.igual('entregado ayer', (select (entregado_en at time zone 'America/Guayaquil')::date from ruta_paradas where id='77777777-0000-0000-0000-0000000000b1'), hoy_ec() - 1);
select pg_temp.igual('pedido entregado', (select estado from pedidos where numero='C-0091'), 'entregado');
reset role;
select pg_temp.igual('salida de bodega con fecha real', (select max(fecha) from producto_movimientos where tipo='despacho' and pedido_id=(select id from pedidos where numero='C-0091')), hoy_ec() - 1);
rollback;
