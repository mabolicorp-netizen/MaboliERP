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
insert into trabajadores (id, perfil_id, nombre) values ('11111111-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000e','Lorena');
-- admin
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
insert into cuentas_financieras (id,nombre,tipo,saldo_inicial,fecha_saldo_inicial) values ('22222222-0000-0000-0000-000000000001','Banco Pichincha','banco',1000,'2026-01-01'),('22222222-0000-0000-0000-000000000002','Caja','efectivo',0,'2026-01-01');
\echo == movimientos
insert into movimientos (id,tipo,cuenta_id,categoria_id,concepto,valor,comprobante) values ('33333333-0000-0000-0000-000000000001','egreso','22222222-0000-0000-0000-000000000001',(select id from categorias_financieras where nombre='Servicios básicos' and tipo='egreso'),'Luz',50,'F-1');
select pg_temp.falla($$insert into movimientos (tipo,cuenta_id,categoria_id,concepto,valor,comprobante) values ('egreso','22222222-0000-0000-0000-000000000001',(select id from categorias_financieras where nombre='Servicios básicos' and tipo='egreso'),'Luz',50,'f-1')$$,'duplicate');
delete from movimientos where id='33333333-0000-0000-0000-000000000001';
reset role; select pg_temp.falla($$delete from movimientos where id='33333333-0000-0000-0000-000000000001'$$, 'no se borran'); set role authenticated;
select pg_temp.falla($$update movimientos set valor=60 where id='33333333-0000-0000-0000-000000000001'$$,'no se modifica');
select pg_temp.falla($$update movimientos set reversado=true where id='33333333-0000-0000-0000-000000000001'$$,'Reversar');
update movimientos set conciliado=true where id='33333333-0000-0000-0000-000000000001';
select saldo, saldo_conciliado from v_saldos where nombre='Banco Pichincha';
select movimiento_reversar('33333333-0000-0000-0000-000000000001','Error de digitación') is not null as reverso;
select saldo from v_saldos where nombre='Banco Pichincha';
select pg_temp.falla($$select movimiento_reversar('33333333-0000-0000-0000-000000000001','otra vez')$$,'ya fue');
insert into movimientos (tipo,cuenta_id,categoria_id,concepto,valor,comprobante) values ('egreso','22222222-0000-0000-0000-000000000001',(select id from categorias_financieras where nombre='Servicios básicos' and tipo='egreso'),'Luz bien',55,'F-1');
insert into cierres_mensuales (mes) values ('2026-11-01');
select pg_temp.falla($$insert into movimientos (fecha,tipo,cuenta_id,categoria_id,concepto,valor) values ('2026-11-20','egreso','22222222-0000-0000-0000-000000000001',(select id from categorias_financieras where nombre='Transporte' and tipo='egreso'),'x',5)$$,'cerrado');
\echo == factura y cobros
select pedido_despachar((select id from pedidos where numero='4500123456'));
select pg_temp.falla($$select factura_desde_pedido((select id from pedidos where numero='4500123470'),'X1')$$,'Sólo se facturan');
select pedido_despachar_parcial((select id from pedidos where numero='4500123470'), (select jsonb_agg(jsonb_build_object('item_id',id,'cantidad',least(cantidad,40))) from pedido_items where pedido_id=(select id from pedidos where numero='4500123470')));
select pedido_cerrar_parcial((select id from pedidos where numero='4500123470'),'falta stock');
select pg_temp.falla($$select factura_desde_pedido((select id from pedidos where numero='4500123456'),'')$$,'número');
select factura_desde_pedido((select id from pedidos where numero='4500123456'),'001-001-000123') is not null;
select factura_desde_pedido((select id from pedidos where numero='4500123470'),'001-001-000124') is not null;
select numero, subtotal, iva, total, saldo, estado, fecha_vencimiento - fecha_emision as plazo from v_facturas order by numero;
select estado from pedidos where numero='4500123456';
-- transferencia que paga completa la factura 123
select cobro_registrar(jsonb_build_object('cadena_id',(select cadena_id from facturas where numero='001-001-000123'),'metodo','transferencia','valor',(select total from facturas where numero='001-001-000123'),
  'cuenta_id','22222222-0000-0000-0000-000000000001','referencia','TR-99','aplicaciones',jsonb_build_array(jsonb_build_object('factura_id',(select id from facturas where numero='001-001-000123'),'valor',(select total from facturas where numero='001-001-000123'))))) as cobro_tr \gset
select estado from cobros where id=:'cobro_tr';
select estado from pedidos where numero='4500123456';
select saldo from v_saldos where nombre='Banco Pichincha';
select pg_temp.falla($$select cobro_registrar(jsonb_build_object('cadena_id',(select cadena_id from facturas where numero='001-001-000124'),'metodo','transferencia','valor',1000,'cuenta_id','22222222-0000-0000-0000-000000000001','aplicaciones',jsonb_build_array(jsonb_build_object('factura_id',(select id from facturas where numero='001-001-000124'),'valor',999))))$$,'saldo');
-- cheque posfechado
select cobro_registrar(jsonb_build_object('cadena_id',(select cadena_id from facturas where numero='001-001-000124'),'metodo','cheque','valor',50,
  'cheque',jsonb_build_object('numero','000555','banco','Austro','emisor','Conorque','fecha_cobro',(hoy_ec()+10)::text),
  'aplicaciones',jsonb_build_array(jsonb_build_object('factura_id',(select id from facturas where numero='001-001-000124'),'valor',50)))) as cobro_ch \gset
select f.cobrado, f.en_transito, f.estado from v_facturas f where numero='001-001-000124';
select pg_temp.falla($$select distribucion_aprobar('$$||:'cobro_ch'||$$',50,'[]')$$,'acreditado');
select pg_temp.falla($$select cheque_estado((select id from cheques where numero='000555'),'depositado')$$,'posfechado');
select cheque_estado((select id from cheques where numero='000555'),'depositado', hoy_ec()+10, '22222222-0000-0000-0000-000000000001');
select saldo from v_saldos where nombre='Banco Pichincha';
select cheque_estado((select id from cheques where numero='000555'),'acreditado', hoy_ec()+11);
select estado from cobros where id=:'cobro_ch';
select saldo from v_saldos where nombre='Banco Pichincha';
select f.cobrado, f.en_transito, f.estado from v_facturas f where numero='001-001-000124';
-- cheque devuelto
select cobro_registrar(jsonb_build_object('cadena_id',(select cadena_id from facturas where numero='001-001-000124'),'metodo','cheque','valor',20,
  'cheque',jsonb_build_object('numero','000777','banco','Austro','emisor','Conorque'))) as cobro_dev \gset
select cheque_estado((select id from cheques where numero='000777'),'devuelto', null, null, 'Fondos insuficientes');
select estado from cobros where id=:'cobro_dev';
\echo == fondos
select pg_temp.falla($$select distribucion_aprobar('$$||:'cobro_ch'||$$',50,jsonb_build_array(jsonb_build_object('fondo_id',(select id from fondos where nombre='Sueldos del personal'),'valor',40)))$$,'no coincide');
select distribucion_aprobar(:'cobro_ch',50,jsonb_build_array(jsonb_build_object('fondo_id',(select id from fondos where nombre='Sueldos del personal'),'valor',30),jsonb_build_object('fondo_id',(select id from fondos where nombre='Emergencias'),'valor',20))) is not null;
select pg_temp.falla($$select distribucion_aprobar(null,1000000,jsonb_build_array(jsonb_build_object('fondo_id',(select id from fondos where nombre='Emergencias'),'valor',1000000)))$$,'libres');
select nombre, reservado from v_fondos where reservado<>0 order by nombre;
\echo == cuentas por pagar
reset role;
insert into proveedores (id,nombre,credito_dias) values ('44444444-0000-0000-0000-000000000001','Molinos del Austro',30);
insert into ordenes_compra (id,proveedor_id,estado) values ('55555555-0000-0000-0000-000000000001','44444444-0000-0000-0000-000000000001','enviada');
insert into orden_compra_items (id,orden_id,material_id,cantidad,precio_unitario) values ('66666666-0000-0000-0000-000000000001','55555555-0000-0000-0000-000000000001',(select id from materiales where nombre='Harina de trigo'),2,32);
set role authenticated;
select compra_recibir('55555555-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('item_id','66666666-0000-0000-0000-000000000001','cantidad',2)),'FAC-77') is not null;
select acreedor_nombre, categoria, valor, saldo, estado, fecha_vencimiento - fecha_emision as plazo from v_cuentas_pagar;
insert into pagos (id,cuenta_pagar_id,valor,cuenta_id,fondo_id) values ('77777777-0000-0000-0000-000000000001',(select id from cuentas_pagar limit 1),100,'22222222-0000-0000-0000-000000000001',(select id from fondos where nombre='Emergencias'));
select pg_temp.falla($$select pago_aprobar('77777777-0000-0000-0000-000000000001')$$,'supera');
insert into pagos (id,cuenta_pagar_id,valor,cuenta_id,fondo_id) values ('77777777-0000-0000-0000-000000000002',(select id from cuentas_pagar limit 1),40,'22222222-0000-0000-0000-000000000001',(select id from fondos where nombre='Emergencias'));
-- contador no aprueba
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
select pg_temp.falla($$select pago_aprobar('77777777-0000-0000-0000-000000000002')$$,'administradora');
insert into pagos (cuenta_pagar_id,valor,cuenta_id) values ((select id from cuentas_pagar limit 1),1,'22222222-0000-0000-0000-000000000001');
select pg_temp.falla($$insert into pagos (cuenta_pagar_id,valor,cuenta_id,estado) values ((select id from cuentas_pagar limit 1),1,'22222222-0000-0000-0000-000000000001','aprobado')$$,'row-level');
select pg_temp.falla($$insert into movimientos (tipo,cuenta_id,categoria_id,concepto,valor,origen) values ('ingreso','22222222-0000-0000-0000-000000000001',(select id from categorias_financieras where nombre='Otros ingresos' and tipo='ingreso'),'x',5,'cobro')$$,'row-level');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select pago_aprobar('77777777-0000-0000-0000-000000000002');
select pago_aprobar('77777777-0000-0000-0000-000000000001', false);
select saldo, pagado, estado from v_cuentas_pagar;
select nombre, reservado from v_fondos where reservado<>0 order by nombre;
\echo == nómina
select anticipo_registrar('11111111-0000-0000-0000-000000000001', 30, '22222222-0000-0000-0000-000000000002') is not null;
insert into roles_pago (id,trabajador_id,mes,sueldo,aporte_personal,anticipos,liquido) values ('88888888-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000001',date_trunc('month',hoy_ec())::date,241,22.77,30,188.23);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000e',false);
select count(*) as rol_visible_borrador from roles_pago;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select pg_temp.falla($$select rol_pagar('88888888-0000-0000-0000-000000000001','22222222-0000-0000-0000-000000000001')$$,'aprueba');
update roles_pago set estado='aprobado' where id='88888888-0000-0000-0000-000000000001';
select pg_temp.falla($$update roles_pago set estado='pagado' where id='88888888-0000-0000-0000-000000000001'$$,null);
select rol_pagar('88888888-0000-0000-0000-000000000001','22222222-0000-0000-0000-000000000001');
select estado, (select rol_id is not null from anticipos limit 1) as anticipo_vinculado from roles_pago;
select pg_temp.falla($$update roles_pago set liquido=1 where id='88888888-0000-0000-0000-000000000001'$$,'pagado');
select nombre, reservado from v_fondos where reservado<>0 order by nombre;
select nombre, saldo from v_saldos order by nombre;
\echo == visibilidad
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000e',false);
select (select count(*) from roles_pago) roles, (select count(*) from anticipos) anticipos, (select count(*) from movimientos) movs, (select count(*) from facturas) facs, (select count(*) from v_saldos) cuentas, (select count(*) from fondos) fondos;
select pg_temp.falla($$select movimiento_reversar((select id from movimientos limit 1),'x')$$, null);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
select (select count(*) from roles_pago) roles, (select count(*) from movimientos) movs, (select count(*) from facturas) facs, (select count(*) from cheques) cheques;
select pg_temp.falla($$select cobro_registrar('{"valor":1}')$$,'permiso');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
select (select count(*) from roles_pago) roles, (select count(*) from movimientos) movs, (select count(*) from facturas) facs;
select pg_temp.falla($$select _cobro_acreditar(null,null)$$,'permission');
rollback;
