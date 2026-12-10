# Maboli ERP

Sistema de gestión de Maboli (galletas y merengues, Azogues, Ecuador): catálogo, clientes, pedidos,
inventarios, producción, compras, finanzas, personal, calidad y reportes.

- **Aplicación:** React + TypeScript, instalable como app (PWA) en Android, iPhone y computadora.
- **Base de datos:** Supabase (PostgreSQL) en el plan gratuito, con permisos por rol aplicados en la base.
- **Publicación:** Cloudflare Pages (gratis) en `gestion.mabolicop.com`.
- **Respaldos:** GitHub Actions, cada noche, cifrados, 30 días.
- Moneda USD · zona horaria America/Guayaquil.

Estado por fases: ver [`docs/FASES.md`](docs/FASES.md).

---

## Puesta en marcha (una sola vez, ~30 minutos)

### 1. Base de datos en Supabase (gratis)
1. Crea una cuenta en <https://supabase.com> y un proyecto nuevo llamado `maboli-erp`
   (región más cercana: *South America (São Paulo)* o *East US*). Guarda la contraseña de la base de datos.
2. Abre **SQL Editor → New query**, pega todo el archivo
   [`supabase/migrations/0001_fase1.sql`](supabase/migrations/0001_fase1.sql) y pulsa **Run**.
3. En **Authentication → URL Configuration** pon como *Site URL* `https://gestion.mabolicop.com`.
4. En **Project Settings → API** copia la *Project URL* y la clave *anon public*.
   La clave *service_role* **no se comparte con nadie ni se pone en la aplicación**.

### 2. Primera cuenta = administradora
La **primera** persona que crea una cuenta queda como administradora general. Créala tú (Dennise) antes que nadie.
Las siguientes cuentas quedan "pendientes" hasta que les asignes un rol en *Configuración → Usuarios y permisos*.

### 3. Publicar en Cloudflare Pages (gratis)
1. Crea una cuenta en <https://dash.cloudflare.com> → **Workers & Pages → Create → Pages → Connect to Git** y elige este repositorio.
2. Configuración de compilación: *Framework* `Vite`, comando `npm run build`, carpeta `dist`.
3. Variables de entorno: `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` con los valores del paso 1.
4. En **Custom domains** agrega `gestion.mabolicop.com` y crea el registro CNAME que te indique
   en el DNS de mabolicop.com (la página comercial no cambia).

### 4. Respaldo diario (gratis)
En GitHub: **Settings → Secrets and variables → Actions → New repository secret**:

| Secreto | Valor |
| --- | --- |
| `SUPABASE_DB_URL` | Supabase → *Connect* → **Session pooler** (URI), con tu contraseña. El pooler es necesario porque GitHub no usa IPv6. |
| `RESPALDO_CLAVE` | Una frase larga que sólo tú conozcas. Sin ella los respaldos no se pueden abrir. |
| `SUPABASE_URL` y `SUPABASE_ANON_KEY` | Los mismos del paso 1 (mantienen activa la API). |

Prueba: **Actions → Respaldo diario → Run workflow**.

Para abrir un respaldo: `gpg -d maboli.dump.gpg > maboli.dump` y luego `pg_restore` en un proyecto nuevo.

### Límites del plan gratuito (aprox., verificar en supabase.com/pricing)
- 500 MB de base de datos y 1 GB de archivos: las fotos se reducen a ~100 KB al subirlas.
- El proyecto se pausa tras 7 días sin actividad; el respaldo diario lo mantiene activo.
- Sin respaldos automáticos de Supabase: por eso existe el respaldo de GitHub.

---

## Desarrollo local
```bash
cp .env.example .env.local   # completar con URL y clave anon
npm install
npm run dev
```

## Reglas del proyecto
- Toda tabla nueva lleva RLS con `tiene_permiso('<módulo>')` y trigger de auditoría.
- Los movimientos de inventario y financieros no se borran: se corrigen con reversos.
- Los datos ficticios llevan `es_prueba = true` y se eliminan antes de operar.
- Cada fase agrega su propia migración numerada en `supabase/migrations/`.
