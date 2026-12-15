-- Visitas simples: inventario, perchado con entrega de pedido y aviso de inventario cada 15 días.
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

\echo == 1. Inventario de percha (ayer)
insert into visitas (id, sucursal_id, fecha, tipo) values ('88888888-0000-0000-0000-000000000001', (select id from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 1, 'inventario');
select count(*) from visita_calcular('88888888-0000-0000-0000-000000000001');
update visita_items set percha = 10, bodega = 2 where visita_id = '88888888-0000-0000-0000-000000000001';
select pg_temp.igual('el pedido por despachar cuenta como pendiente', (select sugerido from visita_calcular('88888888-0000-0000-0000-000000000001') where producto_id=(select id from productos where codigo_interno='GC100')) is not null, true);
select visita_finalizar('88888888-0000-0000-0000-000000000001');
select pg_temp.igual('último inventario', (select ultimo_inventario from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 1);
select pg_temp.igual('próximo inventario a 15 días', (select proximo_inventario from v_sucursales where nombre='MEGA RICAURTE'), hoy_ec() + 14);

\echo == 2. Perchado hoy entregando el pedido 4500123456 (se despacha y entrega solo)
insert into visitas (id, sucursal_id, tipo) values ('88888888-0000-0000-0000-000000000002', (select id from sucursales where nombre='MEGA RICAURTE'), 'perchado');
update visitas set pedido_entregado = (select id from pedidos where numero='4500123470') where id='88888888-0000-0000-0000-000000000002';
select pg_temp.falla($$select visita_finalizar('88888888-0000-0000-0000-000000000002')$$, 'sucursal');
update visitas set pedido_entregado = (select id from pedidos where numero='4500123456') where id='88888888-0000-0000-0000-000000000002';
select visita_finalizar('88888888-0000-0000-0000-000000000002');
select pg_temp.igual('pedido entregado', (select estado from pedidos where numero='4500123456'), 'entregado');
select pg_temp.igual('entrega después del inventario', (select entregado_en > (select inicio from visitas where id='88888888-0000-0000-0000-000000000001') from pedidos where numero='4500123456'), true);
select pg_temp.igual('ingresado registrado', (select ingresado from visita_items where visita_id='88888888-0000-0000-0000-000000000002' and producto_id=(select id from productos where codigo_interno='GC100')), 120);
select pg_temp.igual('perchado no cambia el inventario', (select ultimo_inventario from sucursales where nombre='MEGA RICAURTE'), hoy_ec() - 1);
select pg_temp.igual('último perchado hoy', (select ultimo_perchado from sucursales where nombre='MEGA RICAURTE'), hoy_ec());

\echo == 3. El siguiente inventario usa el inventario anterior y cuenta lo entregado
insert into visitas (id, sucursal_id, tipo) values ('88888888-0000-0000-0000-000000000003', (select id from sucursales where nombre='MEGA RICAURTE'), 'inventario');
select count(*) from visita_calcular('88888888-0000-0000-0000-000000000003');
update visita_items set percha = 100, bodega = 0 where visita_id = '88888888-0000-0000-0000-000000000003';
select pg_temp.igual('anterior = inventario de ayer', (select inv_anterior from visita_calcular('88888888-0000-0000-0000-000000000003') where producto_id=(select id from productos where codigo_interno='GC100')), 12);
select pg_temp.igual('entregado = pedido perchado', (select entregado from visita_items where visita_id='88888888-0000-0000-0000-000000000003' and producto_id=(select id from productos where codigo_interno='GC100')), 120);
select pg_temp.igual('vendido 32 en 1 día', (select rotacion_dia from visita_items where visita_id='88888888-0000-0000-0000-000000000003' and producto_id=(select id from productos where codigo_interno='GC100')) > 0, true);

\echo == 4. Sucursal sin inventario: aparece como pendiente
select pg_temp.igual('nunca inventariada', (select proximo_inventario from v_sucursales where nombre='MEGA PASEO CAÑARIS'), null::date);
rollback;
