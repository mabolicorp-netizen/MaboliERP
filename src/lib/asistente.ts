import { supabase, hoy, dinero, fecha } from './supabase'
import { sumarDias } from '../pages/Materiales'
import { cargarParametros, pNum, cargarFormulas, consumoTeorico } from './produccion'
import { cargarRegistros, promedio, semaforo, SEM_TXT } from './estabilidad'
import { costosUnitarios, ventasDetalle, metricasMensuales, mesesHasta } from './metricas'
import { finMes, r2, type Fondo } from './finanzas'
import { sugerirReparto } from '../pages/Pagar'
import { antesDespues, costoHoraLaboral, type Maquina } from '../pages/Maquinaria'

/* Asistente de inteligencia empresarial (punto 28).
   Responde sólo con datos registrados en el ERP, muestra cálculos, período y fuentes,
   avisa cuando falta información y nunca ejecuta acciones por su cuenta. */

export type Respuesta = {
  titulo: string; resumen: string; periodo: string
  pasos: string[]                       // cálculos realizados
  tabla?: { cab: string[]; filas: (string | number)[][] }
  fuentes: string[]                     // de dónde salen los datos
  faltantes: string[]                   // información insuficiente
  ir?: { texto: string; ruta: string }  // dónde actuar (el asistente no actúa)
}
export type Pregunta = { id: string; texto: string; claves: string[]; modulo: string; fn: () => Promise<Respuesta> }

type X = Record<string, unknown>
const datos = async <T = X,>(p: PromiseLike<{ data: unknown }>): Promise<T[]> => { try { return ((await p).data as T[]) || [] } catch { return [] } }
const n0 = (v: number) => v.toLocaleString('es-EC', { maximumFractionDigits: 0 })
const n1 = (v: number) => v.toLocaleString('es-EC', { maximumFractionDigits: 1 })

/* ---------- datos compartidos ---------- */
async function caja() {
  const H = hoy(), par = await cargarParametros().catch(() => ({} as Record<string, unknown>))
  const dias = pNum(par, 'dias_liquidez_minima', 30)
  const [sal, fon, cxp, fac, ch, trab, sue, roles] = await Promise.all([
    datos(supabase.from('v_saldos').select('nombre,saldo').eq('activo', true)),
    datos<Fondo>(supabase.from('v_fondos').select('*')),
    datos(supabase.from('v_cuentas_pagar').select('concepto,saldo,fecha_vencimiento').in('estado', ['por_pagar', 'parcial', 'vencida'])),
    datos(supabase.from('v_facturas').select('saldo,fecha_vencimiento,estado').in('estado', ['por_cobrar', 'parcial', 'vencida'])),
    datos(supabase.from('cheques').select('valor').in('estado', ['anunciado', 'recibido', 'depositado'])),
    datos(supabase.from('trabajadores').select('id,nombre').eq('activo', true).eq('es_prueba', false)),
    datos(supabase.from('trabajador_sueldos').select('trabajador_id,sueldo_mensual,vigente_desde').order('vigente_desde')),
    datos(supabase.from('roles_pago').select('trabajador_id,liquido,costo_total,estado').eq('mes', `${H.slice(0, 7)}-01`))
  ])
  const disponible = r2(sal.reduce((a, s) => a + Number(s.saldo), 0))
  const reservado = r2(fon.reduce((a, f) => a + Number(f.reservado), 0))
  const patronal = pNum(par, 'aporte_patronal_pct', 11.15) / 100
  const sueldos = trab.map(t => { const rol = roles.find(r => r.trabajador_id === t.id); const s = [...sue].reverse().find(x => x.trabajador_id === t.id)
    const base = s ? Number(s.sueldo_mensual) : 0
    return { nombre: t.nombre as string, costo: rol && rol.estado !== 'borrador' ? Number(rol.costo_total) : r2(base * (1 + patronal)), pagado: rol?.estado === 'pagado', fuente: rol && rol.estado !== 'borrador' ? 'rol de pago' : s ? 'sueldo + aporte patronal' : 'sin sueldo registrado' } })
  const sueldosPend = r2(sueldos.filter(s => !s.pagado).reduce((a, s) => a + s.costo, 0))
  const propietaria = pNum(par, 'remuneracion_propietaria', 0)
  const pagos = r2(cxp.filter(c => (c.fecha_vencimiento as string) <= sumarDias(H, dias)).reduce((a, c) => a + Number(c.saldo), 0))
  const cobros = r2(fac.filter(f => f.estado !== 'vencida' && (f.fecha_vencimiento as string) <= sumarDias(H, dias)).reduce((a, f) => a + Number(f.saldo), 0))
  const resPersonal = r2(fon.filter(f => /sueldo|iess|remunera/i.test(f.nombre)).reduce((a, f) => a + Number(f.reservado), 0))
  const personalSinReserva = r2(Math.max(0, sueldosPend + propietaria - resPersonal))
  const libre = r2(disponible - reservado - pagos - personalSinReserva)
  return { H, par, dias, sal, fon, disponible, resPersonal, personalSinReserva, libre, reservado, sueldos, sueldosPend, propietaria, pagos, cobros, cheques: r2(ch.reduce((a, c) => a + Number(c.valor), 0)), trabajadores: trab.length }
}

/* ---------- preguntas ---------- */
async function producir(): Promise<Respuesta> {
  const H = hoy(), fin = sumarDias(H, 7 - ((new Date(`${H}T12:00:00`).getDay() + 6) % 7) - 1)
  const [ords, stock, falt] = await Promise.all([
    datos(supabase.from('produccion_ordenes').select('fecha,unidades_plan,paradas,estado,productos(nombre_comercial)').gte('fecha', H).lte('fecha', fin).in('estado', ['planificada', 'aprobada', 'en_proceso'])),
    datos(supabase.from('v_stock_productos').select('nombre_comercial,fisico,reservado,a_fabricar,faltante_pedidos').eq('estado', 'activo')),
    datos(supabase.from('v_pedido_items_stock').select('pedido_id').gt('faltante', 0))
  ])
  const nom = (x: unknown) => { const o = Array.isArray(x) ? x[0] : x; return (o as X | null)?.nombre_comercial as string || '—' }
  const pend = stock.filter(s => Number(s.a_fabricar) > 0).sort((a, b) => Number(b.faltante_pedidos) - Number(a.faltante_pedidos))
  const r: Respuesta = { titulo: '¿Qué debo producir esta semana?', periodo: `Del ${fecha(H)} al ${fecha(fin)}`, pasos: [], fuentes: ['Plan de producción', 'Inventario de productos terminados', 'Pedidos confirmados'], faltantes: [], resumen: '', ir: { texto: 'Abrir planificación inteligente', ruta: '/produccion/plan' } }
  if (ords.length) {
    r.resumen = `Ya hay ${ords.length} producción(es) planificada(s) esta semana por ${n0(ords.reduce((a, o) => a + Number(o.unidades_plan), 0))} unidades.`
    r.tabla = { cab: ['Día', 'Producto', 'Paradas', 'Unidades', 'Estado'], filas: ords.map(o => [fecha(o.fecha as string), nom(o.productos), Number(o.paradas), Number(o.unidades_plan), String(o.estado)]) }
  } else r.resumen = 'No hay producción planificada para lo que queda de la semana.'
  r.pasos.push('Necesidad por producto = reservado en pedidos + máximo(stock mínimo, stock de seguridad) − stock físico disponible.')
  if (pend.length) {
    r.resumen += ` Según el inventario faltan ${n0(pend.reduce((a, s) => a + Number(s.a_fabricar), 0))} unidades de ${pend.length} producto(s)${falt.length ? `, ${new Set(falt.map(f => f.pedido_id)).size} pedido(s) no tienen stock suficiente` : ''}.`
    r.pasos.push(...pend.slice(0, 8).map(s => `${s.nombre_comercial}: reservado ${s.reservado} − físico ${s.fisico} (+ mínimo) → fabricar ${s.a_fabricar}${Number(s.faltante_pedidos) ? `, ${s.faltante_pedidos} son para pedidos` : ''}`))
    r.resumen += ' Usa “Calcular propuesta” en la planificación para repartirlo por días (lunes a miércoles, máximo 3 sabores por día).'
  } else r.resumen += ' El inventario cubre los pedidos y los mínimos: no hace falta producir más.'
  if (!stock.length) r.faltantes.push('No hay productos activos con inventario registrado.')
  return r
}

async function comprar(): Promise<Respuesta> {
  const H = hoy(), par = await cargarParametros().catch(() => ({} as Record<string, unknown>)), cob = pNum(par, 'dias_cobertura_compra', 14)
  const [mats, res, rec, ords, pmat, f] = await Promise.all([
    datos(supabase.from('v_materiales').select('id,nombre,unidad,unidad_compra,factor_compra,stock,stock_minimo').eq('activo', true)),
    datos(supabase.from('v_material_reservas').select('material_id,reservado')), datos(supabase.from('v_material_por_recibir').select('material_id,por_recibir')),
    datos(supabase.from('produccion_ordenes').select('producto_id,receta_version_id,paradas,unidades_plan').eq('estado', 'planificada').gte('fecha', H).lte('fecha', sumarDias(H, cob))),
    datos(supabase.from('proveedor_materiales').select('material_id,precio')), cargarFormulas()
  ])
  const m = (arr: X[], k: string) => new Map(arr.map(x => [x.material_id as string, Number(x[k])]))
  const R = m(res, 'reservado'), P = m(rec, 'por_recibir'), plan: Record<string, number> = {}
  for (const o of ords) for (const [k, q] of Object.entries(consumoTeorico(f, o.receta_version_id as string, o.producto_id as string, Number(o.paradas), Number(o.unidades_plan)))) plan[k] = (plan[k] || 0) + q
  const filas: (string | number)[][] = []; let total = 0, sinPrecio = 0
  for (const x of mats) {
    const id = x.id as string, nec = (R.get(id) || 0) + (plan[id] || 0) + Number(x.stock_minimo) - Number(x.stock) - (P.get(id) || 0)
    if (nec <= 0.0005) continue
    const cantCompra = Math.ceil(nec / Number(x.factor_compra)), precios = pmat.filter(p => p.material_id === id && p.precio != null).map(p => Number(p.precio))
    const precio = precios.length ? Math.min(...precios) : null; if (precio == null) sinPrecio++; else total += precio * cantCompra
    filas.push([x.nombre as string, `${n1(nec)} ${x.unidad}`, `${cantCompra} ${x.unidad_compra || x.unidad}`, precio != null ? dinero(r2(precio * cantCompra)) : 'sin precio'])
  }
  return { titulo: '¿Cuánta materia prima necesito comprar?', periodo: `Producción planificada de los próximos ${cob} días`,
    resumen: filas.length ? (total > 0 ? `Hay que comprar ${filas.length} material(es) por aproximadamente ${dinero(r2(total))}${sinPrecio ? ` (más ${sinPrecio} sin precio de proveedor registrado)` : ''}.` : `Hay que comprar ${filas.length} material(es); aún no hay precios de proveedor para estimar el valor.`) : 'Con el stock actual y lo que está por llegar alcanza para la producción planificada.',
    pasos: ['Necesidad = reservado para producción aprobada + consumo de la producción planificada (según receta vigente) + stock mínimo − stock actual − compras por llegar.', 'Cantidad a comprar = necesidad ÷ unidades por presentación de compra, redondeado hacia arriba; precio = el más bajo registrado por proveedor.'],
    tabla: filas.length ? { cab: ['Material', 'Falta', 'Comprar', 'Valor estimado'], filas } : undefined,
    fuentes: ['Materias primas y empaques', 'Plan de producción', 'Recetas vigentes', 'Órdenes de compra pendientes', 'Precios de proveedores'],
    faltantes: [!ords.length ? 'No hay producción planificada: sólo se consideran mínimos y reservas.' : '', sinPrecio ? 'Faltan precios de proveedores para estimar el valor total.' : ''].filter(Boolean),
    ir: { texto: 'Abrir sugeridos de compra', ruta: '/compras/sugeridos' } }
}

async function reposicion(): Promise<Respuesta> {
  const H = hoy()
  const [s, v] = await Promise.all([
    datos(supabase.from('v_sucursales').select('id,nombre,cadena_nombre,proximo_perchado,frecuencia_visita_dias,ultimo_perchado').eq('activo', true)),
    datos(supabase.from('visitas').select('sucursal_id,fecha,estado').eq('estado', 'finalizada').order('fecha', { ascending: false }).limit(500))
  ])
  const due = s.filter(x => x.proximo_perchado && (x.proximo_perchado as string) <= sumarDias(H, 3)).sort((a, b) => String(a.proximo_perchado).localeCompare(String(b.proximo_perchado)))
  const sinFrec = s.filter(x => !x.proximo_perchado)
  return { titulo: '¿Qué supermercados necesitan reposición?', periodo: `Visitas vencidas y de los próximos 3 días (hasta ${fecha(sumarDias(H, 3))})`,
    resumen: due.length ? `${due.length} sucursal(es) necesitan visita de reposición${due.some(x => (x.proximo_perchado as string) < H) ? `; ${due.filter(x => (x.proximo_perchado as string) < H).length} ya están atrasadas` : ''}.` : 'Ninguna sucursal tiene reposición pendiente en los próximos 3 días.',
    pasos: ['Próximo perchado = la fecha que se programó al cerrar la última visita o, si no hay, último perchado + frecuencia de visita de la sucursal.', 'La cantidad exacta a reponer se calcula en la visita, con el inventario de percha (rotación, devoluciones y vida útil).'],
    tabla: due.length ? { cab: ['Sucursal', 'Próximo perchado', 'Última visita'], filas: due.map(x => [`${x.cadena_nombre} ${x.nombre}`, fecha(x.proximo_perchado as string) + ((x.proximo_perchado as string) < H ? ' (atrasada)' : ''), (() => { const u = v.find(y => y.sucursal_id === x.id); return u ? fecha(u.fecha as string) : '—' })()]) } : undefined,
    fuentes: ['Sucursales', 'Visitas de percha'], faltantes: sinFrec.length ? [`${sinFrec.length} sucursal(es) sin frecuencia de visita ni último perchado: no se puede saber cuándo reponer.`] : [],
    ir: { texto: 'Abrir visitas', ruta: '/visitas' } }
}

async function utilidadProductos(): Promise<Respuesta> {
  const H = hoy(), desde = sumarDias(H, -90)
  const [v, cu, pc, pr] = await Promise.all([ventasDetalle(desde, H).catch(() => []), costosUnitarios(),
    datos(supabase.from('producto_cliente').select('producto_id,precio').eq('activo', true)), datos(supabase.from('productos').select('id,nombre_comercial').eq('estado', 'activo'))])
  const g = new Map<string, { venta: number; costo: number; u: number; sinCosto: boolean }>()
  for (const l of v) { if (!l.producto_id) continue; const x = g.get(l.producto) || { venta: 0, costo: 0, u: 0, sinCosto: false }; x.venta += l.venta; x.u += l.unidades; if (l.costo == null) x.sinCosto = true; else x.costo += l.costo; g.set(l.producto, x) }
  const real = [...g.entries()].filter(([, x]) => !x.sinCosto).map(([k, x]) => ({ k, util: x.venta - x.costo, margen: x.venta ? (x.venta - x.costo) / x.venta * 100 : 0, venta: x.venta })).sort((a, b) => b.util - a.util)
  if (real.length) return { titulo: '¿Qué productos tienen mayor utilidad?', periodo: `Ventas facturadas del ${fecha(desde)} al ${fecha(H)}`,
    resumen: `${real[0].k} es el que más utilidad dejó: ${dinero(r2(real[0].util))} (margen ${n1(real[0].margen)} %).`,
    pasos: ['Utilidad bruta = venta real de Maboli (precio facturado sin IVA, con descuentos) − costo de fabricación de las unidades despachadas.', 'No incluye inventario sin vender (no es ganancia realizada).'],
    tabla: { cab: ['Producto', 'Venta', 'Utilidad bruta', 'Margen'], filas: real.map(x => [x.k, dinero(r2(x.venta)), dinero(r2(x.util)), `${n1(x.margen)} %`]) },
    fuentes: ['Facturas', 'Pedidos despachados', 'Costos de recetas'], faltantes: [...g.entries()].filter(([, x]) => x.sinCosto).map(([k]) => `${k}: vendido pero sin costo registrado.`), ir: { texto: 'Ver rentabilidad', ruta: '/finanzas/rentabilidad' } }
  const precio = new Map<string, number[]>(); for (const x of pc) precio.set(x.producto_id as string, [...(precio.get(x.producto_id as string) || []), Number(x.precio)])
  const est = pr.map(p => { const ps = precio.get(p.id as string), c = cu.get(p.id as string); const pm = ps?.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null
    return { k: p.nombre_comercial as string, pm, c, m: pm != null && c != null ? pm - c : null } }).filter(x => x.m != null).sort((a, b) => b.m! - a.m!)
  return { titulo: '¿Qué productos tienen mayor utilidad?', periodo: 'Sin ventas facturadas en los últimos 90 días: se usa el precio negociado frente al costo',
    resumen: est.length ? `Por unidad, ${est[0].k} deja más: ${dinero(r2(est[0].m!))} de margen (precio promedio ${dinero(r2(est[0].pm!))} − costo ${dinero(r2(est[0].c!))}).` : 'No hay ventas ni precios con costo para calcularlo.',
    pasos: ['Margen unitario = precio promedio negociado con los clientes − costo de fabricación por unidad. Es utilidad potencial, no realizada.'],
    tabla: est.length ? { cab: ['Producto', 'Precio promedio', 'Costo', 'Margen por unidad'], filas: est.map(x => [x.k, dinero(r2(x.pm!)), dinero(r2(x.c!)), dinero(r2(x.m!))]) } : undefined,
    fuentes: ['Precios por cliente', 'Costos de recetas'], faltantes: ['No hay facturas en los últimos 90 días: la utilidad real se calculará cuando se facture.'], ir: { texto: 'Ver rentabilidad', ruta: '/finanzas/rentabilidad' } }
}

async function perdidas(): Promise<Respuesta> {
  const H = hoy(), desde = sumarDias(H, -90), mes = H.slice(0, 7)
  const [v, dev, regs, pre, mov, cu] = await Promise.all([ventasDetalle(desde, H).catch(() => []),
    datos(supabase.from('v_devoluciones').select('*').gte('fecha', desde)), cargarRegistros(desde, H).catch(() => []),
    datos(supabase.from('presupuestos').select('valor,categorias_financieras(nombre,tipo)').eq('mes', `${mes}-01`)),
    datos(supabase.from('movimientos').select('valor,tipo,categoria_id,categorias_financieras(nombre)').eq('tipo', 'egreso').eq('reversado', false).is('reverso_de', null).gte('fecha', `${mes}-01`)), costosUnitarios()])
  const it: { t: string; d: string; v: number }[] = [], pasos: string[] = []
  const negP = new Map<string, number>(); for (const l of v) if (l.costo != null && l.venta - l.costo < 0) negP.set(l.producto, (negP.get(l.producto) || 0) + l.venta - l.costo)
  for (const [k, x] of negP) it.push({ t: 'Venta bajo el costo', d: k, v: r2(-x) })
  const devS = new Map<string, number>(); for (const d of dev) { const k = String(d.sucursal_nombre || d.sucursal_id || '—'); devS.set(k, (devS.get(k) || 0) + Number(d.cantidad) * Number(d.valor_unitario)) }
  for (const [k, x] of [...devS].sort((a, b) => b[1] - a[1]).slice(0, 5)) if (x > 0) it.push({ t: 'Devoluciones', d: k, v: r2(x) })
  const merma = new Map<string, number>(); for (const r of regs) { const c = cu.get(r.producto_id); if (c && r.merma) merma.set(r.producto, (merma.get(r.producto) || 0) + r.merma * c) }
  for (const [k, x] of [...merma].sort((a, b) => b[1] - a[1]).slice(0, 5)) it.push({ t: 'Merma en producción', d: k, v: r2(x) })
  const real = new Map<string, number>(); for (const m of mov) { const c = m.categorias_financieras as X | null; if (c) real.set(c.nombre as string, (real.get(c.nombre as string) || 0) + Number(m.valor)) }
  for (const p of pre) { const c = p.categorias_financieras as X | null; if (c?.tipo === 'egreso') { const r = real.get(c.nombre as string) || 0; if (r > Number(p.valor)) it.push({ t: 'Gasto sobre presupuesto', d: c.nombre as string, v: r2(r - Number(p.valor)) }) } }
  pasos.push('Ventas bajo el costo: líneas facturadas con precio menor al costo de fabricación.', 'Devoluciones: unidades devueltas × valor unitario, por sucursal.', 'Merma: unidades perdidas en producción × costo unitario.', 'Gastos: egresos del mes frente al presupuesto de cada categoría.')
  it.sort((x, y) => y.v - x.v); const total = it.reduce((a, x) => a + x.v, 0)
  const filas = it.map(x => [x.t, x.d, dinero(x.v)])
  return { titulo: '¿Dónde estoy perdiendo dinero?', periodo: `Últimos 90 días (gastos: mes actual)`,
    resumen: filas.length ? `Encontré ${filas.length} fuente(s) de pérdida por unos ${dinero(r2(total))}. La mayor: ${it[0]?.t} · ${it[0]?.d} (${dinero(it[0]?.v || 0)}).` : 'Con los datos registrados no aparecen pérdidas: sin ventas bajo el costo, devoluciones, mermas ni gastos sobre presupuesto.',
    pasos, tabla: filas.length ? { cab: ['Tipo', 'Dónde', 'Valor'], filas } : undefined,
    fuentes: ['Facturas y costos', 'Devoluciones', 'Registro de producción', 'Presupuestos e ingresos/egresos'],
    faltantes: [!v.length ? 'No hay ventas facturadas en el período.' : '', !pre.length ? 'No hay presupuesto este mes para comparar gastos.' : ''].filter(Boolean), ir: { texto: 'Ver rentabilidad', ruta: '/finanzas/rentabilidad' } }
}

async function reservarCheque(): Promise<Respuesta> {
  const [cob, fon] = await Promise.all([
    datos(supabase.from('cobros').select('id,valor,metodo,fecha_acreditado,referencia,cadenas(nombre)').eq('estado', 'acreditado').order('fecha_acreditado', { ascending: false }).limit(1)),
    datos<Fondo>(supabase.from('v_fondos').select('*'))])
  if (!cob.length) return { titulo: '¿Cuánto debo reservar del último cheque?', periodo: '—', resumen: 'Todavía no hay cobros acreditados. Un cheque sólo se reparte cuando el banco lo acredita.', pasos: [], fuentes: ['Cobros'], faltantes: ['No hay cobros acreditados registrados.'], ir: { texto: 'Abrir cheques', ruta: '/finanzas/cheques' } }
  const c = cob[0], valor = Number(c.valor), rep = sugerirReparto(valor, fon), cad = c.cadenas as X | null
  const filas = Object.entries(rep).map(([id, v]) => { const f = fon.find(x => x.id === id)!; return [f.nombre, dinero(v), dinero(r2(Math.max(0, f.objetivo_mensual - f.asignado_mes))), dinero(f.reservado)] as (string | number)[] })
  return { titulo: '¿Cuánto debo reservar del último cobro?', periodo: `Cobro acreditado el ${fecha(c.fecha_acreditado as string)}`,
    resumen: `Del último cobro de ${dinero(valor)} (${c.metodo}${cad?.nombre ? `, ${cad.nombre}` : ''}) la propuesta es: ${filas.slice(0, 3).map(f => `${f[0]} ${f[1]}`).join(', ')}${filas.length > 3 ? '…' : ''}. Es sólo una propuesta: la distribución la apruebas tú en Distribución de fondos.`,
    pasos: ['1) Se cubre lo que falta del objetivo mensual de cada fondo, en orden de prioridad (obligaciones primero).', '2) Del excedente se aplica el % de ahorro y reinversión configurado en cada fondo.', '3) Lo que sobra va a Capital de trabajo.', 'No se reparte lo ya cubierto este mes, para no duplicar obligaciones.'],
    tabla: { cab: ['Fondo', 'Reservar', 'Faltaba este mes', 'Ya reservado'], filas }, fuentes: ['Cobros acreditados', 'Fondos y sus objetivos'], faltantes: fon.some(f => f.objetivo_mensual > 0) ? [] : ['Los fondos no tienen objetivos mensuales: todo iría a Capital de trabajo.'],
    ir: { texto: 'Abrir distribución de fondos', ruta: '/finanzas/fondos' } }
}

async function sueldosCubiertos(): Promise<Respuesta> {
  const c = await caja(), fonS = c.fon.filter(f => /sueldo|iess|remunera/i.test(f.nombre)), resS = r2(fonS.reduce((a, f) => a + Number(f.reservado), 0))
  const necesidad = r2(c.sueldosPend + c.propietaria), libre = r2(c.disponible - c.reservado + resS)
  const cubiertos = resS >= necesidad ? 'sí, con lo reservado en los fondos' : libre >= necesidad ? 'sí, pero usando dinero no reservado para sueldos' : 'no por completo'
  return { titulo: '¿Tengo cubiertos los sueldos?', periodo: `Sueldos de ${new Date(`${c.H}T12:00:00`).toLocaleDateString('es-EC', { month: 'long' })} (pago ${fecha(finMes(c.H.slice(0, 7)))})`,
    resumen: `${cubiertos[0].toUpperCase() + cubiertos.slice(1)}. Necesitas ${dinero(necesidad)}; reservado para sueldos ${dinero(resS)}; disponible sin otras reservas ${dinero(libre)}.${libre < necesidad ? ` Faltan ${dinero(r2(necesidad - libre))}.` : ''}`,
    pasos: ['Costo por trabajador = rol de pago aprobado o, si aún no existe, sueldo vigente + aporte patronal.', `Remuneración de la propietaria: ${dinero(c.propietaria)}.`, `Disponible = saldos en bancos y efectivo (${dinero(c.disponible)}) − otras reservas (${dinero(r2(c.reservado - resS))}). Cheques sin acreditar (${dinero(c.cheques)}) no cuentan.`],
    tabla: { cab: ['Persona', 'Costo del mes', 'Origen'], filas: [...c.sueldos.map(s => [s.nombre, s.pagado ? 'pagado' : dinero(s.costo), s.fuente]), ['Propietaria', dinero(c.propietaria), 'parámetro']] },
    fuentes: ['Trabajadores y sueldos', 'Roles de pago', 'Saldos de cuentas', 'Fondos'], faltantes: [!c.sal.length ? 'No hay cuentas bancarias ni de efectivo registradas.' : '', c.sueldos.some(s => s.fuente.startsWith('sin')) ? 'Hay trabajadores sin sueldo registrado.' : '', !c.propietaria ? 'No está fijada la remuneración de la propietaria.' : ''].filter(Boolean),
    ir: { texto: 'Abrir roles de pago', ruta: '/personal/roles' } }
}

async function horasPersonal(): Promise<Respuesta> {
  const H = hoy(), mes = H.slice(0, 7), fin = finMes(mes)
  const [t, j, h] = await Promise.all([datos(supabase.from('trabajadores').select('id,nombre,horas_mes_ref').eq('activo', true)),
    datos(supabase.from('v_jornadas').select('trabajador_id,minutos').gte('fecha', `${mes}-01`).lte('fecha', fin)),
    datos(supabase.from('horarios').select('trabajador_id,fecha,hora_inicio,hora_fin').gte('fecha', H).lte('fecha', fin))])
  const min = (a: string, b: string) => { const [x, y] = a.split(':').map(Number), [z, w] = b.split(':').map(Number); return (z * 60 + w) - (x * 60 + y) }
  const filas = t.map(x => { const ref = Number(x.horas_mes_ref), tr = j.filter(y => y.trabajador_id === x.id).reduce((a, y) => a + Number(y.minutos), 0) / 60, pl = h.filter(y => y.trabajador_id === x.id).reduce((a, y) => a + min(y.hora_inicio as string, y.hora_fin as string), 0) / 60
    return [x.nombre as string, ref, n1(tr), n1(pl), n1(Math.max(0, ref - tr)), `${Math.round(tr / ref * 100)} %`] })
  return { titulo: '¿Cuántas horas puede trabajar el personal según la planificación?', periodo: `Mes de ${new Date(`${H}T12:00:00`).toLocaleDateString('es-EC', { month: 'long', year: 'numeric' })}`,
    resumen: t.length ? filas.map(f => `${f[0]} puede trabajar ${f[4]} h más (lleva ${f[2]} de ${f[1]} h)`).join('; ') + '.' : 'No hay trabajadores activos.',
    pasos: ['Horas disponibles = horas de referencia del mes − horas ya marcadas.', 'Horas programadas = horarios cargados desde hoy hasta fin de mes.', 'Las alertas salen al 75 %, 90 % y 100 %; nunca se bloquea registrar horas trabajadas.'],
    tabla: { cab: ['Trabajador', 'Referencia', 'Trabajadas', 'Programadas', 'Disponibles', 'Avance'], filas }, fuentes: ['Trabajadores', 'Marcaciones', 'Horarios'],
    faltantes: !h.length ? ['No hay horarios cargados para lo que queda del mes.'] : [], ir: { texto: 'Abrir horarios y asistencia', ruta: '/personal/asistencia' } }
}

async function dineroLibre(): Promise<Respuesta> {
  const c = await caja(), libre = c.libre
  return { titulo: '¿Cuánto dinero puedo utilizar sin afectar la operación?', periodo: `Próximos ${c.dias} días`,
    resumen: libre > 0 ? `Puedes usar hasta ${dinero(libre)} sin afectar pagos, sueldos ni reservas.` : `No hay dinero libre: faltan ${dinero(-libre)} para cubrir lo comprometido. Antes de gastar, gestiona cobros (${dinero(c.cobros)} por cobrar a tiempo en este período).`,
    pasos: [`Saldos en bancos y efectivo: ${dinero(c.disponible)}`, `− Reservas en fondos: ${dinero(c.reservado)}`, `− Cuentas por pagar que vencen en ${c.dias} días: ${dinero(c.pagos)}`, `− Sueldos pendientes (${dinero(c.sueldosPend)}) y remuneración de la propietaria (${dinero(c.propietaria)}) que no estén ya reservados en sus fondos (${dinero(c.resPersonal)}): ${dinero(c.personalSinReserva)}`, `= Libre: ${dinero(libre)}`, `No se suman cheques sin acreditar (${dinero(c.cheques)}) ni cobros futuros (${dinero(c.cobros)}).`],
    tabla: c.sal.length ? { cab: ['Cuenta', 'Saldo'], filas: c.sal.map(s => [s.nombre as string, dinero(Number(s.saldo))]) } : undefined,
    fuentes: ['Saldos', 'Fondos', 'Cuentas por pagar', 'Sueldos'], faltantes: !c.sal.length ? ['No hay cuentas registradas en Tesorería.'] : [], ir: { texto: 'Ver flujo de efectivo', ruta: '/finanzas/flujo' } }
}

async function estabilidad(): Promise<Respuesta> {
  const H = hoy(), desde = sumarDias(H, -60), par = await cargarParametros().catch(() => ({} as Record<string, unknown>))
  const v = pNum(par, 'estab_verde_pct', 5), a = pNum(par, 'estab_amarillo_pct', 10), regs = await cargarRegistros(desde, H).catch(() => [])
  const por = new Map<string, typeof regs>(); for (const r of regs) por.set(r.producto, [...(por.get(r.producto) || []), r])
  const filas = [...por].map(([k, rs]) => { const up = promedio(rs.map(r => r.uParada)), esp = promedio(rs.map(r => r.esperadoParada)), s = semaforo(up, esp, v, a)
    return [k, rs.length, up != null ? n1(up) : '—', esp != null ? n1(esp) : '—', `${n1(promedio(rs.map(r => r.mermaPct)) || 0)} %`, SEM_TXT[s]] })
  const rojos = filas.filter(f => f[5] === SEM_TXT.rojo), amar = filas.filter(f => f[5] === SEM_TXT.amarillo)
  return { titulo: '¿La producción se encuentra dentro de rangos estables?', periodo: `Jornadas aprobadas del ${fecha(desde)} al ${fecha(H)}`,
    resumen: !regs.length ? 'No hay jornadas aprobadas en los últimos 60 días para evaluar.' : rojos.length ? `No del todo: ${rojos.map(f => f[0]).join(', ')} tiene(n) desviación significativa.` : amar.length ? `Casi: ${amar.map(f => f[0]).join(', ')} requiere(n) seguimiento; el resto está estable.` : 'Sí: todos los productos están dentro del rango esperado.',
    pasos: [`Se compara las unidades por parada reales con lo esperado por la receta.`, `Verde: hasta ${v} % por debajo; amarillo: hasta ${a} %; rojo: más de ${a} %. Los rangos se cambian en Parámetros.`],
    tabla: filas.length ? { cab: ['Producto', 'Jornadas', 'U/parada real', 'Esperado', 'Merma', 'Estado'], filas } : undefined,
    fuentes: ['Registro diario de producción', 'Recetas'], faltantes: filas.some(f => f[3] === '—') ? ['Algunos productos no tienen rendimiento esperado en su receta.'] : [], ir: { texto: 'Abrir estabilidad', ruta: '/produccion/estabilidad' } }
}

async function dosificadora(): Promise<Respuesta> {
  const H = hoy(), maqs = await datos<Maquina>(supabase.from('maquinas').select('*'))
  const m = maqs.find(x => /dosific/i.test(x.nombre))
  if (!m) return { titulo: '¿Cuánto ha mejorado la productividad con la dosificadora?', periodo: '—', resumen: 'No hay una máquina llamada “dosificadora” registrada.', pasos: [], fuentes: ['Maquinaria'], faltantes: ['Registra la dosificadora con su fecha de compra e inversión en Maquinaria, y marca en cada registro de producción si se usó.'], ir: { texto: 'Abrir maquinaria', ruta: '/produccion/maquinaria' } }
  const [regs, ch] = await Promise.all([cargarRegistros(sumarDias(H, -730), H).catch(() => []), costoHoraLaboral(sumarDias(H, -90), H).catch(() => ({ valor: null, fuente: '' }))])
  const ad = antesDespues(regs, m, ch.valor)
  if (!ad) return { titulo: '¿Cuánto ha mejorado la productividad con la dosificadora?', periodo: '—', resumen: 'La dosificadora no tiene fecha de compra: no se puede separar antes y después.', pasos: [], fuentes: ['Maquinaria'], faltantes: ['Falta la fecha de adquisición.'], ir: { texto: 'Abrir maquinaria', ruta: '/produccion/maquinaria' } }
  const pct = (x: number | null, y: number | null) => x && y ? `${y >= x ? '+' : ''}${n1((y - x) / x * 100)} %` : '—'
  return { titulo: '¿Cuánto ha mejorado la productividad con la dosificadora?', periodo: `Antes y después del ${fecha(m.fecha_adquisicion!)}`,
    resumen: !ad.suficiente ? `Aún no hay datos suficientes (hay ${ad.a.n} jornadas antes y ${ad.d.n} después; se necesitan al menos 3 y 3).` : `Unidades por hora-persona: ${pct(ad.a.uHP, ad.d.uHP)}; unidades por parada: ${pct(ad.a.uParada, ad.d.uParada)}.${ad.ahorroMes ? ` Ahorro estimado ${dinero(r2(ad.ahorroMes))} al mes${ad.recuperacionMeses ? `; la inversión de ${dinero(m.inversion)} se recupera en unos ${n1(ad.recuperacionMeses)} meses` : ''}.` : ''}`,
    pasos: ['Se promedian las jornadas aprobadas antes y después de la fecha de compra.', `Ahorro = (costo por unidad antes − después) × unidades por mes, con costo de hora ${ch.valor ? dinero(r2(ch.valor)) : 'sin datos'} (${ch.fuente}).`, 'Recuperación = inversión ÷ ahorro mensual.'],
    tabla: { cab: ['Indicador', 'Antes', 'Después', 'Cambio'], filas: [['Jornadas', ad.a.n, ad.d.n, ''], ['Unidades por hora-persona', ad.a.uHP ? n1(ad.a.uHP) : '—', ad.d.uHP ? n1(ad.d.uHP) : '—', pct(ad.a.uHP, ad.d.uHP)], ['Unidades por parada', ad.a.uParada ? n1(ad.a.uParada) : '—', ad.d.uParada ? n1(ad.d.uParada) : '—', pct(ad.a.uParada, ad.d.uParada)], ['Kg por hora', ad.a.kgHora ? n1(ad.a.kgHora) : '—', ad.d.kgHora ? n1(ad.d.kgHora) : '—', pct(ad.a.kgHora, ad.d.kgHora)], ['Merma %', ad.a.merma != null ? n1(ad.a.merma) : '—', ad.d.merma != null ? n1(ad.d.merma) : '—', '']] },
    fuentes: ['Registro de producción', 'Maquinaria', 'Roles de pago'], faltantes: !ad.suficiente ? ['Se necesitan al menos 3 jornadas antes y 3 después de la compra.'] : [], ir: { texto: 'Abrir estabilidad', ruta: '/produccion/estabilidad' } }
}

async function capacidad() {
  const H = hoy(), par = await cargarParametros().catch(() => ({} as Record<string, unknown>))
  const diasProd = Array.isArray(par.dias_produccion) ? (par.dias_produccion as number[]).length : 3, maxP = pNum(par, 'paradas_max_dia', 6)
  const regs = await cargarRegistros(sumarDias(H, -90), H).catch(() => [])
  const capMes = diasProd * 4.33 * maxP, usadoMes = regs.reduce((a, r) => a + r.paradas, 0) / 3
  return { capMes, usadoMes, uso: capMes ? usadoMes / capMes * 100 : null, upp: promedio(regs.map(r => r.uParada)), regs: regs.length, diasProd, maxP }
}

async function nuevosSupermercados(): Promise<Respuesta> {
  const H = hoy(), [cap, c, ms] = await Promise.all([capacidad(), caja(), metricasMensuales(mesesHasta(H.slice(0, 7), 3)).catch(() => [])])
  const libre = c.libre
  const ventas = ms.reduce((a, m) => a + m.ventas, 0) / Math.max(1, ms.length), devol = ms.reduce((a, m) => a + m.devoluciones, 0) / Math.max(1, ms.length)
  const margenes = ms.filter(m => m.utilidadBruta != null && m.ventas).map(m => m.utilidadBruta! / m.ventas * 100)
  const holgura = cap.uso != null ? 100 - cap.uso : null
  const ok = [holgura != null && holgura >= 25, libre > 0, ventas > 0 && devol / ventas < 0.05]
  return { titulo: '¿Puedo ingresar a nuevos supermercados?', periodo: 'Últimos 3 meses',
    resumen: `${ok.every(Boolean) ? 'Los datos lo permiten' : 'Con cuidado'}: usas ${cap.uso != null ? n0(cap.uso) : '—'} % de la capacidad de producción (${n0(cap.usadoMes)} de ${n0(cap.capMes)} paradas al mes), el dinero libre es ${dinero(libre)} y las devoluciones son ${ventas ? n1(devol / ventas * 100) : '—'} % de las ventas. La decisión es tuya; un supermercado nuevo suele pagar a 60 días, así que necesitarás capital de trabajo para ese tiempo.`,
    pasos: [`Capacidad = ${cap.diasProd} días de producción × 4,33 semanas × ${cap.maxP} paradas máximas por día.`, 'Uso = paradas promedio por mes de las jornadas aprobadas.', 'Holgura recomendada: 25 % o más para atender un cliente nuevo sin atrasar pedidos.', 'Dinero libre = disponible − reservas − pagos próximos − sueldos (ver “¿Cuánto dinero puedo utilizar?”).', margenes.length ? `Margen bruto promedio: ${n1(promedio(margenes)!)} %.` : 'Margen bruto: sin datos de ventas con costo.'],
    tabla: { cab: ['Criterio', 'Valor', '¿Cumple?'], filas: [['Holgura de producción', holgura != null ? `${n0(holgura)} %` : '—', ok[0] ? 'Sí' : 'No'], ['Dinero libre', dinero(libre), ok[1] ? 'Sí' : 'No'], ['Devoluciones / ventas', ventas ? `${n1(devol / ventas * 100)} %` : '—', ok[2] ? 'Sí' : 'No']] },
    fuentes: ['Registro de producción', 'Parámetros de capacidad', 'Tesorería', 'Facturas y devoluciones'], faltantes: [!cap.regs ? 'No hay producción aprobada en 90 días para medir capacidad.' : '', !ventas ? 'No hay ventas facturadas en los últimos 3 meses.' : ''].filter(Boolean), ir: { texto: 'Ver flujo de efectivo', ruta: '/finanzas/flujo' } }
}

async function invertirMaquinaria(): Promise<Respuesta> {
  const H = hoy(), [c, ms, cap] = await Promise.all([caja(), metricasMensuales(mesesHasta(H.slice(0, 7), 4).slice(0, 3)).catch(() => []), capacidad()])
  const libre = c.libre, fondoMaq = c.fon.find(f => /maquinaria/i.test(f.nombre))
  const un = ms.filter(m => m.utilidadNeta != null).map(m => m.utilidadNeta!), prom = un.length ? un.reduce((a, b) => a + b, 0) / un.length : null
  const capInv = r2(Math.max(0, libre) + Number(fondoMaq?.reservado || 0))
  return { titulo: '¿Puedo invertir en maquinaria?', periodo: 'Hoy y últimos 3 meses cerrados',
    resumen: `Puedes invertir hasta ${dinero(capInv)} sin afectar la operación (dinero libre ${dinero(Math.max(0, libre))} + fondo de maquinaria ${dinero(Number(fondoMaq?.reservado || 0))}).${prom != null ? ` La utilidad neta promedio es ${dinero(r2(prom))} al mes, así que una inversión de X se pagaría en X ÷ ${dinero(r2(Math.max(prom, 0)))} meses sin contar el ahorro de la máquina.` : ''} Usa el simulador de inversión en Rentabilidad con el ahorro esperado.`,
    pasos: ['Capacidad de inversión = dinero libre (después de reservas, pagos, sueldos) + lo reservado en el fondo de maquinaria.', `Uso actual de la capacidad de producción: ${cap.uso != null ? n0(cap.uso) + ' %' : 'sin datos'}. Si supera 80 %, una máquina que aumente capacidad tiene más sentido.`, 'No incluye financiamiento ni cheques por acreditar.'],
    tabla: { cab: ['Mes', 'Utilidad neta'], filas: ms.map(m => [m.mes, m.utilidadNeta != null ? dinero(m.utilidadNeta) : 'sin costo completo']) },
    fuentes: ['Tesorería', 'Fondos', 'Estado de resultados mensual', 'Producción'], faltantes: [prom == null ? 'No hay utilidad neta calculable en los últimos meses (faltan ventas o costos).' : '', !fondoMaq ? 'No existe un fondo de Maquinaria.' : ''].filter(Boolean), ir: { texto: 'Abrir simulador en Rentabilidad', ruta: '/finanzas/rentabilidad' } }
}

export const PREGUNTAS: Pregunta[] = [
  { id: 'producir', texto: '¿Qué debo producir esta semana?', claves: ['producir', 'produccion', 'fabricar', 'hacer', 'semana', 'plan'], modulo: 'produccion', fn: producir },
  { id: 'comprar', texto: '¿Cuánta materia prima necesito comprar?', claves: ['comprar', 'materia', 'prima', 'ingrediente', 'compra', 'empaque', 'insumo'], modulo: 'compras', fn: comprar },
  { id: 'reposicion', texto: '¿Qué supermercados necesitan reposición?', claves: ['reposicion', 'reponer', 'supermercado', 'percha', 'perchar', 'visita', 'sucursal'], modulo: 'visitas', fn: reposicion },
  { id: 'utilidad', texto: '¿Qué productos tienen mayor utilidad?', claves: ['utilidad', 'ganancia', 'rentable', 'margen', 'mayor', 'mejor', 'producto'], modulo: 'finanzas', fn: utilidadProductos },
  { id: 'perdidas', texto: '¿Dónde estoy perdiendo dinero?', claves: ['perdiendo', 'perdida', 'pierdo', 'pierde', 'perder', 'merma', 'fuga'], modulo: 'finanzas', fn: perdidas },
  { id: 'cheque', texto: '¿Cuánto debo reservar del último cheque?', claves: ['reservar', 'cheque', 'cobro', 'repartir', 'distribuir', 'fondo'], modulo: 'finanzas', fn: reservarCheque },
  { id: 'sueldos', texto: '¿Tengo cubiertos los sueldos?', claves: ['sueldo', 'sueldos', 'cubierto', 'nomina', 'pagar', 'lorena', 'elena', 'remuneracion'], modulo: 'finanzas', fn: sueldosCubiertos },
  { id: 'horas', texto: '¿Cuántas horas puede trabajar el personal según la planificación?', claves: ['horas', 'trabajar', 'personal', 'jornada', 'horario'], modulo: 'personal', fn: horasPersonal },
  { id: 'libre', texto: '¿Cuánto dinero puedo utilizar sin afectar la operación?', claves: ['dinero', 'utilizar', 'usar', 'gastar', 'libre', 'disponible', 'afectar'], modulo: 'finanzas', fn: dineroLibre },
  { id: 'estable', texto: '¿La producción se encuentra dentro de rangos estables?', claves: ['estable', 'estabilidad', 'rango', 'rangos', 'semaforo', 'rendimiento'], modulo: 'produccion', fn: estabilidad },
  { id: 'dosificadora', texto: '¿Cuánto ha mejorado la productividad con la dosificadora?', claves: ['dosificadora', 'productividad', 'mejorado', 'mejora', 'maquina'], modulo: 'produccion', fn: dosificadora },
  { id: 'nuevos', texto: '¿Puedo ingresar a nuevos supermercados?', claves: ['nuevo', 'nuevos', 'ingresar', 'entrar', 'crecer', 'cliente', 'clientes'], modulo: 'finanzas', fn: nuevosSupermercados },
  { id: 'invertir', texto: '¿Puedo invertir en maquinaria?', claves: ['invertir', 'inversion', 'maquinaria', 'comprar maquina', 'equipo'], modulo: 'finanzas', fn: invertirMaquinaria }
]

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ')
/** Elige la pregunta más parecida a lo que escribió la persona (sin inventar respuestas) */
export function entender(texto: string, disponibles: Pregunta[]): Pregunta | null {
  const pal = normal(texto).split(/\s+/).filter(p => p.length > 2)
  let mejor: Pregunta | null = null, max = 0
  for (const p of disponibles) {
    const claves = p.claves.map(normal)
    const s = pal.reduce((a, w) => a + (claves.some(c => c === w || (w.length > 4 && (c.startsWith(w.slice(0, 5)) || w.startsWith(c.slice(0, 5))))) ? 1 : 0), 0)
    if (s > max) { max = s; mejor = p }
  }
  return max > 0 ? mejor : null
}
