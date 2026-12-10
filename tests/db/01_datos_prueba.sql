truncate auth.users cascade;
truncate public.pedidos, public.producto_movimientos, public.producto_lotes, public.material_movimientos, public.material_lotes, public.material_costos,
  public.receta_ingredientes, public.receta_version_costos, public.receta_versiones, public.recetas, public.producto_empaques, public.materiales,
  public.producto_cliente, public.producto_costos, public.productos, public.sabores, public.sucursales cascade;
insert into auth.users (id,email,raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000a','d@x','{"nombre":"Dennise Jara"}');
insert into sabores(nombre,color) values ('Coco','#F3E3C3'),('Chocolate','#C9A38B'),('Fresa','#F6C6CF'),('Vainilla','#FFF1C9');
insert into productos(codigo_interno,codigo_barras,nombre_comercial,gramaje_g,vida_util_dias,stock_minimo,stock_seguridad,sabor_id,es_prueba)
select v.c, v.b, v.n, v.g, 90, v.m, 10, (select id from sabores where nombre=v.s), true from (values
 ('GC100','7861234500011','Galleta de coco 100 g',100,'Coco',40),('GC200','7861234500028','Galleta de coco 200 g',200,'Coco',20),
 ('GCH100','7861234500035','Galleta de chocolate 100 g',100,'Chocolate',40),('MF50','7861234500042','Merengue de fresa 50 g',50,'Fresa',30),
 ('MV50','7861234500059','Merengue de vainilla 50 g',50,'Vainilla',30)) v(c,b,n,g,s,m);
insert into sucursales(cadena_id,nombre,ciudad,zona) select id, x, 'Cuenca', 'Cuenca' from cadenas, (values ('MEGA 9 DE OCTUBRE'),('MEGA RICAURTE'),('MEGA PASEO CAÑARIS')) s(x) where nombre like 'Conorque%';
insert into sucursales(cadena_id,nombre,ciudad) select id, 'Coral Azogues', 'Azogues' from cadenas where nombre='Coral';
update cadenas set vida_util_minima_dias=30 where nombre like 'Conorque%';
insert into producto_cliente(producto_id,cadena_id,codigo_comercial,precio)
select p.id, c.id, v.cod, v.pr from (values ('GC100','100245',1.15),('GC200','100246',2.10),('GCH100','100247',1.20),('MF50','100250',0.85),('MV50','100251',0.85)) v(ci,cod,pr)
 join productos p on p.codigo_interno=v.ci, cadenas c where c.nombre like 'Conorque%';
insert into producto_cliente(producto_id,cadena_id,precio) select p.id, c.id, 1.25 from productos p, cadenas c where c.nombre='Coral';
