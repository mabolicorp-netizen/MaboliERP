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

## Fase 2 — pedidos, inventarios de planta, materias primas, empaques y recetas

### Hecho
- Base de datos (`0003_fase2.sql`, requiere `0002_permisos_api.sql`).
- Materias primas, empaques, insumos y limpieza: unidad de consumo y de compra con conversión, mínimos y máximos,
  proveedor, ubicación, tiempo de reposición; entradas por lote con vencimiento, salidas FEFO (consumo, merma, baja,
  devolución), conteo físico como ajuste; costo promedio ponderado automático; historial que no se borra.
- Productos terminados por lote: físico apto, reservado por pedidos, disponible, por vencer, no comercializable,
  a fabricar (faltante de pedidos + stock mínimo o de seguridad); bloquear / liberar lotes; ingresos y ajustes.
- Recetas con versiones (borrador → vigente → histórica; lo aprobado no se edita), ingredientes por parada,
  masa, merma, temperatura, tiempo, procedimiento, mano de obra, energía e indirectos; empaques por unidad;
  calculadora de paradas e ingredientes contra el stock.
- Costos: costo por parada, por kg y unitario desde la receta vigente; botón para pasarlo al catálogo.
- Pedidos manuales con precio y código por cliente, IVA configurable, revisión de stock en vivo, reserva de inventario,
  faltante asignado por fecha de entrega, estados y despacho FEFO todo-o-nada respetando la vida útil mínima del cliente.
- Importación de órdenes PDF (en el navegador): número, fechas, sucursal, códigos, cantidades y precios; vista previa
  editable, líneas no reconocidas asignables (y se recuerdan), detección de archivo o número duplicado.
- Dashboard: pedidos por despachar, sin stock, por fabricar, por vencer, materiales bajo mínimo, próximas entregas.

### Pendiente dentro de la Fase 2
- Ajustar el lector de PDF con una orden real de Conorque.
- Entregas parciales (llegan con Distribución, Fase 4) y reservas de materiales (Fase 3).

## Fases siguientes
3. Planificación inteligente, registro de producción, portal del personal, marcaciones, compras.
4. Visitas móviles sin conexión, percha, sugeridos, distribución, devoluciones.
5. Finanzas, cheques, cobros, pagos, distribución de fondos, remuneración de la propietaria, nómina.
6. Reportes PDF/Excel, presupuestos, rentabilidad, calidad, maquinaria.
7. Asistente inteligente, dashboard completo, pruebas integrales, despliegue final.

## Fase 3 — Producción, personal y compras (lista)
- Migración `supabase/migrations/0004_fase3.sql`.
- **Personal**: trabajadores (vinculados a su usuario), sueldo con historial, horarios por semana, marcaciones desde el celular con hora del servidor, horas del mes con avisos al 75/90/100 %.
- **Registro diario**: el personal marca su jornada, ve el plan del día y registra paradas, unidades, merma y consumo real vs. receta. La administradora aprueba: entra el producto a bodega por lote y se descuentan materiales.
- **Planificación inteligente**: toma faltantes de pedidos (listo un día antes de la entrega) y reposición del mínimo; reparte por días de producción, feriados, horarios, máximo de sabores (prefiere 2) y paradas por día; avisa atrasos, falta de capacidad, productos sin receta y materiales insuficientes. Aprobar un día reserva los materiales.
- **Compras**: proveedores con precios, sugeridos (reservado + plan + mínimo − stock − por llegar), órdenes de compra (texto para WhatsApp), recepción parcial o total con foto/PDF de factura, costo promedio y vencimiento del pago según crédito.

## Fase 4 — Visitas, sugeridos, distribución y devoluciones (lista)
- Migración `supabase/migrations/0005_fase4.sql`.
- **Visitas** (celular): elegir sucursal, contar percha y bodega, por vencer, fotos, devoluciones en el momento; los conteos se guardan en el teléfono si no hay internet. Al finalizar se programa la próxima visita.
- **Sugerido**: rotación = (inventario anterior + entregas − inventario actual − devoluciones) / días, suavizada con las últimas visitas; objetivo = rotación × (días hasta la próxima visita + días de seguridad), con tope de espacio en percha y vida útil, reducido si el local devuelve más del tope; resta lo que hay y lo ya pedido. Se edita, se comparte por WhatsApp o PDF y se convierte en pedido (recién ahí reserva inventario).
- **Distribución**: pedidos por zona, rutas, lista de preparación con lotes FEFO, despacho completo o parcial, cierre con faltantes, confirmación de entrega con foto del comprobante y diferencias, hoja de ruta imprimible.
- **Devoluciones**: registro con valor, destino y nota de crédito; no regresan al inventario vendible; ranking por local y producto con consejos; producto por vencer visto en percha.

## Fase 5 — Finanzas, cobros, pagos y nómina (lista)
- **Tesorería**: cuentas con saldo y saldo conciliado, transferencias, flujo de 6 meses (gastos personales aparte), cierre mensual.
- **Ingresos y egresos**: no se borran ni se editan; se corrigen con reverso documentado. Control de comprobantes duplicados, adjuntos, categorías, Excel.
- **Cuentas por cobrar**: facturar pedidos despachados (lo despachado), facturas manuales, retenciones, notas de crédito, cartera por antigüedad, cobros repartidos entre facturas.
- **Cheques**: posfechados, depósito, acreditación (sólo entonces es dinero), devueltos (la factura vuelve a quedar pendiente).
- **Cuentas por pagar**: las compras recibidas entran solas; todo pago necesita aprobación de la administradora.
- **Fondos**: cada cobro acreditado se distribuye con sugerencia por prioridades; reservas, uso y liberación.
- **Roles de pago**: horas de las marcaciones, IESS, décimos, fondos de reserva, anticipos, impresión; pago sólo por la administradora. Parámetros laborales editables (verificar con el contador).
- **Remuneración de la propietaria** separada de sus retiros personales; **obligaciones laborales** (planilla IESS, décimos acumulados).
- Migración: `supabase/migrations/0006_fase5.sql`.

## Fase 6 — Reportes, presupuestos, rentabilidad, calidad y maquinaria

Migración: `supabase/migrations/0007_fase6.sql` (correr en el editor SQL de Supabase; si aparece el aviso de RLS, elegir "Run without RLS": el script activa RLS él mismo).

- **Maquinaria** (`/produccion/maquinaria`): máquinas, inversión, vida útil, mantenimientos preventivos y correctivos, próximo mantenimiento, impacto antes/después y meses para recuperar la inversión con datos reales.
- **Estabilidad y productividad** (`/produccion/estabilidad`): unidades por parada, kg/hora, unidades por hora-persona, merma, consumo real vs receta, semáforo con rangos configurables (`estab_verde_pct`, `estab_amarillo_pct`) y registro de causas y acciones.
- **Presupuestos, flujo de efectivo y rentabilidad** (`/finanzas/...`): presupuesto mensual/anual por categoría, proyección 7/15/30/60/90 días con 3 escenarios, punto de equilibrio, rentabilidad por producto, sabor, gramaje, cadena, sucursal y canal, simuladores.
- **Calidad** (`/calidad/...`): trazabilidad de lotes, bloqueo/liberación con motivo, controles (limpieza, higiene, peso neto…), documentos sanitarios con vencimientos (incluye calificación artesanal) y acciones correctivas (no se cierran sin verificación).
- **Calendario operativo** (`/calendario`): mes, semana y día con producción, horarios, entregas, perchados, cobros, pagos, sueldos, IESS, feriados, caducidades, mantenimientos y renovaciones.
- **Reportes** (`/reportes/...`): 9 informes mensuales en PDF (logo, colores, gráficos, numeración de páginas) y Excel, comparación con el mes anterior, promedio histórico y presupuesto, recomendaciones con datos reales e información insuficiente señalada; cierres guardados como versiones históricas; indicadores con semáforo; comparaciones de hasta 24 meses; exportaciones a Excel.
- Rol producción recibe acceso a maquinaria. Roles de pago aplican el régimen artesanal cuando `regimen_artesanal = true`.

## Fase 7 — Alertas, asistente, trabajo sin internet, pruebas y optimización

Migración: `supabase/migrations/0008_fase7.sql` (se puede correr más de una vez).

- **Alertas** (`/alertas` y resumen en Inicio): materiales bajo mínimo o por vencer, producto por vencer o no comercializable, subidas de precio de compra, consumo y merma altos, pedidos atrasados o sin stock, perchados atrasados, notas de crédito pendientes, compras atrasadas, facturas y pagos vencidos, cheques devueltos o por depositar, riesgo de liquidez, fondos sobre el disponible, horas del personal al 75/90/100 %, roles e IESS, documentos sanitarios, acciones correctivas y mantenimientos. Los límites están en Parámetros (`alerta_precio_pct`, `alerta_consumo_pct`, `merma_alerta_pct`, etc.).
- **Asistente** (`/asistente`): las 13 preguntas del punto 28, calculadas sólo con datos del ERP, con período, cálculos, fuentes e información insuficiente. No ejecuta acciones; cada respuesta enlaza a la pantalla donde se decide. No usa servicios de IA pagados.
- **Sin internet**: marcaciones (con la hora del celular, marcadas "sin_conexion", máximo 72 h), registro de producción, visitas de percha (inicio, conteos, cierre) y devoluciones en visita se guardan en el equipo (IndexedDB) y se envían solas al volver la señal, sin duplicar. La barra superior muestra "Sin conexión · N por enviar". Sólo se guarda en el equipo información operativa; nunca finanzas, precios ni cheques.
- **Pruebas integrales**: `tests/db/correr.sh` crea una base vacía, aplica todas las migraciones, carga datos de PRUEBA y corre `tests/db/prueba_*.sql` (permisos por rol, inventario sin negativos, flujo producción → pedido → factura → cobro → fondos, finanzas, calidad, marcaciones sin conexión). GitHub las corre en cada cambio (`.github/workflows/pruebas.yml`).
- **Optimización**: cada pantalla se descarga al abrirla (el archivo inicial bajó de 944 KB a ~510 KB) e índices nuevos para reportes, alertas y asistente.
