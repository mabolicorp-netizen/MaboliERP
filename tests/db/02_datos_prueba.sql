set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
insert into materiales(tipo,nombre,unidad,unidad_compra,factor_compra,stock_minimo,proveedor,es_prueba) values
 ('materia_prima','Harina de trigo','g','saco 50 kg',50000,25000,'Molinos del Austro',true),('materia_prima','Azúcar','g','saco 50 kg',50000,20000,'Distribuidora Sur',true),
 ('materia_prima','Coco rallado','g','funda 5 kg',5000,8000,'Distribuidora Sur',true),('materia_prima','Mantequilla','g','caja 10 kg',10000,5000,null,true),
 ('materia_prima','Huevos','unidad','cubeta 30',30,60,null,true),('empaque','Funda 100 g','unidad','paquete 1000',1000,500,null,true),
 ('empaque','Caja x 24','unidad','paquete 50',50,20,null,true),('limpieza','Desinfectante','ml','galón',3785,2000,null,true);
select material_entrada(id, 2, true, 64, 'HT-0912', '2027-05-30') from materiales where nombre='Harina de trigo';
select material_entrada(id, 1, true, 48, null, '2027-09-01') from materiales where nombre='Azúcar';
select material_entrada(id, 1, true, 22.5, null, '2027-01-20') from materiales where nombre='Coco rallado';
select material_entrada(id, 1, true, 58, null, '2027-02-15') from materiales where nombre='Mantequilla';
select material_entrada(id, 4, true, 18, null, '2026-12-28') from materiales where nombre='Huevos';
select material_entrada(id, 1, true, 25, null, null) from materiales where nombre='Funda 100 g';
select material_entrada(id, 1, true, 20, null, null) from materiales where nombre='Caja x 24';
insert into recetas(nombre, sabor_id) select 'Galleta de coco', id from sabores where nombre='Coco';
insert into recetas(nombre, sabor_id) select 'Merengue de fresa', id from sabores where nombre='Fresa';
update productos set receta_id=(select id from recetas where nombre='Galleta de coco') where codigo_interno in ('GC100','GC200');
select receta_nueva_version(id) from recetas;
update receta_versiones set masa_kg_parada=12, merma_pct=4, temperatura='165 °C', tiempo_min=18, procedimiento='1. Cremar mantequilla con azúcar.
2. Agregar huevos uno a uno.
3. Incorporar harina y coco.
4. Formar y hornear.' where receta_id=(select id from recetas where nombre='Galleta de coco');
insert into receta_ingredientes(version_id,material_id,cantidad) select v.id, m.id, x.c from receta_versiones v join recetas r on r.id=v.receta_id and r.nombre='Galleta de coco',
 (values ('Harina de trigo',5000),('Azúcar',2500),('Coco rallado',2000),('Mantequilla',2000),('Huevos',20)) x(n,c) join materiales m on m.nombre=x.n;
insert into receta_version_costos select v.id, 12, 3.5, 2 from receta_versiones v join recetas r on r.id=v.receta_id and r.nombre='Galleta de coco';
select receta_aprobar(v.id) from receta_versiones v join recetas r on r.id=v.receta_id and r.nombre='Galleta de coco';
insert into producto_empaques select p.id, m.id, 1 from productos p, materiales m where p.codigo_interno in ('GC100') and m.nombre='Funda 100 g';
insert into producto_empaques select p.id, m.id, 0.0417 from productos p, materiales m where p.codigo_interno in ('GC100') and m.nombre='Caja x 24';
select producto_entrada(id, 240, null, hoy_ec()-20) from productos where codigo_interno='GC100';
select producto_entrada(id, 60, 'GC100-LOTEV', hoy_ec()-80, hoy_ec()+10, 'inicial') from productos where codigo_interno='GC100';
select producto_entrada(id, 90, null, hoy_ec()-5) from productos where codigo_interno='GCH100';
select producto_entrada(id, 150, null, hoy_ec()-3) from productos where codigo_interno='MF50';
select producto_entrada(id, 40, null, hoy_ec()-3) from productos where codigo_interno='MV50';
select pedido_guardar(jsonb_build_object('numero','4500123456','origen','manual','cadena_id',(select id from cadenas where nombre like 'Conorque%'),
 'sucursal_id',(select id from sucursales where nombre='MEGA RICAURTE'),'fecha_entrega',(hoy_ec()+2)::text,'items',jsonb_build_array(
  jsonb_build_object('producto_id',(select id from productos where codigo_interno='GC100'),'cantidad',120,'precio_unitario',1.15,'codigo_comercial','100245'),
  jsonb_build_object('producto_id',(select id from productos where codigo_interno='MF50'),'cantidad',96,'precio_unitario',0.85,'codigo_comercial','100250'))));
select pedido_guardar(jsonb_build_object('numero','4500123470','cadena_id',(select id from cadenas where nombre like 'Conorque%'),
 'sucursal_id',(select id from sucursales where nombre='MEGA 9 DE OCTUBRE'),'fecha_entrega',(hoy_ec()+4)::text,'items',jsonb_build_array(
  jsonb_build_object('producto_id',(select id from productos where codigo_interno='GC100'),'cantidad',144,'precio_unitario',1.15),
  jsonb_build_object('producto_id',(select id from productos where codigo_interno='MV50'),'cantidad',72,'precio_unitario',0.85))));
update pedidos set estado='pendiente_produccion' where numero='4500123470';
select pedido_guardar(jsonb_build_object('numero','C-0091','cadena_id',(select id from cadenas where nombre='Coral'),
 'sucursal_id',(select id from sucursales where nombre='Coral Azogues'),'fecha_entrega',(hoy_ec()+6)::text,'items',jsonb_build_array(
  jsonb_build_object('producto_id',(select id from productos where codigo_interno='GCH100'),'cantidad',48,'precio_unitario',1.25))));
