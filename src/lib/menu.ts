// Fases ya construidas: sus módulos no llevan la etiqueta F2…F7
export const FASE_LISTA = 7

export type Item = { titulo: string; ruta: string; modulo: string; fase: number }
export type Grupo = { titulo: string; items: Item[] }

// Estructura del menú principal (punto 31 de los requerimientos).
// "fase" indica en qué fase se construye cada módulo.
export const MENU: Grupo[] = [
  { titulo: 'Inicio', items: [
    { titulo: 'Dashboard gerencial', ruta: '/', modulo: 'dashboard', fase: 1 },
    { titulo: 'Alertas', ruta: '/alertas', modulo: 'dashboard', fase: 7 },
    { titulo: 'Asistente inteligente', ruta: '/asistente', modulo: 'dashboard', fase: 7 },
    { titulo: 'Calendario', ruta: '/calendario', modulo: 'dashboard', fase: 6 }
  ] },
  { titulo: 'Gestión comercial', items: [
    { titulo: 'Pedidos', ruta: '/pedidos', modulo: 'pedidos', fase: 2 },
    { titulo: 'Supermercados y sucursales', ruta: '/clientes', modulo: 'clientes', fase: 1 },
    { titulo: 'Visitas e inventarios de percha', ruta: '/visitas', modulo: 'visitas', fase: 4 },
    { titulo: 'Formulario de sugerido', ruta: '/sugeridos/formulario', modulo: 'pedidos', fase: 4 },
    { titulo: 'Sugeridos de visitas', ruta: '/sugeridos', modulo: 'visitas', fase: 4 },
    { titulo: 'Distribución', ruta: '/distribucion', modulo: 'distribucion', fase: 4 },
    { titulo: 'Devoluciones', ruta: '/devoluciones', modulo: 'devoluciones', fase: 4 }
  ] },
  { titulo: 'Inventarios', items: [
    { titulo: 'Catálogo visual', ruta: '/catalogo', modulo: 'catalogo', fase: 1 },
    { titulo: 'Sabores, líneas y categorías', ruta: '/catalogo/clasificacion', modulo: 'catalogo', fase: 1 },
    { titulo: 'Productos terminados', ruta: '/inventario/terminados', modulo: 'inventario', fase: 2 },
    { titulo: 'Materias primas', ruta: '/inventario/materias', modulo: 'inventario', fase: 2 },
    { titulo: 'Empaques e insumos', ruta: '/inventario/empaques', modulo: 'inventario', fase: 2 },
    { titulo: 'Lotes y movimientos', ruta: '/inventario/lotes', modulo: 'inventario', fase: 2 }
  ] },
  { titulo: 'Producción', items: [
    { titulo: 'Planificación inteligente', ruta: '/produccion/plan', modulo: 'produccion', fase: 3 },
    { titulo: 'Registro diario', ruta: '/produccion/registro', modulo: 'produccion', fase: 3 },
    { titulo: 'Recetas', ruta: '/produccion/recetas', modulo: 'recetas', fase: 2 },
    { titulo: 'Costos', ruta: '/produccion/costos', modulo: 'costos', fase: 2 },
    { titulo: 'Estabilidad y productividad', ruta: '/produccion/estabilidad', modulo: 'produccion', fase: 6 },
    { titulo: 'Maquinaria', ruta: '/produccion/maquinaria', modulo: 'maquinaria', fase: 6 }
  ] },
  { titulo: 'Compras', items: [
    { titulo: 'Proveedores', ruta: '/compras/proveedores', modulo: 'compras', fase: 3 },
    { titulo: 'Sugeridos de compra', ruta: '/compras/sugeridos', modulo: 'compras', fase: 3 },
    { titulo: 'Órdenes de compra', ruta: '/compras/ordenes', modulo: 'compras', fase: 3 },
    { titulo: 'Recepción de materiales', ruta: '/compras/recepcion', modulo: 'compras', fase: 3 }
  ] },
  { titulo: 'Finanzas', items: [
    { titulo: 'Tesorería', ruta: '/finanzas/tesoreria', modulo: 'finanzas', fase: 5 },
    { titulo: 'Ingresos y egresos', ruta: '/finanzas/movimientos', modulo: 'finanzas', fase: 5 },
    { titulo: 'Resultado del mes', ruta: '/finanzas/mensual', modulo: 'finanzas', fase: 7 },
    { titulo: 'Ventas del facturador', ruta: '/finanzas/ventas', modulo: 'finanzas', fase: 7 },
    { titulo: 'Cuentas por cobrar', ruta: '/finanzas/cobrar', modulo: 'finanzas', fase: 5 },
    { titulo: 'Cuentas por pagar', ruta: '/finanzas/pagar', modulo: 'finanzas', fase: 5 },
    { titulo: 'Cheques y transferencias', ruta: '/finanzas/cheques', modulo: 'finanzas', fase: 5 },
    { titulo: 'Distribución de fondos', ruta: '/finanzas/fondos', modulo: 'finanzas', fase: 5 },
    { titulo: 'Presupuestos', ruta: '/finanzas/presupuestos', modulo: 'finanzas', fase: 6 },
    { titulo: 'Rentabilidad', ruta: '/finanzas/rentabilidad', modulo: 'finanzas', fase: 6 },
    { titulo: 'Flujo de efectivo', ruta: '/finanzas/flujo', modulo: 'finanzas', fase: 6 }
  ] },
  { titulo: 'Personal', items: [
    { titulo: 'Trabajadores', ruta: '/personal/trabajadores', modulo: 'personal', fase: 3 },
    { titulo: 'Horarios y asistencia', ruta: '/personal/asistencia', modulo: 'personal', fase: 3 },
    { titulo: 'Roles de pago', ruta: '/personal/roles', modulo: 'personal', fase: 5 },
    { titulo: 'Remuneración de la propietaria', ruta: '/personal/propietaria', modulo: 'finanzas', fase: 5 },
    { titulo: 'Obligaciones laborales', ruta: '/personal/obligaciones', modulo: 'personal', fase: 5 }
  ] },
  { titulo: 'Calidad', items: [
    { titulo: 'Trazabilidad', ruta: '/calidad/trazabilidad', modulo: 'calidad', fase: 6 },
    { titulo: 'Controles de calidad', ruta: '/calidad/controles', modulo: 'calidad', fase: 6 },
    { titulo: 'Documentación sanitaria', ruta: '/calidad/documentos', modulo: 'calidad', fase: 6 },
    { titulo: 'Acciones correctivas', ruta: '/calidad/acciones', modulo: 'calidad', fase: 6 }
  ] },
  { titulo: 'Reportes', items: [
    { titulo: 'Informes mensuales', ruta: '/reportes/mensuales', modulo: 'reportes', fase: 6 },
    { titulo: 'Indicadores', ruta: '/reportes/indicadores', modulo: 'reportes', fase: 6 },
    { titulo: 'Comparaciones históricas', ruta: '/reportes/historico', modulo: 'reportes', fase: 6 },
    { titulo: 'Exportaciones', ruta: '/reportes/exportar', modulo: 'reportes', fase: 6 }
  ] },
  { titulo: 'Configuración', items: [
    { titulo: 'Usuarios y permisos', ruta: '/config/usuarios', modulo: 'usuarios', fase: 1 },
    { titulo: 'Parámetros y feriados', ruta: '/config/parametros', modulo: 'configuracion', fase: 1 },
    { titulo: 'Copias de seguridad', ruta: '/config/respaldos', modulo: 'configuracion', fase: 1 },
    { titulo: 'Auditoría', ruta: '/config/auditoria', modulo: 'auditoria', fase: 1 }
  ] }
]

// Menú simple (estilo portal de proveedores): tres áreas. Lo demás va en "Más opciones".
export type ItemSimple = { titulo: string; ruta: string; icono: string }
export const MENU_SIMPLE: { titulo: string; items: ItemSimple[] }[] = [
  { titulo: 'Principal', items: [
    { titulo: 'Inicio', ruta: '/', icono: 'inicio' },
    { titulo: 'Alertas', ruta: '/alertas', icono: 'alerta' }
  ] },
  { titulo: 'Administrativo', items: [
    { titulo: 'Pedidos', ruta: '/pedidos', icono: 'carrito' },
    { titulo: 'Visitas de percha', ruta: '/visitas', icono: 'visita' },
    { titulo: 'Sugeridos', ruta: '/sugeridos/formulario', icono: 'idea' },
    { titulo: 'Devoluciones', ruta: '/devoluciones', icono: 'devolver' },
    { titulo: 'Supermercados', ruta: '/clientes', icono: 'tienda' },
    { titulo: 'Personal', ruta: '/personal/trabajadores', icono: 'personas' }
  ] },
  { titulo: 'Financiero', items: [
    { titulo: 'Resultado del mes', ruta: '/finanzas/mensual', icono: 'grafico' },
    { titulo: 'Ventas', ruta: '/finanzas/ventas', icono: 'factura' },
    { titulo: 'Cuentas por cobrar', ruta: '/finanzas/cobrar', icono: 'dinero' },
    { titulo: 'Cheques', ruta: '/finanzas/cheques', icono: 'cheque' },
    { titulo: 'Cuentas por pagar', ruta: '/finanzas/pagar', icono: 'pagar' },
    { titulo: 'Ingresos y egresos', ruta: '/finanzas/movimientos', icono: 'mover' },
    { titulo: 'Roles de pago', ruta: '/personal/roles', icono: 'documento' }
  ] },
  { titulo: 'Bodega', items: [
    { titulo: 'Productos', ruta: '/inventario/terminados', icono: 'caja' },
    { titulo: 'Materias primas', ruta: '/inventario/materias', icono: 'materia' },
    { titulo: 'Empaques', ruta: '/inventario/empaques', icono: 'empaque' },
    { titulo: 'Plan de producción', ruta: '/produccion/plan', icono: 'calendario' },
    { titulo: 'Compras', ruta: '/compras/ordenes', icono: 'camion' }
  ] }
]
export const RUTAS_SIMPLES = new Set(MENU_SIMPLE.flatMap(g => g.items.map(i => i.ruta)))
export const moduloDe = (ruta: string) => MENU.flatMap(g => g.items).find(i => i.ruta === ruta)?.modulo || 'dashboard'
