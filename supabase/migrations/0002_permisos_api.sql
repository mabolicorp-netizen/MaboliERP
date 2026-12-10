-- Los proyectos nuevos de Supabase ya no dan acceso automático a las tablas
-- desde la página. Se lo damos a los usuarios con sesión iniciada; lo que cada
-- uno puede ver o cambiar lo siguen decidiendo las reglas RLS de 0001.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
alter default privileges in schema public grant execute on functions to authenticated;
