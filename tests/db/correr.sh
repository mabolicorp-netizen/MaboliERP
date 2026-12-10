#!/usr/bin/env bash
# Pruebas integrales de la base de datos de Maboli ERP.
# Crea una base vacía, aplica todas las migraciones, carga datos de PRUEBA y corre cada archivo prueba_*.sql.
# Uso: PGHOST=... PGPORT=... PGUSER=postgres bash tests/db/correr.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
P="psql -v ON_ERROR_STOP=1 -q -X"
DB=maboli_pruebas
for r in anon authenticated service_role; do
  $P -d postgres -c "do \$\$ begin create role $r nologin; exception when duplicate_object then null; end \$\$" >/dev/null
done
fallas=0
for prueba in tests/db/prueba_*.sql; do
  $P -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
  $P -d $DB -f tests/db/00_supabase_simulado.sql >/dev/null
  for m in supabase/migrations/0*.sql; do $P -d $DB -f "$m" >/dev/null 2>&1 || { echo "FALLA al aplicar $m"; $P -d $DB -f "$m" | tail -5; exit 1; }; done
  $P -d $DB -f tests/db/01_datos_prueba.sql >/dev/null 2>&1
  $P -d $DB -f tests/db/02_datos_prueba.sql >/dev/null 2>&1
  $P -d $DB -c "update perfiles set rol='admin' where id='00000000-0000-0000-0000-00000000000a'" >/dev/null
  if salida=$($P -At -d $DB -f "$prueba" 2>&1); then
    echo "✔ $(basename "$prueba"): $(grep -c '^ok' <<<"$salida") comprobaciones"
  else
    echo "✘ $(basename "$prueba")"; tail -8 <<<"$salida"; fallas=$((fallas+1))
  fi
done
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $fallas
