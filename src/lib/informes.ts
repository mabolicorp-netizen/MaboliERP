import { supabase } from './supabase'
import { esc, finMes, nombreMes, r2 } from './finanzas'
import { metricasMensuales, mesesHasta, ventasDetalle, movimientosCat, type ResumenMes, type LineaVenta, type MovCat } from './metricas'
import { cargarRegistros, promedio, type RegMetrica } from './estabilidad'
import { cargarParametros, pNum } from './produccion'
import { svgBarras, svgLineas } from './graficos'
import { sumarDias } from '../pages/Materiales'
import { antesDespues, costoHoraLaboral, type Maquina } from '../pages/Maquinaria'

/* Centro de reportes (punto 27): los datos se cargan una vez y el informe se arma con una
   función pura, así un cierre guardado se vuelve a ver exactamente igual. */

export type TipoInforme = 'gerencial' | 'produccion' | 'materias' | 'comercial' | 'financiero' | 'cobros_pagos' | 'personal' | 'calidad' | 'maquinaria'
export const INFORMES: Record<TipoInforme, string> = {
  gerencial: 'Informe gerencial', produccion: 'Informe de producción', materias: 'Informe de materias primas', comercial: 'Informe comercial',
  financiero: 'Informe financiero', cobros_pagos: 'Informe de cobros y pagos', personal: 'Informe de personal', calidad: 'Informe de devoluciones y calidad', maquinaria: 'Informe de maquinaria'
}

export type Fmt = 'dinero' | 'num' | 'pct' | 'dec'
export type Kpi = { nombre: string; valor: number | null; anterior: number | null; promedio: number | null; fmt: Fmt; mejor: 'alto' | 'bajo' | 'neutro'; objetivo?: number | null }
export type Tabla = { cab: string[]; filas: (string | number | null)[][]; num?: number[]; fmt?: (Fmt | null)[] }
export type Seccion = { titulo: string; kpis?: Kpi[]; grafico?: string; tabla?: Tabla; texto?: string }
export type Informe = { tipo: TipoInforme; titulo: string; mes: string; secciones: Seccion[]; recomendaciones: string[]; faltantes: string[] }
export type Datos = { version: 1; mes: string; generado: string; umbral: { verde: number; amarillo: number }; meses: ResumenMes[]; extra: Partial<Record<TipoInforme, unknown>> }

export const mayus = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t
export const fmtValor = (v: number | null | undefined, f: Fmt | null = 'num') => {
  if (v == null || !isFinite(v)) return '—'
  if (f === 'dinero') return v.toLocaleString('es-EC', { style: 'currency', currency: 'USD' })
  if (f === 'pct') return `${v.toLocaleString('es-EC', { maximumFractionDigits: 1 })} %`
  if (f === 'dec') return v.toLocaleString('es-EC', { maximumFractionDigits: 2 })
  return v.toLocaleString('es-EC', { maximumFractionDigits: 0 })
}
const mesCorto = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('es-EC', { month: 'short' }).replace('.', '')

/** Estado de un indicador frente a su historia: Estable, Mejora, Seguimiento o Desviación */
export function estadoKpi(k: Kpi, verde: number, amarillo: number): { txt: string; clase: string } {
  const ref = k.promedio ?? k.anterior
  if (k.valor == null || ref == null) return { txt: 'Sin historia', clase: '' }
  if (ref === 0) return k.valor === 0 ? { txt: 'Sin movimiento', clase: '' } : { txt: 'Cambio', clase: 'aviso' }
  const d = (k.valor - ref) / Math.abs(ref) * 100
  if (Math.abs(d) <= verde) return { txt: 'Estable', clase: 'ok' }
  if (k.mejor === 'neutro') return { txt: Math.abs(d) <= amarillo ? 'Seguimiento' : 'Cambio fuerte', clase: 'aviso' }
  const bueno = k.mejor === 'alto' ? d > 0 : d < 0
  if (bueno) return { txt: 'Mejora', clase: 'ok' }
  return Math.abs(d) <= amarillo ? { txt: 'Seguimiento', clase: 'aviso' } : { txt: 'Desviación', clase: 'falta' }
}
export const variacion = (v: number | null, ref: number | null) => v == null || ref == null || ref === 0 ? null : (v - ref) / Math.abs(ref) * 100

/** Indicador a partir de la serie mensual (el último mes es el actual) */
export function kpiSerie(meses: ResumenMes[], nombre: string, f: (m: ResumenMes) => number | null, fmt: Fmt, mejor: Kpi['mejor'], objetivo?: number | null): Kpi {
  const vals = meses.map(f), act = vals[vals.length - 1] ?? null, prev = vals.slice(0, -1)
  const conDatos = meses.slice(0, -1).map((m, i) => (m.jornadas || m.ventas || m.ingresos || m.egresosEmpresa) ? prev[i] : null)
  return { nombre, valor: act, anterior: prev[prev.length - 1] ?? null, promedio: promedio(conDatos), fmt, mejor, objetivo }
}

/* ------------------------------------------------------------------ */
/* Carga de datos                                                      */
/* ------------------------------------------------------------------ */
type X = Record<string, unknown>
const datos = async <T,>(p: PromiseLike<{ data: T[] | null }>) => { try { return (await p).data || [] } catch { return [] as T[] } }

export async function cargarDatos(mes: string, tipos: TipoInforme[]): Promise<Datos> {
  const desde = `${mes}-01`, hasta = finMes(mes)
  const meses6 = mesesHasta(mes, 7)
  const [serie, par] = await Promise.all([metricasMensuales(meses6), cargarParametros().catch(() => ({}))])
  const extra: Datos['extra'] = {}
  const prodNom = async () => new Map((await datos(supabase.from('productos').select('id,nombre_comercial'))).map((x: X) => [x.id as string, x.nombre_comercial as string]))
  const presup = () => datos(supabase.from('presupuestos').select('valor,categoria_id,categorias_financieras(nombre,tipo,grupo)').eq('mes', desde))

  for (const t of tipos) {
    if (t === 'gerencial') {
      const [sal, fac, cxp, pre] = await Promise.all([
        datos(supabase.from('v_saldos').select('nombre,saldo,activo')), datos(supabase.from('v_facturas').select('saldo,estado').in('estado', ['por_cobrar', 'parcial', 'vencida'])),
        datos(supabase.from('v_cuentas_pagar').select('saldo,estado').in('estado', ['por_pagar', 'parcial', 'vencida'])), presup()])
      extra.gerencial = {
        disponible: r2((sal as X[]).filter(x => x.activo !== false).reduce((a, x) => a + Number(x.saldo), 0)), cuentas: (sal as X[]).length,
        porCobrar: r2((fac as X[]).reduce((a, x) => a + Number(x.saldo), 0)), vencidoCobrar: r2((fac as X[]).filter(x => x.estado === 'vencida').reduce((a, x) => a + Number(x.saldo), 0)),
        porPagar: r2((cxp as X[]).reduce((a, x) => a + Number(x.saldo), 0)),
        presIngresos: r2((pre as X[]).filter(x => (x.categorias_financieras as X)?.tipo === 'ingreso').reduce((a, x) => a + Number(x.valor), 0)),
        presEgresos: r2((pre as X[]).filter(x => (x.categorias_financieras as X)?.tipo === 'egreso').reduce((a, x) => a + Number(x.valor), 0))
      }
    }
    if (t === 'produccion' || t === 'materias') {
      const regs = await cargarRegistros(desde, hasta).catch(() => [] as RegMetrica[])
      if (t === 'produccion') {
        const ords = await datos(supabase.from('produccion_ordenes').select('producto_id,unidades_plan,estado').gte('fecha', desde).lte('fecha', hasta).neq('estado', 'cancelada'))
        const nom = await prodNom()
        const por = new Map<string, { producto: string; jornadas: number; unidades: number; paradas: number; merma: number[]; uhp: number[]; consumo: number[]; plan: number }>()
        for (const r of regs) { const v = por.get(r.producto_id) || { producto: r.producto, jornadas: 0, unidades: 0, paradas: 0, merma: [], uhp: [], consumo: [], plan: 0 }
          v.jornadas++; v.unidades += r.unidades; v.paradas += r.paradas; v.merma.push(r.mermaPct); if (r.uHoraPersona != null) v.uhp.push(r.uHoraPersona); if (r.consumoPct != null) v.consumo.push(r.consumoPct); por.set(r.producto_id, v) }
        for (const o of ords as X[]) { const id = o.producto_id as string; const v = por.get(id) || { producto: nom.get(id) || '—', jornadas: 0, unidades: 0, paradas: 0, merma: [], uhp: [], consumo: [], plan: 0 }; v.plan += Number(o.unidades_plan); por.set(id, v) }
        extra.produccion = { productos: [...por.values()].map(v => ({ producto: v.producto, jornadas: v.jornadas, unidades: v.unidades, paradas: r2(v.paradas), uParada: v.paradas ? r2(v.unidades / v.paradas) : null, merma: promedio(v.merma), uhp: promedio(v.uhp), consumo: promedio(v.consumo), plan: v.plan })),
          planTotal: (ords as X[]).reduce((a, x) => a + Number(x.unidades_plan), 0), consumoProm: promedio(regs.map(r => r.consumoPct)) }
      } else {
        const [mats, movs] = await Promise.all([
          datos(supabase.from('v_materiales').select('id,nombre,tipo,unidad,stock,stock_minimo,bajo_minimo,proximo_vencimiento,activo').eq('activo', true)),
          datos(supabase.from('material_movimientos').select('material_id,tipo,cantidad,costo_unitario').gte('fecha', desde).lte('fecha', hasta))])
        const porMat = new Map<string, { consumo: number; merma: number; compra: number; costo: number }>()
        for (const m of movs as X[]) { const v = porMat.get(m.material_id as string) || { consumo: 0, merma: 0, compra: 0, costo: 0 }; const c = Number(m.cantidad)
          if (m.tipo === 'consumo') { v.consumo += -c; v.costo += -c * Number(m.costo_unitario || 0) } else if (m.tipo === 'merma') v.merma += -c; else if (m.tipo === 'compra') v.compra += c; porMat.set(m.material_id as string, v) }
        extra.materias = { materiales: (mats as X[]).map(m => ({ nombre: m.nombre, tipo: m.tipo, unidad: m.unidad, stock: Number(m.stock), minimo: Number(m.stock_minimo), bajo: !!m.bajo_minimo, vence: m.proximo_vencimiento, ...(porMat.get(m.id as string) || { consumo: 0, merma: 0, compra: 0, costo: 0 }) })),
          consumoProm: promedio(regs.map(r => r.consumoPct)), registros: regs.length }
      }
    }
    if (t === 'comercial') {
      const prev = mesesHasta(mes, 2)[0]
      const [v, vp, ped, dev] = await Promise.all([ventasDetalle(desde, hasta).catch(() => [] as LineaVenta[]), ventasDetalle(`${prev}-01`, finMes(prev)).catch(() => [] as LineaVenta[]),
        datos(supabase.from('v_pedidos').select('estado,cadena_nombre,sucursal_nombre,total').gte('fecha_pedido', desde).lte('fecha_pedido', hasta)),
        datos(supabase.from('devoluciones').select('cantidad,valor_unitario,sucursales(nombre)').gte('fecha', desde).lte('fecha', hasta))])
      const agrupar = (ls: LineaVenta[], k: (l: LineaVenta) => string) => { const m: Record<string, { venta: number; unidades: number; costo: number | null }> = {}
        for (const l of ls) { const g = m[k(l)] || { venta: 0, unidades: 0, costo: 0 }; g.venta += l.venta; g.unidades += l.unidades; g.costo = g.costo == null || l.costo == null ? null : g.costo + l.costo; m[k(l)] = g } return m }
      const devSuc: Record<string, number> = {}; for (const d of dev as X[]) { const n = (Array.isArray(d.sucursales) ? (d.sucursales[0] as X) : d.sucursales as X)?.nombre as string || '—'; devSuc[n] = (devSuc[n] || 0) + Number(d.cantidad) * Number(d.valor_unitario) }
      extra.comercial = { cadena: agrupar(v, l => l.cadena), cadenaPrev: agrupar(vp, l => l.cadena), sucursal: agrupar(v, l => `${l.cadena} · ${l.sucursal}`), producto: agrupar(v, l => l.producto), productoPrev: agrupar(vp, l => l.producto),
        pedidos: (ped as X[]).filter(p => p.estado !== 'cancelado').length, cancelados: (ped as X[]).filter(p => p.estado === 'cancelado').length, devSuc }
    }
    if (t === 'financiero') {
      const prev = mesesHasta(mes, 2)[0]
      const [mv, mvp, pre] = await Promise.all([movimientosCat(desde, hasta).catch(() => [] as MovCat[]), movimientosCat(`${prev}-01`, finMes(prev)).catch(() => [] as MovCat[]), presup()])
      const porCat = (ms: MovCat[]) => { const m: Record<string, { tipo: string; grupo: string; valor: number }> = {}; for (const x of ms) { const g = m[x.nombre] || { tipo: x.tipo, grupo: x.grupo, valor: 0 }; g.valor += x.valor; m[x.nombre] = g } return m }
      const pres: Record<string, { tipo: string; valor: number }> = {}; for (const p of pre as X[]) { const c = p.categorias_financieras as X; if (c) pres[c.nombre as string] = { tipo: c.tipo as string, valor: Number(p.valor) } }
      extra.financiero = { actual: porCat(mv), anterior: porCat(mvp), presupuesto: pres }
    }
    if (t === 'cobros_pagos') {
      const [fac, cxp, ch] = await Promise.all([
        datos(supabase.from('v_facturas').select('numero,cadena_nombre,fecha_vencimiento,saldo,estado,dias_vencida').in('estado', ['por_cobrar', 'parcial', 'vencida'])),
        datos(supabase.from('v_cuentas_pagar').select('concepto,acreedor_nombre,fecha_vencimiento,saldo,estado').in('estado', ['por_pagar', 'parcial', 'vencida'])),
        datos(supabase.from('cheques').select('numero,emisor,valor,estado,fecha_cobro').in('estado', ['anunciado', 'recibido', 'depositado']))])
      extra.cobros_pagos = { facturas: fac, cxp, cheques: ch }
    }
    if (t === 'personal') {
      const [roles, jor, trab] = await Promise.all([
        datos(supabase.from('roles_pago').select('trabajador_id,horas_trabajadas,horas_referencia,sueldo,horas_extra,liquido,aporte_patronal,costo_total,estado').eq('mes', desde)),
        datos(supabase.from('v_jornadas').select('trabajador_id,fecha,minutos').gte('fecha', desde).lte('fecha', hasta)),
        datos(supabase.from('trabajadores').select('id,nombre,cargo,activo,es_prueba'))])
      extra.personal = { roles, trabajadores: trab, jornadas: (jor as X[]).reduce((m: Record<string, { dias: number; min: number }>, j) => { const k = j.trabajador_id as string; const v = m[k] || { dias: 0, min: 0 }; v.dias++; v.min += Number(j.minutos); m[k] = v; return m }, {}) }
    }
    if (t === 'calidad') {
      const nom = await prodNom()
      const [dev, ctl, acc, blo] = await Promise.all([
        datos(supabase.from('devoluciones').select('producto_id,motivo,cantidad,valor_unitario').gte('fecha', desde).lte('fecha', hasta)),
        datos(supabase.from('controles_calidad').select('tipo,resultado').gte('fecha', desde).lte('fecha', hasta)),
        datos(supabase.from('acciones_correctivas').select('estado,origen,creado,cerrada_en,fecha_limite')),
        datos(supabase.from('producto_lotes').select('lote,estado,saldo').neq('estado', 'disponible').gt('saldo', 0))])
      const dv = (dev as X[]).map(d => ({ producto: nom.get(d.producto_id as string) || '—', motivo: d.motivo as string, cantidad: Number(d.cantidad), valor: Number(d.cantidad) * Number(d.valor_unitario) }))
      const accs = acc as X[]
      extra.calidad = { devoluciones: dv, controles: ctl, acciones: { abiertas: accs.filter(a => a.estado !== 'cerrada').length, vencidas: accs.filter(a => a.estado !== 'cerrada' && a.fecha_limite && (a.fecha_limite as string) < hasta).length,
        nuevas: accs.filter(a => (a.creado as string).slice(0, 7) === mes).length, cerradas: accs.filter(a => ((a.cerrada_en as string) || '').slice(0, 7) === mes).length }, bloqueados: (blo as X[]).length }
    }
    if (t === 'maquinaria') {
      const [maqs, mants, regs, ch] = await Promise.all([datos(supabase.from('maquinas').select('*')), datos(supabase.from('mantenimientos').select('*')),
        cargarRegistros(`${mesesHasta(mes, 24)[0]}-01`, hasta).catch(() => [] as RegMetrica[]), costoHoraLaboral(`${mesesHasta(mes, 3)[0]}-01`, hasta).catch(() => ({ valor: null, fuente: '' }))])
      extra.maquinaria = { costoHora: ch.valor, maquinas: (maqs as Maquina[]).map(m => {
        const ms = (mants as X[]).filter(x => x.maquina_id === m.id), ad = antesDespues(regs, m, ch.valor)
        const delMes = ms.filter(x => x.estado === 'realizado' && ((x.fecha_realizada as string) || '').slice(0, 7) === mes)
        return { nombre: m.nombre, estado: m.estado, inversion: Number(m.inversion), adquisicion: m.fecha_adquisicion, vida: m.vida_util_anios,
          mantMes: delMes.length, costoMes: r2(delMes.reduce((a, x) => a + Number(x.costo), 0)), paradaMes: r2(delMes.reduce((a, x) => a + Number(x.horas_parada || 0), 0)),
          correctivos12: ms.filter(x => x.tipo === 'correctivo' && x.estado === 'realizado' && ((x.fecha_realizada as string) || '') >= `${mesesHasta(mes, 12)[0]}-01`).length,
          costoTotal: r2(ms.filter(x => x.estado === 'realizado').reduce((a, x) => a + Number(x.costo), 0)),
          usos: regs.filter(r => r.fecha.slice(0, 7) === mes && r.maquinas.includes(m.id)).length,
          antes: ad?.a.uHP ?? null, despues: ad?.d.uHP ?? null, ahorroMes: ad?.ahorroMes ?? null, recuperacion: ad?.recuperacionMeses ?? null, suficiente: !!ad?.suficiente }
      }) }
    }
  }
  return { version: 1, mes, generado: new Date().toISOString(), umbral: { verde: pNum(par, 'estab_verde_pct', 5), amarillo: pNum(par, 'estab_amarillo_pct', 10) }, meses: serie, extra }
}

/* ------------------------------------------------------------------ */
/* Armado de cada informe                                              */
/* ------------------------------------------------------------------ */
const etiquetas = (d: Datos) => d.meses.map(m => mesCorto(m.mes))

export function armar(tipo: TipoInforme, d: Datos): Informe {
  const M = d.meses, act = M[M.length - 1], sec: Seccion[] = [], rec: string[] = [], falt: string[] = []
  const kv = (n: string, f: (m: ResumenMes) => number | null, fmt: Fmt, mejor: Kpi['mejor'], obj?: number | null) => kpiSerie(M, n, f, fmt, mejor, obj)
  const hayHist = M.slice(0, -1).some(m => m.jornadas || m.ventas || m.ingresos)
  if (!hayHist) falt.push('No hay meses anteriores con datos: las comparaciones históricas se completarán cuando haya más información.')

  if (tipo === 'gerencial') {
    const g = (d.extra.gerencial || {}) as Record<string, number>
    sec.push({ titulo: 'Resumen del mes', kpis: [
      kv('Ventas facturadas', m => m.ventas, 'dinero', 'alto', g.presIngresos || null), kv('Utilidad bruta', m => m.utilidadBruta, 'dinero', 'alto'), kv('Utilidad neta', m => m.utilidadNeta, 'dinero', 'alto'),
      kv('Cobros acreditados', m => m.cobros, 'dinero', 'alto'), kv('Egresos de la empresa', m => m.egresosEmpresa, 'dinero', 'bajo', g.presEgresos || null), kv('Flujo neto', m => m.flujoNeto, 'dinero', 'alto'),
      kv('Unidades producidas', m => m.unidades, 'num', 'alto'), kv('Merma promedio', m => m.mermaPct, 'pct', 'bajo'), kv('Pedidos recibidos', m => m.pedidos, 'num', 'alto'), kv('Devoluciones', m => m.devoluciones, 'dinero', 'bajo')] })
    sec.push({ titulo: 'Posición actual', tabla: { cab: ['Concepto', 'Valor'], num: [1], fmt: [null, 'dinero'], filas: [['Dinero disponible en cuentas (sin cheques por acreditar)', g.disponible], ['Por cobrar a clientes', g.porCobrar], ['  de eso, vencido', g.vencidoCobrar], ['Por pagar a proveedores y otros', g.porPagar]] } })
    sec.push({ titulo: 'Ventas, egresos y utilidad (últimos meses)', grafico: svgBarras(etiquetas(d), [{ nombre: 'Ventas', valores: M.map(m => m.ventas) }, { nombre: 'Egresos', valores: M.map(m => m.egresosEmpresa) }, { nombre: 'Utilidad neta', valores: M.map(m => m.utilidadNeta) }]) })
    if (act.costoVentas == null && act.ventas > 0) falt.push('Hay ventas de productos sin costo registrado: la utilidad no se puede calcular por completo (revise Costos o Recetas).')
    if (!act.ventas) falt.push('No hay facturas emitidas en el mes.')
    if (g.vencidoCobrar > 0) rec.push(`Hay ${fmtValor(g.vencidoCobrar, 'dinero')} de facturas vencidas: priorice la gestión de cobro.`)
    if (g.porPagar > g.disponible + g.porCobrar * 0.5) rec.push('Lo que se debe pagar supera el dinero disponible más la mitad de lo por cobrar: revise el flujo de efectivo antes de nuevos gastos.')
    if (act.utilidadNeta != null && act.utilidadNeta < 0) rec.push('El mes cerró con utilidad neta negativa: revise precios, descuentos y gastos operativos en Rentabilidad.')
    if (g.presEgresos && act.egresosEmpresa > g.presEgresos) rec.push(`Los egresos superaron el presupuesto en ${fmtValor(act.egresosEmpresa - g.presEgresos, 'dinero')}.`)
    if (!g.presIngresos && !g.presEgresos) falt.push('No hay presupuesto cargado para este mes: no se puede comparar con objetivos.')
  }

  if (tipo === 'produccion') {
    const p = (d.extra.produccion || { productos: [], planTotal: 0, consumoProm: null }) as { productos: X[]; planTotal: number; consumoProm: number | null }
    sec.push({ titulo: 'Indicadores de producción', kpis: [kv('Unidades producidas', m => m.unidades, 'num', 'alto', p.planTotal || null), kv('Kilos producidos', m => m.kg, 'dec', 'alto'), kv('Paradas', m => m.paradas, 'dec', 'neutro'),
      kv('Jornadas registradas', m => m.jornadas, 'num', 'neutro'), kv('Merma promedio', m => m.mermaPct, 'pct', 'bajo'), kv('Unidades por hora-persona', m => m.uHoraPersona, 'dec', 'alto'), kv('Valor de producción a costo', m => m.valorProduccionCosto, 'dinero', 'neutro')] })
    sec.push({ titulo: 'Detalle por producto', tabla: { cab: ['Producto', 'Jornadas', 'Planificado', 'Producido', 'Cumplimiento', 'U/parada', 'Merma', 'U/hora-persona', 'Consumo vs receta'], num: [1, 2, 3, 4, 5, 6, 7, 8], fmt: [null, 'num', 'num', 'num', 'pct', 'dec', 'pct', 'dec', 'pct'],
      filas: p.productos.map(x => [x.producto as string, x.jornadas as number, (x.plan as number) || null, x.unidades as number, x.plan ? (x.unidades as number) / (x.plan as number) * 100 : null, x.uParada as number, x.merma as number, x.uhp as number, x.consumo as number]) } })
    sec.push({ titulo: 'Unidades producidas y merma por mes', grafico: svgBarras(etiquetas(d), [{ nombre: 'Unidades', valores: M.map(m => m.unidades) }]) + svgLineas(etiquetas(d), [{ nombre: 'Merma %', valores: M.map(m => m.mermaPct) }], 160) })
    if (!act.jornadas) falt.push('No hay registros de producción aprobados en el mes.')
    if (p.planTotal && act.unidades < p.planTotal * 0.9) rec.push(`Se produjo el ${fmtValor(act.unidades / p.planTotal * 100, 'pct')} de lo planificado: revise causas (materia prima, personal, máquinas).`)
    const altaMerma = p.productos.filter(x => (x.merma as number) > (M[M.length - 2]?.mermaPct ?? 100) + 2)
    if (altaMerma.length) rec.push(`Merma más alta que el mes anterior en: ${altaMerma.map(x => x.producto).join(', ')}.`)
    if (p.consumoProm != null && p.consumoProm > 3) rec.push(`Se consumió en promedio ${fmtValor(p.consumoProm, 'pct')} más materia prima que la receta: revise pesajes y receta vigente.`)
    if (act.uHoraPersona == null && act.jornadas) falt.push('Faltan horas de inicio y fin en los registros: no se puede medir productividad por persona.')
  }

  if (tipo === 'materias') {
    const m = (d.extra.materias || { materiales: [], consumoProm: null, registros: 0 }) as { materiales: X[]; consumoProm: number | null; registros: number }
    const bajos = m.materiales.filter(x => x.bajo)
    sec.push({ titulo: 'Resumen', kpis: [{ nombre: 'Materiales activos', valor: m.materiales.length, anterior: null, promedio: null, fmt: 'num', mejor: 'neutro' }, { nombre: 'Bajo el mínimo', valor: bajos.length, anterior: null, promedio: null, fmt: 'num', mejor: 'bajo' },
      { nombre: 'Costo de materia prima consumida', valor: r2(m.materiales.reduce((a, x) => a + Number(x.costo), 0)), anterior: null, promedio: null, fmt: 'dinero', mejor: 'neutro' }, kv('Compras recibidas', x => x.compras, 'dinero', 'neutro'),
      { nombre: 'Consumo real vs receta', valor: m.consumoProm, anterior: null, promedio: null, fmt: 'pct', mejor: 'bajo' }] })
    sec.push({ titulo: 'Consumo y existencias', tabla: { cab: ['Material', 'Unidad', 'Consumo', 'Merma', 'Compras', 'Costo consumo', 'Stock', 'Mínimo', 'Vence'], num: [2, 3, 4, 5, 6, 7], fmt: [null, null, 'dec', 'dec', 'dec', 'dinero', 'dec', 'dec', null],
      filas: m.materiales.filter(x => Number(x.consumo) || Number(x.compra) || Number(x.stock) || x.bajo).sort((a, b) => Number(b.costo) - Number(a.costo)).map(x => [x.nombre as string, x.unidad as string, x.consumo as number, x.merma as number, x.compra as number, x.costo as number, x.stock as number, x.minimo as number, (x.vence as string) || '']) } })
    if (bajos.length) rec.push(`Reponer: ${bajos.slice(0, 8).map(x => x.nombre).join(', ')}${bajos.length > 8 ? '…' : ''} (están bajo el mínimo).`)
    const vence = m.materiales.filter(x => x.vence && (x.vence as string) <= sumarDias(finMes(d.mes), 30))
    if (vence.length) rec.push(`Usar primero (vencen pronto): ${vence.slice(0, 6).map(x => x.nombre).join(', ')}.`)
    if (m.consumoProm != null && m.consumoProm > 3) rec.push('El consumo real supera la receta: revise pesajes, desperdicio o actualice la receta.')
    if (!m.registros) falt.push('No hay producción aprobada en el mes: no se puede comparar consumo real con la receta.')
  }

  if (tipo === 'comercial') {
    type G = Record<string, { venta: number; unidades: number; costo: number | null }>
    const c = (d.extra.comercial || { cadena: {}, cadenaPrev: {}, sucursal: {}, producto: {}, productoPrev: {}, pedidos: 0, cancelados: 0, devSuc: {} }) as { cadena: G; cadenaPrev: G; sucursal: G; producto: G; productoPrev: G; pedidos: number; cancelados: number; devSuc: Record<string, number> }
    sec.push({ titulo: 'Indicadores comerciales', kpis: [kv('Ventas facturadas', m => m.ventas, 'dinero', 'alto'), kv('Pedidos recibidos', m => m.pedidos, 'num', 'alto'), kv('Entregas realizadas', m => m.entregas, 'num', 'alto'), kv('Visitas de percha', m => m.visitas, 'num', 'alto'), kv('Devoluciones (valor)', m => m.devoluciones, 'dinero', 'bajo')] })
    const filasG = (g: G, prev?: G) => Object.entries(g).sort((a, b) => b[1].venta - a[1].venta).map(([k, v]) => [k, v.unidades, r2(v.venta), prev ? (prev[k]?.venta ?? null) : null, prev ? variacion(v.venta, prev[k]?.venta ?? null) : null, v.costo != null ? r2(v.venta - v.costo) : null] as (string | number | null)[])
    sec.push({ titulo: 'Ventas por supermercado', tabla: { cab: ['Cadena', 'Unidades', 'Venta', 'Mes anterior', 'Variación', 'Margen bruto'], num: [1, 2, 3, 4, 5], fmt: [null, 'num', 'dinero', 'dinero', 'pct', 'dinero'], filas: filasG(c.cadena, c.cadenaPrev) } })
    sec.push({ titulo: 'Ventas por producto', tabla: { cab: ['Producto', 'Unidades', 'Venta', 'Mes anterior', 'Variación', 'Margen bruto'], num: [1, 2, 3, 4, 5], fmt: [null, 'num', 'dinero', 'dinero', 'pct', 'dinero'], filas: filasG(c.producto, c.productoPrev) } })
    sec.push({ titulo: 'Ventas y devoluciones por sucursal', tabla: { cab: ['Sucursal', 'Venta', 'Devoluciones', '% devuelto'], num: [1, 2, 3], fmt: [null, 'dinero', 'dinero', 'pct'],
      filas: Object.entries(c.sucursal).sort((a, b) => b[1].venta - a[1].venta).map(([k, v]) => { const dv = Object.entries(c.devSuc).find(([s]) => k.endsWith(s))?.[1] || 0; return [k, r2(v.venta), r2(dv), v.venta ? dv / v.venta * 100 : null] }) } })
    sec.push({ titulo: 'Ventas por mes', grafico: svgBarras(etiquetas(d), [{ nombre: 'Ventas', valores: M.map(m => m.ventas) }]) })
    if (!Object.keys(c.cadena).length) falt.push('No hay ventas facturadas en el mes.')
    const caen = Object.entries(c.producto).filter(([k, v]) => (variacion(v.venta, c.productoPrev[k]?.venta ?? null) ?? 0) < -20)
    if (caen.length) rec.push(`Bajaron más de 20 % las ventas de: ${caen.map(([k]) => k).join(', ')}. Revise exhibición, perchado y rotación.`)
    const devAlta = Object.entries(c.sucursal).filter(([k, v]) => { const dv = Object.entries(c.devSuc).find(([s]) => k.endsWith(s))?.[1] || 0; return v.venta && dv / v.venta > 0.05 })
    if (devAlta.length) rec.push(`Devoluciones mayores al 5 % de la venta en: ${devAlta.map(([k]) => k).join(', ')}. Ajuste cantidades sugeridas y frecuencia de visita.`)
    if (c.cancelados) rec.push(`Se cancelaron ${c.cancelados} pedido(s) en el mes.`)
  }

  if (tipo === 'financiero') {
    type C = Record<string, { tipo: string; grupo: string; valor: number }>
    const f = (d.extra.financiero || { actual: {}, anterior: {}, presupuesto: {} }) as { actual: C; anterior: C; presupuesto: Record<string, { tipo: string; valor: number }> }
    sec.push({ titulo: 'Estado de resultados del mes', kpis: [kv('Ventas', m => m.ventas, 'dinero', 'alto'), kv('Costo de ventas', m => m.costoVentas, 'dinero', 'bajo'), kv('Utilidad bruta', m => m.utilidadBruta, 'dinero', 'alto'),
      kv('Gastos operativos', m => m.gastosOperativos, 'dinero', 'bajo'), kv('Devoluciones', m => m.devoluciones, 'dinero', 'bajo'), kv('Utilidad neta', m => m.utilidadNeta, 'dinero', 'alto'),
      kv('Ingresos de caja', m => m.ingresos, 'dinero', 'alto'), kv('Egresos de la empresa', m => m.egresosEmpresa, 'dinero', 'bajo'), kv('Gastos personales de la propietaria', m => m.egresosPersonales, 'dinero', 'bajo'), kv('Flujo neto', m => m.flujoNeto, 'dinero', 'alto')] })
    const cats = [...new Set([...Object.keys(f.actual), ...Object.keys(f.presupuesto)])]
    const fila = (k: string) => { const a = f.actual[k]?.valor || 0, p = f.presupuesto[k]?.valor ?? null; return [k, p, r2(a), p != null ? r2(p - a) : null, f.anterior[k]?.valor ?? null, variacion(a, f.anterior[k]?.valor ?? null)] as (string | number | null)[] }
    const tipoDe = (k: string) => f.actual[k]?.tipo || f.presupuesto[k]?.tipo
    sec.push({ titulo: 'Ingresos por categoría', tabla: { cab: ['Categoría', 'Presupuesto', 'Real', 'Diferencia', 'Mes anterior', 'Variación'], num: [1, 2, 3, 4, 5], fmt: [null, 'dinero', 'dinero', 'dinero', 'dinero', 'pct'], filas: cats.filter(k => tipoDe(k) === 'ingreso').map(fila) } })
    sec.push({ titulo: 'Egresos por categoría', tabla: { cab: ['Categoría', 'Presupuesto', 'Real', 'Disponible', 'Mes anterior', 'Variación'], num: [1, 2, 3, 4, 5], fmt: [null, 'dinero', 'dinero', 'dinero', 'dinero', 'pct'], filas: cats.filter(k => tipoDe(k) === 'egreso').sort((a, b) => (f.actual[b]?.valor || 0) - (f.actual[a]?.valor || 0)).map(fila) } })
    sec.push({ titulo: 'Ingresos y egresos por mes', grafico: svgBarras(etiquetas(d), [{ nombre: 'Ingresos', valores: M.map(m => m.ingresos) }, { nombre: 'Egresos empresa', valores: M.map(m => m.egresosEmpresa) }, { nombre: 'Personales', valores: M.map(m => m.egresosPersonales) }]) })
    const exc = cats.filter(k => tipoDe(k) === 'egreso' && f.presupuesto[k] && (f.actual[k]?.valor || 0) > f.presupuesto[k].valor)
    if (exc.length) rec.push(`Se pasaron del presupuesto: ${exc.join(', ')}.`)
    if (act.egresosPersonales > 0 && act.egresosPersonales > act.flujoNeto + act.egresosPersonales) rec.push('Los gastos personales de la propietaria superan lo que dejó el mes: conviene separarlos y respetar la remuneración fijada.')
    if (!Object.keys(f.presupuesto).length) falt.push('No hay presupuesto para este mes.')
    if (!Object.keys(f.actual).length) falt.push('No hay ingresos ni egresos registrados en el mes.')
    if (act.costoVentas == null && act.ventas) falt.push('Faltan costos de algunos productos vendidos: la utilidad no es completa.')
  }

  if (tipo === 'cobros_pagos') {
    const c = (d.extra.cobros_pagos || { facturas: [], cxp: [], cheques: [] }) as { facturas: X[]; cxp: X[]; cheques: X[] }
    const tramo = (dias: number) => dias <= 0 ? 'Por vencer' : dias <= 30 ? '1 a 30 días' : dias <= 60 ? '31 a 60 días' : dias <= 90 ? '61 a 90 días' : 'Más de 90 días'
    const tramos = ['Por vencer', '1 a 30 días', '31 a 60 días', '61 a 90 días', 'Más de 90 días']
    const porT = (ls: X[], dias: (x: X) => number) => tramos.map(t => [t, r2(ls.filter(x => tramo(dias(x)) === t).reduce((a, x) => a + Number(x.saldo), 0))] as (string | number)[])
    const fin = finMes(d.mes), diasDesde = (f: string) => Math.round((new Date(`${fin}T12:00:00`).getTime() - new Date(`${f}T12:00:00`).getTime()) / 864e5)
    const totCxc = r2(c.facturas.reduce((a, x) => a + Number(x.saldo), 0)), totCxp = r2(c.cxp.reduce((a, x) => a + Number(x.saldo), 0)), totCh = r2(c.cheques.reduce((a, x) => a + Number(x.valor), 0))
    sec.push({ titulo: 'Resumen', kpis: [kv('Cobros acreditados en el mes', m => m.cobros, 'dinero', 'alto'), { nombre: 'Por cobrar (saldo actual)', valor: totCxc, anterior: null, promedio: null, fmt: 'dinero', mejor: 'bajo' },
      { nombre: 'Cheques sin acreditar (no son efectivo)', valor: totCh, anterior: null, promedio: null, fmt: 'dinero', mejor: 'neutro' }, { nombre: 'Por pagar (saldo actual)', valor: totCxp, anterior: null, promedio: null, fmt: 'dinero', mejor: 'bajo' }] })
    sec.push({ titulo: 'Antigüedad de cuentas por cobrar', tabla: { cab: ['Tramo', 'Saldo'], num: [1], fmt: [null, 'dinero'], filas: porT(c.facturas, x => Number(x.dias_vencida)) } })
    sec.push({ titulo: 'Facturas vencidas', tabla: { cab: ['Factura', 'Cliente', 'Vence', 'Días vencida', 'Saldo'], num: [3, 4], fmt: [null, null, null, 'num', 'dinero'], filas: c.facturas.filter(x => Number(x.dias_vencida) > 0).sort((a, b) => Number(b.dias_vencida) - Number(a.dias_vencida)).map(x => [x.numero as string, x.cadena_nombre as string, x.fecha_vencimiento as string, Number(x.dias_vencida), Number(x.saldo)]) } })
    sec.push({ titulo: 'Cuentas por pagar por vencimiento', tabla: { cab: ['Tramo', 'Saldo'], num: [1], fmt: [null, 'dinero'], filas: porT(c.cxp, x => diasDesde(x.fecha_vencimiento as string)) } })
    if (c.cheques.length) sec.push({ titulo: 'Cheques por acreditar', tabla: { cab: ['Cheque', 'Emisor', 'Estado', 'Fecha de cobro', 'Valor'], num: [4], fmt: [null, null, null, null, 'dinero'], filas: c.cheques.map(x => [x.numero as string, x.emisor as string, x.estado as string, (x.fecha_cobro as string) || '', Number(x.valor)]) } })
    const venc90 = c.facturas.filter(x => Number(x.dias_vencida) > 60)
    if (venc90.length) rec.push(`${venc90.length} factura(s) con más de 60 días vencidas: llame al cliente y confirme fecha de pago.`)
    if (totCxp > totCxc + 0.01 && totCxp > 0) rec.push('Se debe más de lo que se tiene por cobrar: negocie plazos con proveedores o acelere cobros.')
    if (!c.facturas.length && !c.cxp.length) falt.push('No hay facturas ni cuentas por pagar pendientes registradas.')
  }

  if (tipo === 'personal') {
    const p = (d.extra.personal || { roles: [], trabajadores: [], jornadas: {} }) as { roles: X[]; trabajadores: X[]; jornadas: Record<string, { dias: number; min: number }> }
    const nom = new Map(p.trabajadores.map(t => [t.id as string, t]))
    sec.push({ titulo: 'Indicadores de personal', kpis: [kv('Horas trabajadas', m => m.horasTrabajadas, 'dec', 'neutro'), kv('Costo de personal (roles)', m => m.costoPersonal, 'dinero', 'neutro'),
      kv('Costo por unidad producida', m => m.unidades && m.costoPersonal ? m.costoPersonal / m.unidades : null, 'dec', 'bajo'), kv('Unidades por hora-persona', m => m.uHoraPersona, 'dec', 'alto'),
      { nombre: 'Trabajadores activos', valor: p.trabajadores.filter(t => t.activo).length, anterior: null, promedio: null, fmt: 'num', mejor: 'neutro' }] })
    const ids = [...new Set([...p.roles.map(r => r.trabajador_id as string), ...Object.keys(p.jornadas)])]
    sec.push({ titulo: 'Detalle por trabajador', tabla: { cab: ['Trabajador', 'Cargo', 'Días marcados', 'Horas', 'Horas de referencia', 'Líquido a recibir', 'Costo total', 'Rol'], num: [2, 3, 4, 5, 6], fmt: [null, null, 'num', 'dec', 'dec', 'dinero', 'dinero', null],
      filas: ids.map(id => { const t = nom.get(id), r = p.roles.find(x => x.trabajador_id === id), j = p.jornadas[id]
        return [`${(t?.nombre as string) || '—'}${t?.es_prueba ? ' (prueba)' : ''}`, (t?.cargo as string) || '', j?.dias ?? 0, j ? r2(j.min / 60) : null, r ? Number(r.horas_referencia) : null, r ? Number(r.liquido) : null, r ? Number(r.costo_total) : null, (r?.estado as string) || 'sin rol'] }) } })
    sec.push({ titulo: 'Horas y costo por mes', grafico: svgBarras(etiquetas(d), [{ nombre: 'Horas', valores: M.map(m => m.horasTrabajadas) }]) + svgBarras(etiquetas(d), [{ nombre: 'Costo de personal', valores: M.map(m => m.costoPersonal) }], 160) })
    if (!p.roles.length) falt.push('No hay roles de pago aprobados para el mes.')
    if (!Object.keys(p.jornadas).length) falt.push('No hay marcaciones registradas en el mes.')
    const sin = ids.filter(id => !p.roles.some(r => r.trabajador_id === id) && p.jornadas[id])
    if (sin.length) rec.push(`${sin.length} trabajador(es) con marcaciones pero sin rol de pago: genérelo en Roles de pago.`)
  }

  if (tipo === 'calidad') {
    const c = (d.extra.calidad || { devoluciones: [], controles: [], acciones: { abiertas: 0, vencidas: 0, nuevas: 0, cerradas: 0 }, bloqueados: 0 }) as { devoluciones: { producto: string; motivo: string; cantidad: number; valor: number }[]; controles: X[]; acciones: Record<string, number>; bloqueados: number }
    const nc = c.controles.filter(x => x.resultado === 'no_conforme').length
    sec.push({ titulo: 'Indicadores', kpis: [kv('Unidades devueltas', m => m.unidadesDevueltas, 'num', 'bajo'), kv('Valor devuelto', m => m.devoluciones, 'dinero', 'bajo'), kv('% devuelto sobre ventas', m => m.ventas ? m.devoluciones / m.ventas * 100 : null, 'pct', 'bajo'),
      { nombre: 'Controles realizados', valor: c.controles.length, anterior: null, promedio: null, fmt: 'num', mejor: 'alto' }, { nombre: 'No conformes', valor: nc, anterior: null, promedio: null, fmt: 'num', mejor: 'bajo' },
      { nombre: 'Acciones correctivas abiertas', valor: c.acciones.abiertas, anterior: null, promedio: null, fmt: 'num', mejor: 'bajo' }, { nombre: 'Lotes bloqueados con saldo', valor: c.bloqueados, anterior: null, promedio: null, fmt: 'num', mejor: 'bajo' }] })
    const por = (k: 'producto' | 'motivo') => Object.entries(c.devoluciones.reduce((m: Record<string, { u: number; v: number }>, x) => { const g = m[x[k]] || { u: 0, v: 0 }; g.u += x.cantidad; g.v += x.valor; m[x[k]] = g; return m }, {})).sort((a, b) => b[1].v - a[1].v).map(([n, g]) => [n.replace(/_/g, ' '), g.u, r2(g.v)] as (string | number)[])
    sec.push({ titulo: 'Devoluciones por motivo', tabla: { cab: ['Motivo', 'Unidades', 'Valor'], num: [1, 2], fmt: [null, 'num', 'dinero'], filas: por('motivo') } })
    sec.push({ titulo: 'Devoluciones por producto', tabla: { cab: ['Producto', 'Unidades', 'Valor'], num: [1, 2], fmt: [null, 'num', 'dinero'], filas: por('producto') } })
    const tiposC = Object.entries(c.controles.reduce((m: Record<string, { t: number; nc: number }>, x) => { const g = m[x.tipo as string] || { t: 0, nc: 0 }; g.t++; if (x.resultado === 'no_conforme') g.nc++; m[x.tipo as string] = g; return m }, {}))
    sec.push({ titulo: 'Controles de calidad', tabla: { cab: ['Tipo de control', 'Realizados', 'No conformes'], num: [1, 2], fmt: [null, 'num', 'num'], filas: tiposC.map(([t, g]) => [t.replace(/_/g, ' '), g.t, g.nc]) },
      texto: `Acciones correctivas: ${c.acciones.nuevas} nuevas y ${c.acciones.cerradas} cerradas en el mes; ${c.acciones.abiertas} siguen abiertas${c.acciones.vencidas ? `, ${c.acciones.vencidas} con fecha límite vencida` : ''}.` })
    const vencidos = c.devoluciones.filter(x => x.motivo === 'vencido' || x.motivo === 'por_vencer').reduce((a, x) => a + x.cantidad, 0)
    if (vencidos) rec.push(`${vencidos} unidades devueltas por vencimiento: reduzca cantidades en sucursales de baja rotación y aplique rotación FEFO en percha.`)
    if (c.acciones.vencidas) rec.push(`Hay ${c.acciones.vencidas} acción(es) correctiva(s) con plazo vencido.`)
    if (!c.controles.length) falt.push('No se registraron controles de calidad en el mes.')
  }

  if (tipo === 'maquinaria') {
    const q = (d.extra.maquinaria || { maquinas: [], costoHora: null }) as { maquinas: X[]; costoHora: number | null }
    sec.push({ titulo: 'Máquinas', tabla: { cab: ['Máquina', 'Estado', 'Inversión', 'Usos en el mes', 'Mantenimientos del mes', 'Costo del mes', 'Horas de parada', 'Correctivos 12 meses', 'Costo acumulado'], num: [2, 3, 4, 5, 6, 7, 8], fmt: [null, null, 'dinero', 'num', 'num', 'dinero', 'dec', 'num', 'dinero'],
      filas: q.maquinas.map(m => [m.nombre as string, (m.estado as string).replace(/_/g, ' '), m.inversion as number, m.usos as number, m.mantMes as number, m.costoMes as number, m.paradaMes as number, m.correctivos12 as number, m.costoTotal as number]) } })
    sec.push({ titulo: 'Impacto y recuperación de la inversión', tabla: { cab: ['Máquina', 'U/hora-persona antes', 'Después', 'Ahorro mensual', 'Meses para recuperar', 'Datos'], num: [1, 2, 3, 4], fmt: [null, 'dec', 'dec', 'dinero', 'dec', null],
      filas: q.maquinas.filter(m => m.adquisicion).map(m => [m.nombre as string, m.antes as number, m.despues as number, m.ahorroMes as number, m.recuperacion as number, m.suficiente ? 'Suficientes' : 'Insuficientes (mín. 3 jornadas antes y después)']) },
      texto: q.costoHora ? `Costo de hora laboral usado: ${fmtValor(q.costoHora, 'dinero')}.` : 'No hay datos de sueldos para calcular el costo por hora: el ahorro no se puede estimar.' })
    for (const m of q.maquinas) {
      if ((m.correctivos12 as number) >= 3) rec.push(`${m.nombre}: ${m.correctivos12} mantenimientos correctivos en 12 meses. Programe preventivos o evalúe reemplazo.`)
      if (m.recuperacion != null && (m.recuperacion as number) > 0) rec.push(`${m.nombre}: con los datos reales, la inversión se recupera en unos ${fmtValor(m.recuperacion as number, 'dec')} meses.`)
    }
    if (!q.maquinas.length) falt.push('No hay máquinas registradas.')
    if (q.maquinas.some(m => m.adquisicion && !m.suficiente)) falt.push('Algunas máquinas no tienen suficientes jornadas antes y después de su compra para medir su impacto.')
  }

  if (!rec.length && !falt.length) rec.push('Los indicadores del mes no muestran alertas.')
  return { tipo, titulo: INFORMES[tipo], mes: d.mes, secciones: sec, recomendaciones: rec, faltantes: falt }
}

/* ------------------------------------------------------------------ */
/* HTML (pantalla y PDF)                                               */
/* ------------------------------------------------------------------ */
export function htmlInforme(inf: Informe, d: Datos, nota?: string | null) {
  const { verde, amarillo } = d.umbral
  let h = ''
  for (const s of inf.secciones) {
    h += `<section class="inf-sec"><h2>${esc(s.titulo)}</h2>`
    if (s.kpis) {
      h += `<table class="inf-kpi"><thead><tr><th>Indicador</th><th class="n">Este mes</th><th class="n">Mes anterior</th><th class="n">Promedio histórico</th><th class="n">Variación</th>${s.kpis.some(k => k.objetivo) ? '<th class="n">Objetivo</th>' : ''}<th>Estado</th></tr></thead><tbody>`
      for (const k of s.kpis) { const e = estadoKpi(k, verde, amarillo); const v = variacion(k.valor, k.anterior)
        h += `<tr><td>${esc(k.nombre)}</td><td class="n"><b>${fmtValor(k.valor, k.fmt)}</b></td><td class="n">${fmtValor(k.anterior, k.fmt)}</td><td class="n">${fmtValor(k.promedio, k.fmt)}</td><td class="n">${v == null ? '—' : (v > 0 ? '+' : '') + fmtValor(v, 'pct')}</td>${s.kpis.some(x => x.objetivo) ? `<td class="n">${k.objetivo ? fmtValor(k.objetivo, k.fmt) : ''}</td>` : ''}<td><span class="inf-est ${e.clase}">${e.txt}</span></td></tr>` }
      h += '</tbody></table>'
    }
    if (s.grafico) h += `<div class="inf-graf">${s.grafico}</div>`
    if (s.tabla) {
      const t = s.tabla
      if (!t.filas.length) h += '<p class="inf-nota">Sin datos para este período.</p>'
      else h += `<table class="inf-tab"><thead><tr>${t.cab.map((c, i) => `<th${t.num?.includes(i) ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.filas.map(f => `<tr>${f.map((v, i) => `<td${t.num?.includes(i) ? ' class="n"' : ''}>${typeof v === 'number' ? fmtValor(v, t.fmt?.[i] ?? 'num') : esc(v ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    }
    if (s.texto) h += `<p class="inf-nota">${esc(s.texto)}</p>`
    h += '</section>'
  }
  h += `<section class="inf-sec"><h2>Recomendaciones</h2><ul>${inf.recomendaciones.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`
  if (inf.faltantes.length) h += `<h3>Información insuficiente</h3><ul class="inf-falta">${inf.faltantes.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`
  if (nota) h += `<p class="inf-nota"><b>Nota:</b> ${esc(nota)}</p>`
  h += `<p class="inf-nota">Criterio de estabilidad: diferencia frente al promedio histórico de hasta ${verde} % = estable; hasta ${amarillo} % = seguimiento; más = desviación. Recomendaciones calculadas sólo con datos registrados en el sistema.</p></section>`
  return h
}

export const CSS_INFORME = `
.inf-sec{margin:0 0 18px;break-inside:avoid-page}.inf-sec h2{font-size:16px;color:#6B4A3A;border-bottom:2px solid #E8A598;padding-bottom:4px;margin:16px 0 8px}
.inf-sec h3{font-size:14px;color:#9a3b2b;margin:12px 0 4px}
.inf-kpi,.inf-tab{width:100%;border-collapse:collapse;font-size:13px}.inf-kpi th,.inf-tab th{background:#F6EEE6;color:#6B4A3A;text-align:left;padding:6px;font-size:12px}
.inf-kpi td,.inf-tab td{padding:5px 6px;border-bottom:1px solid #eee4da}.inf-kpi .n,.inf-tab .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.inf-est{display:inline-block;padding:1px 8px;border-radius:12px;font-size:12px;font-weight:700;background:#eee;color:#555}
.inf-est.ok{background:#DDF1E6;color:#2E7D4F}.inf-est.aviso{background:#FFF1B8;color:#7A5200}.inf-est.falta{background:#FBE3DE;color:#B23A2B}
.inf-graf{margin:8px 0}.inf-graf svg{max-width:680px;width:100%;height:auto;display:block}.inf-nota{color:#777;font-size:12px}.inf-falta li{color:#9a3b2b}`

/** Abre el informe listo para guardar como PDF (logo, colores, numeración de páginas) */
export function pdfInforme(inf: Informe, d: Datos, nota?: string | null, version?: string) {
  const w = window.open('', '_blank'); if (!w) return
  const logo = `${location.origin}/icon-192.png`
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(inf.titulo)} · ${esc(mayus(nombreMes(inf.mes)))}</title><style>
  @page{size:A4;margin:16mm 14mm 18mm;@bottom-right{content:"Página " counter(page) " de " counter(pages);font:10px system-ui;color:#888}@bottom-left{content:"Maboli · ${esc(inf.titulo)}";font:10px system-ui;color:#888}}
  body{font-family:system-ui,sans-serif;color:#3b2a20;font-size:13px;margin:0}
  header{display:flex;align-items:center;gap:14px;border-bottom:4px solid #6B4A3A;padding-bottom:10px;margin-bottom:12px}
  header img{width:54px;height:54px;border-radius:12px}header h1{margin:0;font-size:20px;color:#6B4A3A}header p{margin:2px 0 0;color:#8a7262;font-size:12px}
  .franja{height:6px;background:linear-gradient(90deg,#6B4A3A,#E8A598,#F6EEE6);margin-bottom:14px;border-radius:3px}
  ${CSS_INFORME}
  </style></head><body><header><img src="${logo}" alt=""><div><h1>${esc(inf.titulo)}</h1><p>Maboli · ${esc(mayus(nombreMes(inf.mes)))} · ${version ? 'Cierre guardado el ' + esc(version) : 'Generado el ' + new Date().toLocaleString('es-EC')}</p></div></header><div class="franja"></div>
  ${htmlInforme(inf, d, nota)}<script>window.onload=()=>setTimeout(()=>print(),300)</script></body></html>`)
  w.document.close()
}

/** Filas para Excel (CSV) */
export function filasCSV(inf: Informe, d: Datos) {
  const out: (string | number | null)[][] = [[inf.titulo], ['Mes', nombreMes(inf.mes)], []]
  for (const s of inf.secciones) {
    out.push([s.titulo])
    if (s.kpis) { out.push(['Indicador', 'Este mes', 'Mes anterior', 'Promedio histórico', 'Objetivo', 'Estado']); for (const k of s.kpis) out.push([k.nombre, k.valor, k.anterior, k.promedio, k.objetivo ?? null, estadoKpi(k, d.umbral.verde, d.umbral.amarillo).txt]) }
    if (s.tabla) { out.push(s.tabla.cab); for (const f of s.tabla.filas) out.push(f.map(v => typeof v === 'number' ? r2(v) : v)) }
    out.push([])
  }
  out.push(['Recomendaciones']); inf.recomendaciones.forEach(r => out.push([r])); inf.faltantes.forEach(r => out.push(['Información insuficiente', r]))
  return out
}
