\set ON_ERROR_STOP 1
begin;
create or replace function pg_temp.falla(q text, esperado text) returns text language plpgsql as $$
begin execute q; raise exception 'NO FALLÓ: %', q;
exception when others then
  if sqlerrm like 'NO FALLÓ%' then raise; end if;
  if esperado is not null and sqlerrm not ilike '%'||esperado||'%' then raise exception 'error inesperado en %: %', q, sqlerrm; end if;
  return 'ok: '||sqlerrm; end $$;
reset role;
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000c','c@x'),('00000000-0000-0000-0000-00000000000d','m@x'),('00000000-0000-0000-0000-00000000000e','p@x');
update perfiles set rol='contador' where id='00000000-0000-0000-0000-00000000000c';
update perfiles set rol='comercial' where id='00000000-0000-0000-0000-00000000000d';
update perfiles set rol='produccion' where id='00000000-0000-0000-0000-00000000000e';
update perfiles set rol='admin' where id='00000000-0000-0000-0000-00000000000a';
\echo == produccion
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000e',false);
insert into maquinas (id,nombre,fecha_adquisicion,inversion,frecuencia_mant_dias) values ('44444444-0000-0000-0000-000000000001','Dosificadora','2026-10-01',3500,30);
insert into mantenimientos (maquina_id,tipo,fecha_programada,descripcion) values ('44444444-0000-0000-0000-000000000001','preventivo','2026-12-20','Limpieza boquillas');
insert into controles_calidad (tipo,resultado,detalle) values ('limpieza','conforme','ok');
insert into acciones_correctivas (id,origen,descripcion,accion) values ('55555555-0000-0000-0000-000000000001','control','Peso bajo','Recalibrar');
select pg_temp.falla($$update acciones_correctivas set estado='cerrada' where id='55555555-0000-0000-0000-000000000001'$$, 'check');
update acciones_correctivas set estado='cerrada', verificacion='Pesos ok', cerrada_en=now() where id='55555555-0000-0000-0000-000000000001';
select pg_temp.falla($$select producto_lote_estado((select id from producto_lotes where lote='GC100-LOTEV'),'bloqueado')$$, 'motivo');
select producto_lote_estado((select id from producto_lotes where lote='GC100-LOTEV'),'bloqueado','Peso fuera de rango');
select estado from producto_lotes where lote='GC100-LOTEV';
select pg_temp.falla($$insert into presupuestos (mes,categoria_id,valor) values ('2026-12-01',(select id from categorias_financieras limit 1),100)$$, 'row-level');
select pg_temp.falla($$insert into documentos_sanitarios (tipo,nombre) values ('permiso_funcionamiento','ARCSA')$$, 'row-level');
select count(*) >= 1 as ve_trazabilidad from v_trazabilidad_lotes;
select pg_temp.falla($$insert into informes (mes,tipo,datos) values ('2026-11-01','gerencial','{}')$$, 'row-level');
\echo == comercial
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
select count(*) as controles_comercial from controles_calidad;
select count(*) as presup_comercial from presupuestos;
select pg_temp.falla($$select producto_lote_estado((select id from producto_lotes where lote='GC100-261120'),'bloqueado','x')$$, 'permiso');
\echo == contador
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
select count(*) as controles_contador from controles_calidad;
select count(*) as mant_contador from mantenimientos;
insert into informes (mes,tipo,datos,nota) values ('2026-11-01','gerencial','{"version":1}','cierre');
select count(*) as informes from informes;
select pg_temp.falla($$insert into presupuestos (mes,categoria_id,valor) values ('2026-12-01',(select id from categorias_financieras limit 1),100)$$, 'row-level');
\echo == admin
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
insert into presupuestos (mes,categoria_id,valor) values ('2026-12-01',(select id from categorias_financieras where nombre='Transporte' and tipo='egreso'),100);
select pg_temp.falla($$insert into presupuestos (mes,categoria_id,valor) values ('2026-12-01',(select id from categorias_financieras where nombre='Transporte' and tipo='egreso'),50)$$, 'duplicate');
select pg_temp.falla($$insert into presupuestos (mes,categoria_id,valor) values ('2026-12-05',(select id from categorias_financieras where nombre='Transporte' and tipo='egreso'),50)$$, 'check');
insert into documentos_sanitarios (tipo,nombre,vencimiento) values ('calificacion_artesanal','Calificación artesanal','2027-03-01');
reset role;
select count(*) > 0 as auditado from auditoria where tabla in ('maquinas','acciones_correctivas','presupuestos','documentos_sanitarios');
select count(*) as tablas_sin_rls from pg_tables where schemaname='public' and not rowsecurity;
rollback;
