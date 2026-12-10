# Estado por fases

## Fase 1 — arquitectura, seguridad, usuarios, catálogo, supermercados y sucursales

### Hecho
- Base de datos (`0001_fase1.sql`): roles, módulos, permisos por rol y por persona, perfiles, auditoría de cambios,
  parámetros de la empresa, feriados, categorías, líneas, sabores con color, productos, costos (tabla aparte),
  cadenas/clientes, sucursales, códigos y precios por cliente con vigencia, bucket privado de fotos.
- Permisos aplicados en la base (RLS). Probado: producción no ve costos ni precios; comercial no edita el catálogo
  ni puede subirse de rol; la primera cuenta queda como administradora y las demás pendientes.
- Aplicación PWA instalable: inicio de sesión, crear cuenta, recuperar contraseña; menú lateral desplegable con
  todas las secciones del ERP (las de fases futuras marcadas F2…F7).
- Dashboard inicial: productos activos, sucursales activas, perchados pendientes, usuarios por aprobar.
- Catálogo visual: tarjetas con foto y color del sabor, filtros, ficha completa, subida de foto comprimida,
  costo de fabricación (sólo roles con permiso), códigos y precios por cliente/sucursal con historial.
- Sabores, líneas y categorías: agregar, renombrar, activar/desactivar.
- Supermercados y sucursales: cadenas, clientes directos e independientes; sucursales con ubicación, contacto,
  horario, frecuencia de visita, último y próximo perchado, plazo de pago, condiciones, política de devolución.
- Usuarios y permisos: asignar rol, desactivar, crear roles, matriz de permisos, permisos individuales.
- Parámetros y feriados (nacionales y de Azogues) editables.
- Auditoría: últimas 200 modificaciones con usuario y detalle.
- Respaldo diario cifrado por GitHub Actions.

### Pendiente dentro de la Fase 1
- Logo oficial y colores exactos de la marca (ahora hay un logo provisional).
- Fotos y observaciones por sucursal.
- Cargar feriados 2027 (decreto oficial) y los datos reales de productos y sucursales.

## Fases siguientes
2. Pedidos (manuales e importación PDF de Conorque), productos terminados por lote, materias primas, empaques, recetas y costos.
3. Planificación inteligente, registro de producción, portal del personal, marcaciones, compras.
4. Visitas móviles sin conexión, percha, sugeridos, distribución, devoluciones.
5. Finanzas, cheques, cobros, pagos, distribución de fondos, remuneración de la propietaria, nómina.
6. Reportes PDF/Excel, presupuestos, rentabilidad, calidad, maquinaria.
7. Asistente inteligente, dashboard completo, pruebas integrales, despliegue final.
