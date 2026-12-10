import { supabase } from './supabase'
import { finMes, r2 } from './finanzas'
import { cargarRegistros, promedio, type RegMetrica } from './estabilidad'

export type LineaVenta = {
  fecha: string; factura: string; cadena_id: string; cadena: string; canal: string; sucursal_id: string | null; sucursal: string; producto_id: string | null
  producto: string; sabor_id: string | null; gramaje: number | null; unidades: number; venta: number; costo: number | null
}

/** Costo unitario de cada producto: el calculado por receta o, si no hay, el registrado a mano */
export async function costosUnitarios() {
  const [v, c] = await Promise.all([supabase.from('v_costos_productos').select('producto_id,costo_unitario'), supabase.from('producto_costos').select('producto_id,costo_fabricacion')])
  const m = new Map<string, number>()
  for (const x of c.data || []) if (Number(x.costo_fabricacion) > 0) m.set(x.producto_id, Number(x.costo_fabricacion))
  for (const x of v.data || []) if (x.costo_unitario != null && Number(x.costo_unitario) > 0) m.set(x.producto_id, Number(x.costo_unitario))
  return m
}

/** Ventas facturadas (precio real al que vende Maboli, sin IVA) por línea de producto */
export async function ventasDetalle(desde: string, hasta: string): Promise<LineaVenta[]> {
  const f = await supabase.from('facturas').select('id,numero,fecha_emision,cadena_id,sucursal_id,pedido_id,subtotal').eq('anulada', false).gte('fecha_emision', desde).lte('fecha_emision', hasta)
  const facs = f.data || []
  if (!facs.length) return []
  const pids = facs.map(x => x.pedido_id).filter(Boolean) as string[]
  const [it, ca, su, pr, cu] = await Promise.all([
    pids.length ? supabase.from('pedido_items').select('pedido_id,producto_id,despachado,precio_unitario,descuento_pct').in('pedido_id', pids) : Promise.resolve({ data: [] as { pedido_id: string; producto_id: string; despachado: number; precio_unitario: number; descuento_pct: number }[] }),
    supabase.from('cadenas').select('id,nombre,tipo'), supabase.from('sucursales').select('id,nombre'), supabase.from('productos').select('id,nombre_comercial,sabor_id,gramaje_g'), costosUnitarios()
  ])
  const cad = new Map((ca.data || []).map(x => [x.id, x])), suc = new Map((su.data || []).map(x => [x.id, x.nombre])), prod = new Map((pr.data || []).map(x => [x.id, x]))
  const items = (it.data || []) as { pedido_id: string; producto_id: string; despachado: number; precio_unitario: number; descuento_pct: number }[]
  const out: LineaVenta[] = []
  for (const x of facs) {
    const base = { fecha: x.fecha_emision, factura: x.numero, cadena_id: x.cadena_id, cadena: cad.get(x.cadena_id)?.nombre || '—', canal: cad.get(x.cadena_id)?.tipo || 'cadena', sucursal_id: x.sucursal_id, sucursal: x.sucursal_id ? suc.get(x.sucursal_id) || '—' : 'Sin sucursal' }
    const del = x.pedido_id ? items.filter(i => i.pedido_id === x.pedido_id && i.despachado > 0) : []
    if (!del.length) { out.push({ ...base, producto_id: null, producto: 'Sin detalle de producto', sabor_id: null, gramaje: null, unidades: 0, venta: Number(x.subtotal), costo: null }); continue }
    for (const i of del) { const p = prod.get(i.producto_id); const c = cu.get(i.producto_id)
      out.push({ ...base, producto_id: i.producto_id, producto: p?.nombre_comercial || '—', sabor_id: p?.sabor_id || null, gramaje: p?.gramaje_g || null, unidades: i.despachado,
        venta: i.despachado * Number(i.precio_unitario) * (1 - Number(i.descuento_pct) / 100), costo: c != null ? c * i.despachado : null }) }
  }
  return out
}

export type MovCat = { fecha: string; tipo: string; valor: number; nombre: string; grupo: string; personal: boolean }
/** Ingresos y egresos reales del período (sin transferencias ni pares reversados) */
export async function movimientosCat(desde: string, hasta: string): Promise<MovCat[]> {
  const [m, c] = await Promise.all([
    supabase.from('movimientos').select('fecha,tipo,valor,categoria_id,es_personal').gte('fecha', desde).lte('fecha', hasta).neq('tipo', 'transferencia').eq('reversado', false).is('reverso_de', null),
    supabase.from('categorias_financieras').select('id,nombre,grupo')
  ])
  const cats = new Map((c.data || []).map(x => [x.id, x]))
  return (m.data || []).map(x => { const k = cats.get(x.categoria_id); return { fecha: x.fecha, tipo: x.tipo, valor: Number(x.valor), nombre: k?.nombre || '—', grupo: k?.grupo || 'otro', personal: x.es_personal || k?.grupo === 'personal_propietaria' } })
}

/** Gastos que no son de producción (la receta ya incluye materia prima, empaque y mano de obra de planta) */
export const esGastoOperativo = (m: MovCat) => m.tipo === 'egreso' && !m.personal && !['produccion', 'personal'].includes(m.grupo) && m.nombre !== 'Distribución de utilidades' && m.nombre !== 'Maquinaria'

export type ResumenMes = {
  mes: string; ventas: number; costoVentas: number | null; utilidadBruta: number | null; gastosOperativos: number; devoluciones: number; utilidadNeta: number | null
  cobros: number; ingresos: number; egresosEmpresa: number; egresosPersonales: number; flujoNeto: number
  unidades: number; kg: number; paradas: number; valorProduccionCosto: number | null; mermaPct: number | null; uHoraPersona: number | null; jornadas: number
  compras: number; horasTrabajadas: number; costoPersonal: number; unidadesDevueltas: number; pedidos: number; entregas: number; visitas: number
}

/** Indicadores de varios meses con una sola carga de datos */
export async function metricasMensuales(meses: string[]): Promise<ResumenMes[]> {
  if (!meses.length) return []
  const desde = `${meses[0]}-01`, hasta = finMes(meses[meses.length - 1])
  const [ventas, movs, regs, cu, dev, cob, rec, jor, roles, ped, vis] = await Promise.all([
    ventasDetalle(desde, hasta).catch(() => [] as LineaVenta[]), movimientosCat(desde, hasta).catch(() => [] as MovCat[]), cargarRegistros(desde, hasta).catch(() => [] as RegMetrica[]), costosUnitarios(),
    supabase.from('devoluciones').select('fecha,cantidad,valor_unitario').gte('fecha', desde).lte('fecha', hasta),
    supabase.from('cobros').select('fecha_acreditado,valor').eq('estado', 'acreditado').gte('fecha_acreditado', desde).lte('fecha_acreditado', hasta),
    supabase.from('recepciones').select('fecha,total').gte('fecha', desde).lte('fecha', hasta),
    supabase.from('v_jornadas').select('fecha,minutos').gte('fecha', desde).lte('fecha', hasta),
    supabase.from('roles_pago').select('mes,costo_total').gte('mes', desde).lte('mes', hasta).neq('estado', 'borrador'),
    supabase.from('pedidos').select('fecha_pedido,estado,fecha_entrega').gte('fecha_pedido', desde).lte('fecha_pedido', hasta),
    supabase.from('visitas').select('fecha,estado').gte('fecha', desde).lte('fecha', hasta)
  ])
  return meses.map(mes => {
    const en = (f?: string | null) => !!f && f.startsWith(mes)
    const v = ventas.filter(x => en(x.fecha)), mv = movs.filter(x => en(x.fecha)), rg = regs.filter(x => en(x.fecha))
    const ventasMes = r2(v.reduce((a, x) => a + x.venta, 0))
    const sinCosto = v.some(x => x.costo == null)
    const costoVentas = sinCosto && v.length ? null : r2(v.reduce((a, x) => a + (x.costo || 0), 0))
    const devs = (dev.data || []).filter(x => en(x.fecha))
    const devValor = r2(devs.reduce((a, x) => a + x.cantidad * Number(x.valor_unitario || 0), 0))
    const gastosOp = r2(mv.filter(esGastoOperativo).reduce((a, x) => a + x.valor, 0))
    const ub = costoVentas != null ? r2(ventasMes - costoVentas) : null
    const ingresos = r2(mv.filter(x => x.tipo === 'ingreso').reduce((a, x) => a + x.valor, 0))
    const egE = r2(mv.filter(x => x.tipo === 'egreso' && !x.personal).reduce((a, x) => a + x.valor, 0)), egP = r2(mv.filter(x => x.tipo === 'egreso' && x.personal).reduce((a, x) => a + x.valor, 0))
    const valorProd = rg.every(x => cu.has(x.producto_id)) ? r2(rg.reduce((a, x) => a + x.unidades * (cu.get(x.producto_id) || 0), 0)) : null
    const hp = rg.reduce((a, x) => a + (x.horas ? x.horas * x.personas : 0), 0)
    return {
      mes, ventas: ventasMes, costoVentas, utilidadBruta: ub, gastosOperativos: gastosOp, devoluciones: devValor, utilidadNeta: ub != null ? r2(ub - gastosOp - devValor) : null,
      cobros: r2((cob.data || []).filter(x => en(x.fecha_acreditado)).reduce((a, x) => a + Number(x.valor), 0)), ingresos, egresosEmpresa: egE, egresosPersonales: egP, flujoNeto: r2(ingresos - egE - egP),
      unidades: rg.reduce((a, x) => a + x.unidades, 0), kg: r2(rg.reduce((a, x) => a + (x.kg || 0), 0)), paradas: rg.reduce((a, x) => a + x.paradas, 0), valorProduccionCosto: valorProd,
      mermaPct: rg.length ? promedio(rg.map(x => x.mermaPct)) : null, uHoraPersona: hp ? rg.filter(x => x.horas).reduce((a, x) => a + x.unidades, 0) / hp : null, jornadas: rg.length,
      compras: r2((rec.data || []).filter(x => en(x.fecha)).reduce((a, x) => a + Number(x.total), 0)), horasTrabajadas: r2((jor.data || []).filter(x => en(x.fecha)).reduce((a, x) => a + Number(x.minutos), 0) / 60),
      costoPersonal: r2((roles.data || []).filter(x => en(x.mes)).reduce((a, x) => a + Number(x.costo_total), 0)), unidadesDevueltas: devs.reduce((a, x) => a + x.cantidad, 0),
      pedidos: (ped.data || []).filter(x => en(x.fecha_pedido) && x.estado !== 'cancelado').length, entregas: (ped.data || []).filter(x => en(x.fecha_entrega) && ['entregado', 'facturado', 'cobrado'].includes(x.estado)).length,
      visitas: (vis.data || []).filter(x => en(x.fecha) && x.estado === 'finalizada').length
    }
  })
}

/** Lista de meses "AAAA-MM" terminando en `hasta` */
export function mesesHasta(hasta: string, n: number) {
  const [y, m] = hasta.split('-').map(Number); const out: string[] = []
  for (let i = n - 1; i >= 0; i--) { const d = new Date(y, m - 1 - i, 15); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
  return out
}
