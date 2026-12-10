-- Prueba integral del flujo de Maboli (punto 32) y de las marcaciones sin conexión (Fase 7).
-- Corre dentro de una transacción y no deja datos.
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
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000e','p@x');
update perfiles set rol='produccion' where id='00000000-0000-0000-0000-00000000000e';
update perfiles set rol='admin' where id='00000000-0000-0000-0000-00000000000a';
insert into trabajadores (id, perfil_id, nombre) values ('11111111-0000-0000-0000-000000000009','00000000-0000-0000-0000-00000000000e','Lorena');

\echo == 1. Producción registrada por la planta y aprobada
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select fisico as gc100_antes from v_stock_productos where codigo_interno='GC100' \gset
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000e',false);
insert into produccion_registros (id,producto_id,lote,unidades,paradas,merma_unidades,hora_inicio,hora_fin,personal)
  values ('99999999-0000-0000-0000-000000000001',(select id from productos where codigo_interno='GC100'),'GC100-PRUEBA',300,2,6,'08:00','12:00','Lorena, Elena');
insert into produccion_consumos (registro_id,material_id,cantidad,teorico) values ('99999999-0000-0000-0000-000000000001',(select id from materiales where nombre='Harina de trigo'),10000,9800)
  on conflict (registro_id,material_id) do nothing;
-- reenviar el mismo registro (sin conexión) no lo duplica
insert into produccion_registros (id,producto_id,unidades,paradas) values ('99999999-0000-0000-0000-000000000001',(select id from productos where codigo_interno='GC100'),300,2) on conflict do nothing;
select pg_temp.igual('registro sin duplicar', (select count(*) from produccion_registros where id='99999999-0000-0000-0000-000000000001'), 1::bigint);
select pg_temp.falla($$select produccion_aprobar('99999999-0000-0000-0000-000000000001')$$, 'inventario');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select produccion_aprobar('99999999-0000-0000-0000-000000000001');
select pg_temp.igual('stock sube con la producción aprobada', (select fisico from v_stock_productos where codigo_interno='GC100'), :gc100_antes + 300);
select pg_temp.igual('materiales descontados', (select count(*) > 0 from material_movimientos where tipo='consumo'), true);

\echo == 2. Pedido, despacho FEFO, factura, cobro y fondos
select pg_temp.falla($$select pedido_despachar((select id from pedidos where numero='4500123470'))$$, null);  -- falta merengue de vainilla: no se despacha nada
select pedido_despachar((select id from pedidos where numero='C-0091'));
select pg_temp.igual('pedido despachado', (select estado from pedidos where numero='C-0091'), 'despachado');
select pg_temp.igual('inventario nunca negativo', (select count(*) from producto_lotes where saldo < 0), 0::bigint);
insert into cuentas_financieras (id,nombre,tipo,saldo_inicial,fecha_saldo_inicial) values ('22222222-0000-0000-0000-000000000001','Banco','banco',0,'2026-01-01');
select factura_desde_pedido((select id from pedidos where numero='C-0091'),'001-001-009001') is not null as facturado;
select pg_temp.falla($$select factura_desde_pedido((select id from pedidos where numero='C-0091'),'001-001-009002')$$, null);
select cobro_registrar(jsonb_build_object('cadena_id',(select cadena_id from facturas where numero='001-001-009001'),'metodo','transferencia','valor',(select total from facturas where numero='001-001-009001'),
  'cuenta_id','22222222-0000-0000-0000-000000000001','referencia','TR-1','aplicaciones',jsonb_build_array(jsonb_build_object('factura_id',(select id from facturas where numero='001-001-009001'),'valor',(select total from facturas where numero='001-001-009001'))))) as cobro \gset
select pg_temp.igual('pedido cobrado', (select estado from pedidos where numero='C-0091'), 'cobrado');
select pg_temp.igual('dinero en banco = cobro', (select saldo from v_saldos where nombre='Banco'), (select total from facturas where numero='001-001-009001'));
select distribucion_aprobar(:'cobro', (select total from facturas where numero='001-001-009001'), jsonb_build_array(jsonb_build_object('fondo_id',(select id from fondos where nombre='Capital de trabajo'),'valor',(select total from facturas where numero='001-001-009001')))) is not null as distribuido;
select pg_temp.falla($$select distribucion_aprobar('$$||:'cobro'||$$', 1, '[]')$$, null);

\echo == 3. Marcaciones sin conexión
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000e',false);
select marcar('entrada', now() - interval '40 minutes', 'aaaaaaaa-0000-0000-0000-000000000001') is not null as entrada_offline;
select marcar('entrada', now() - interval '40 minutes', 'aaaaaaaa-0000-0000-0000-000000000001') is not null as reenvio_no_duplica;
select pg_temp.igual('una sola entrada', (select count(*) from marcaciones where id_cliente='aaaaaaaa-0000-0000-0000-000000000001'), 1::bigint);
select pg_temp.igual('marcada como sin conexión', (select origen from marcaciones where id_cliente='aaaaaaaa-0000-0000-0000-000000000001'), 'sin_conexion');
select pg_temp.falla($$select marcar('entrada', now() - interval '10 minutes', 'aaaaaaaa-0000-0000-0000-000000000002')$$, 'Ya marcaste');
select pg_temp.falla($$select marcar('salida', now() - interval '5 days', 'aaaaaaaa-0000-0000-0000-000000000003')$$, 'antigua');
select marcar('salida') is not null as salida_en_linea;
select pg_temp.igual('salida con hora del servidor', (select origen from marcaciones where tipo='salida' and trabajador_id='11111111-0000-0000-0000-000000000009'), 'celular');
select pg_temp.igual('jornada calculada', (select sum(minutos) between 39 and 41 from v_jornadas where trabajador_id='11111111-0000-0000-0000-000000000009'), true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select pg_temp.falla($$select marcar('entrada')$$, 'vinculado');

\echo == 4. Seguridad general
reset role;
select pg_temp.igual('todas las tablas con RLS', (select count(*) from pg_tables where schemaname='public' and not rowsecurity), 0::bigint);
select pg_temp.igual('anon sin acceso a tablas', (select count(*) from information_schema.role_table_grants where grantee='anon' and table_schema='public'), 0::bigint);
rollback;
\echo PRUEBA INTEGRAL OK
