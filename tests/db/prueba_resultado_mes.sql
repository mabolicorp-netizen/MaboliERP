\set ON_ERROR_STOP 1
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select finanzas_mes_guardar('2026-11-15', 25, 3, 'prueba', '[{"grupo":"ingreso","concepto":"Ventas","valor":5000},{"grupo":"costo_variable","concepto":"Materia prima","valor":1500.456},{"grupo":"gasto_fijo","concepto":"Arriendo","valor":400},{"grupo":"gasto_fijo","concepto":"","valor":9}]');
select case when count(*) = 3 then 'ok lineas guardadas sin vacías' else 'FALLA lineas ' || count(*) end from finanzas_mes_lineas where mes = '2026-11-01';
select case when valor = 1500.46 then 'ok redondeo' else 'FALLA redondeo' end from finanzas_mes_lineas where concepto = 'Materia prima';
select case when ahorro_pct = 25 then 'ok parametros del mes' else 'FALLA pct' end from finanzas_mes where mes = '2026-11-01';
select finanzas_mes_guardar('2026-11-01', 25, 3, null, '[{"grupo":"ingreso","concepto":"Ventas","valor":6000}]');
select case when count(*) = 1 and sum(valor) = 6000 then 'ok reemplaza al guardar de nuevo' else 'FALLA reemplazo' end from finanzas_mes_lineas where mes = '2026-11-01';
select finanzas_mes_cerrar('2026-11-01', true);
do $$ begin
  perform finanzas_mes_guardar('2026-11-01', 25, 3, null, '[]');
  raise exception 'FALLA: permitió cambiar mes cerrado';
exception when others then if sqlerrm like 'FALLA%' then raise; end if; end $$;
select 'ok mes cerrado bloqueado';
select finanzas_mes_cerrar('2026-11-01', false);
select finanzas_mes_guardar('2026-11-01', 25, 3, null, '[{"grupo":"ingreso","concepto":"Ventas","valor":7000}]');
select 'ok admin reabre y guarda';
select case when count(*) > 0 then 'ok auditado' else 'FALLA auditoría' end from auditoria where tabla = 'finanzas_mes_lineas';
