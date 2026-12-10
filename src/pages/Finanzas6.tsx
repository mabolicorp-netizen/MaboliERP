import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errorTexto, dinero, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Vacio, cant } from '../components/ui'
import { sumarDias } from './Materiales'
import { cargarParametros, pNum } from '../lib/produccion'
import { type Categoria, cargarCategorias, cargarCuentas, descargarCSV, finMes, nombreMes, r2, suma } from '../lib/finanzas'
import { type LineaVenta, costosUnitarios, esGastoOperativo, mesesHasta, movimientosCat, ventasDetalle } from '../lib/metricas'
import { svgBarras, svgLineas } from '../lib/graficos'

type Msg = { t: 'ok' | 'error'; m: string } | null
const Svg = ({ html }: { html: string }) => <div className="grafico" dangerouslySetInnerHTML={{ __html: html }} />

/* ------------------------------------------------------------------ */
/* Presupuestos mensuales y anuales                                    */
/* ------------------------------------------------------------------ */
export function Presupuestos() {
  const { esAdmin } = useAuth()
  const H = hoy()
  const [mes, setMes] = useState(H.slice(0, 7))
  const [vista, setVista] = useState<'mes' | 'anio'>('mes')
  const [cats, setCats] = useState<Categoria[]>([])
  const [pres, setPres] = useState<{ mes: string; categoria_id: string; valor: number }[]>([])
  const [pagado, setPagado] = useState<Map<string, number>>(new Map())
  const [comp, setComp] = useState<Map<string, number>>(new Map())
  const [edit, setEdit] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<Msg>(null)
  const anio = mes.slice(0, 4)

  const cargar = useCallback(async () => {
    const desde = vista === 'mes' ? `${mes}-01` : `${anio}-01-01`, hasta = vista === 'mes' ? finMes(mes) : `${anio}-12-31`
    const [c, p, m, cp, pg] = await Promise.all([
      cargarCategorias(), supabase.from('presupuestos').select('mes,categoria_id,valor').gte('mes', desde).lte('mes', hasta),
      supabase.from('movimientos').select('categoria_id,valor,tipo').gte('fecha', desde).lte('fecha', hasta).neq('tipo', 'transferencia').eq('reversado', false).is('reverso_de', null),
      supabase.from('v_cuentas_pagar').select('categoria_id,saldo,por_aprobar,fecha_vencimiento').in('estado', ['por_pagar', 'parcial', 'vencida']).lte('fecha_vencimiento', hasta),
      supabase.from('roles_pago').select('liquido,aporte_personal,aporte_patronal').eq('estado', 'aprobado').gte('mes', desde).lte('mes', hasta)
    ])
    setCats(c); setPres((p.data || []).map(x => ({ ...x, mes: x.mes.slice(0, 7), valor: Number(x.valor) })))
    const pa = new Map<string, number>(); for (const x of m.data || []) pa.set(x.categoria_id, (pa.get(x.categoria_id) || 0) + Number(x.valor))
    const co = new Map<string, number>(); for (const x of cp.data || []) co.set(x.categoria_id, (co.get(x.categoria_id) || 0) + Number(x.saldo))
    const sueldos = c.find(x => x.nombre === 'Sueldos' && x.tipo === 'egreso')
    if (sueldos) co.set(sueldos.id, (co.get(sueldos.id) || 0) + suma(pg.data || [], x => x.liquido))
    setPagado(pa); setComp(co); setEdit({})
  }, [mes, anio, vista])
  useEffect(() => { cargar() }, [cargar])

  const presDe = (id: string) => suma(pres.filter(p => p.categoria_id === id), p => p.valor)
  const visibles = cats.filter(c => c.activo || presDe(c.id) > 0 || pagado.get(c.id))
  const filas = (tipo: 'ingreso' | 'egreso') => visibles.filter(c => c.tipo === tipo).map(c => {
    const p = presDe(c.id), pg = r2(pagado.get(c.id) || 0), cm = tipo === 'egreso' ? r2(comp.get(c.id) || 0) : 0
    return { c, p, pg, cm, disp: r2(p - pg - cm), pct: p ? (pg + cm) / p * 100 : null }
  })
  const eg = filas('egreso'), ing = filas('ingreso')
  const tot = { p: suma(eg, x => x.p), pg: suma(eg, x => x.pg), cm: suma(eg, x => x.cm), ip: suma(ing, x => x.p), ir: suma(ing, x => x.pg) }
  const excedidos = eg.filter(x => x.p > 0 && x.disp < 0)

  async function guardar() {
    const filas = Object.entries(edit).filter(([, v]) => v !== '').map(([categoria_id, v]) => ({ mes: `${mes}-01`, categoria_id, valor: Number(v) }))
    if (!filas.length) return
    const { error } = await supabase.from('presupuestos').upsert(filas, { onConflict: 'mes,categoria_id' })
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: 'Presupuesto guardado.' }); cargar()
  }
  async function copiarAnterior() {
    const ant = sumarDias(`${mes}-01`, -1).slice(0, 7)
    const { data } = await supabase.from('presupuestos').select('categoria_id,valor').eq('mes', `${ant}-01`)
    if (!data?.length) return setMsg({ t: 'error', m: `No hay presupuesto en ${nombreMes(ant)}.` })
    const { error } = await supabase.from('presupuestos').upsert(data.map(x => ({ mes: `${mes}-01`, categoria_id: x.categoria_id, valor: x.valor })), { onConflict: 'mes,categoria_id' })
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: `Se copió el presupuesto de ${nombreMes(ant)}.` }); cargar()
  }
  const puedeEditar = esAdmin && vista === 'mes'
  const tabla = (titulo: string, fs: typeof eg, esIng = false) => <section className="tarjeta tabla-env"><h2>{titulo}</h2>
    <table className="tabla apilable"><thead><tr><th>Categoría</th><th className="n">Presupuesto</th><th className="n">{esIng ? 'Real' : 'Pagado'}</th>{!esIng && <th className="n">Comprometido</th>}<th className="n">{esIng ? 'Diferencia' : 'Disponible'}</th><th style={{ width: 140 }}>Uso</th></tr></thead><tbody>
      {fs.map(x => <tr key={x.c.id}><td data-l="Categoría">{x.c.nombre}{x.c.fijo && <em className="chip">fijo</em>}</td>
        <td data-l="Presupuesto" className="n">{puedeEditar ? <input className="num" type="number" step="0.01" min="0" value={edit[x.c.id] ?? (x.p || '')} placeholder="0" onChange={e => setEdit({ ...edit, [x.c.id]: e.target.value })} aria-label={`Presupuesto ${x.c.nombre}`} /> : dinero(x.p)}</td>
        <td data-l={esIng ? 'Real' : 'Pagado'} className="n">{dinero(x.pg)}</td>{!esIng && <td data-l="Comprometido" className="n">{x.cm ? dinero(x.cm) : '—'}</td>}
        <td data-l={esIng ? 'Diferencia' : 'Disponible'} className={`n ${!esIng && x.disp < 0 && x.p ? 'alerta' : ''}`}>{x.p || x.pg ? dinero(esIng ? r2(x.pg - x.p) : x.disp) : '—'}</td>
        <td data-l="Uso">{x.pct != null && <div className="barra-avance"><i className={x.pct > 100 ? 'rojo' : x.pct > 85 ? 'ambar' : ''} style={{ width: `${Math.min(100, x.pct)}%` }} /></div>}{x.pct != null && <small className="detalle">{cant(x.pct, 0)} %</small>}</td></tr>)}
    </tbody></table></section>

  return (
    <>
      <div className="encabezado"><h1>Presupuestos</h1>
        <div className="fila">
          <div className="pestanas" style={{ margin: 0 }}><button className={vista === 'mes' ? 'sel' : ''} onClick={() => setVista('mes')}>Mensual</button><button className={vista === 'anio' ? 'sel' : ''} onClick={() => setVista('anio')}>Anual {anio}</button></div>
          <input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} aria-label="Mes" />
          {puedeEditar && <button className="btn-claro" onClick={copiarAnterior}>Copiar mes anterior</button>}
          {puedeEditar && <button className="btn" onClick={guardar} disabled={!Object.keys(edit).length}>Guardar</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {excedidos.length > 0 && <Aviso tipo="error">Se pasaron del presupuesto: {excedidos.map(x => x.c.nombre).join(', ')}.</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.p)}</b><span>gastos presupuestados</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.pg)}</b><span>pagado</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.cm)}</b><span>comprometido (por pagar y roles aprobados)</span></div>
        <div className={`kpi ${tot.p && tot.p - tot.pg - tot.cm < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(tot.p - tot.pg - tot.cm))}</b><span>disponible</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.ir)}</b><span>ingresos reales{tot.ip ? ` de ${dinero(tot.ip)} esperados` : ''}</span></div>
      </div>
      {tabla('Gastos', eg)}
      {tabla('Ingresos', ing, true)}
      <p className="nota">{vista === 'anio' ? 'La vista anual suma los presupuestos de cada mes; para editar, vuelve a la vista mensual.' : 'Comprometido = cuentas por pagar pendientes hasta fin de mes y roles aprobados sin pagar.'} Sólo la administradora cambia el presupuesto.</p>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Flujo de efectivo y proyección de liquidez                          */
/* ------------------------------------------------------------------ */
type Evento = { fecha: string; valor: number; tipo: 'entrada' | 'salida'; concepto: string; vencido?: boolean; cheque?: boolean }
const ESCENARIO = {
  conservador: { cobro: 0.8, demora: 15, gasto: 1.1, vencidos: false, nombre: 'Conservador' },
  esperado: { cobro: 0.95, demora: 5, gasto: 1, vencidos: true, nombre: 'Esperado' },
  optimista: { cobro: 1, demora: 0, gasto: 1, vencidos: true, nombre: 'Optimista' }
} as const
type Esc = keyof typeof ESCENARIO

export function FlujoEfectivo() {
  const H = hoy()
  const [ev, setEv] = useState<Evento[]>([])
  const [k, setK] = useState({ saldo: 0, reservado: 0, fondoSueldos: 0, porCobrar: 0, porPagar: 0, inventarioCosto: 0, fijosMes: 0, varPct: null as number | null, ventasMes: 0, sueldosMes: 0, diasLiq: 30, ahorroPct: 10, reinvPct: 10 })
  const [esc, setEsc] = useState<Esc>('esperado')
  const [cargando, setCargando] = useState(true)

  useEffect(() => { (async () => {
    const hace3 = `${mesesHasta(H.slice(0, 7), 4)[0]}-01`, finAnt = sumarDias(H.slice(0, 8) + '01', -1)
    const [cu, f, fa, ch, cp, rp, tr, su, par, movs, ventas, st, cus] = await Promise.all([
      cargarCuentas(true), supabase.from('v_fondos').select('nombre,reservado'),
      supabase.from('v_facturas').select('numero,cadena_nombre,saldo,en_transito,fecha_vencimiento,estado').in('estado', ['por_cobrar', 'parcial', 'vencida']),
      supabase.from('cheques').select('numero,emisor,valor,fecha_cobro,estado').in('estado', ['anunciado', 'recibido', 'depositado']),
      supabase.from('v_cuentas_pagar').select('acreedor_nombre,concepto,saldo,fecha_vencimiento').in('estado', ['por_pagar', 'parcial', 'vencida']),
      supabase.from('roles_pago').select('liquido,aporte_personal,aporte_patronal').eq('estado', 'aprobado'),
      supabase.from('trabajadores').select('id').eq('activo', true), supabase.from('trabajador_sueldos').select('trabajador_id,sueldo_mensual,vigente_desde').order('vigente_desde'),
      cargarParametros(), movimientosCat(hace3, finAnt), ventasDetalle(hace3, finAnt), supabase.from('v_stock_productos').select('producto_id,fisico'), costosUnitarios()
    ])
    const saldo = suma(cu, c => c.saldo), fondos = f.data || []
    const sueldosMes = (tr.data || []).reduce((a, w) => a + Number([...(su.data || [])].reverse().find(x => x.trabajador_id === w.id)?.sueldo_mensual || 0), 0)
    const pp = pNum(par, 'aporte_personal_pct', 9.45), pt = pNum(par, 'aporte_patronal_pct', 11.15), prop = pNum(par, 'remuneracion_propietaria', 0), diaProp = pNum(par, 'dia_pago_propietaria', 30)
    const e: Evento[] = []
    for (const x of fa.data || []) { const v = Number(x.saldo) - Number(x.en_transito); if (v > 0) e.push({ fecha: x.fecha_vencimiento, valor: v, tipo: 'entrada', concepto: `Factura ${x.numero} · ${x.cadena_nombre}`, vencido: x.fecha_vencimiento < H }) }
    for (const x of ch.data || []) e.push({ fecha: x.fecha_cobro && x.fecha_cobro > H ? sumarDias(x.fecha_cobro, 2) : sumarDias(H, 2), valor: Number(x.valor), tipo: 'entrada', concepto: `Cheque ${x.numero} · ${x.emisor}`, cheque: true })
    for (const x of cp.data || []) e.push({ fecha: x.fecha_vencimiento < H ? H : x.fecha_vencimiento, valor: Number(x.saldo), tipo: 'salida', concepto: `${x.acreedor_nombre} · ${x.concepto}`, vencido: x.fecha_vencimiento < H })
    const rolesPend = suma(rp.data || [], x => x.liquido); if (rolesPend) e.push({ fecha: H, valor: rolesPend, tipo: 'salida', concepto: 'Roles aprobados sin pagar' })
    // Gastos fijos promedio de los últimos 3 meses (sin sueldos, IESS ni propietaria, que se proyectan aparte)
    const fijosOtros = r2(movs.filter(m => esGastoOperativo(m) && !['Remuneración de la propietaria', 'Distribución de utilidades'].includes(m.nombre)).reduce((a, m) => a + m.valor, 0) / 3)
    const varProd = movs.filter(m => m.tipo === 'egreso' && m.grupo === 'produccion').reduce((a, m) => a + m.valor, 0)
    const ventas3 = ventas.reduce((a, v) => a + v.venta, 0)
    for (let i = 0; i < 4; i++) {
      const base = new Date(Number(H.slice(0, 4)), Number(H.slice(5, 7)) - 1 + i, 1)
      const mes = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`, fin = finMes(mes)
      if (sueldosMes && fin >= H) e.push({ fecha: fin, valor: r2(sueldosMes * (1 - pp / 100)), tipo: 'salida', concepto: `Sueldos ${nombreMes(mes)} (estimado)` })
      const iess = `${mes}-15`; if (sueldosMes && iess >= H) e.push({ fecha: iess, valor: r2(sueldosMes * (pp + pt) / 100), tipo: 'salida', concepto: `Planilla IESS (estimado)` })
      const dp = `${mes}-${String(Math.min(diaProp, Number(fin.slice(8)))).padStart(2, '0')}`; if (prop && dp >= H) e.push({ fecha: dp, valor: prop, tipo: 'salida', concepto: 'Remuneración de la propietaria' })
      if (fijosOtros && i > 0) e.push({ fecha: `${mes}-05`, valor: fijosOtros, tipo: 'salida', concepto: `Gastos fijos ${nombreMes(mes)} (promedio 3 meses)` })
    }
    const stock = (st.data || []) as { producto_id: string; fisico: number }[]
    setEv(e.sort((a, b) => a.fecha.localeCompare(b.fecha)))
    setK({
      saldo, reservado: suma(fondos, x => x.reservado), fondoSueldos: Number(fondos.find(x => x.nombre === 'Sueldos del personal')?.reservado || 0),
      porCobrar: suma(fa.data || [], x => x.saldo), porPagar: suma(cp.data || [], x => x.saldo), inventarioCosto: r2(stock.reduce((a, x) => a + (x.fisico || 0) * (cus.get(x.producto_id) || 0), 0)),
      fijosMes: r2(fijosOtros + sueldosMes * (1 + pt / 100) + prop), varPct: ventas3 ? varProd / ventas3 : null, ventasMes: r2(ventas3 / 3), sueldosMes: r2(sueldosMes),
      diasLiq: pNum(par, 'dias_liquidez_minima', 30), ahorroPct: pNum(par, 'ahorro_pct', 10), reinvPct: pNum(par, 'reinversion_pct', 10)
    })
    setCargando(false)
  })() }, [H])

  // Saldo proyectado día por día según el escenario
  const proy = useMemo(() => {
    const r: Record<Esc, number[]> = { conservador: [], esperado: [], optimista: [] }
    for (const e of Object.keys(ESCENARIO) as Esc[]) {
      const s = ESCENARIO[e]; let saldo = k.saldo
      const movs = ev.map(x => {
        if (x.tipo === 'salida') return { fecha: x.fecha, v: -x.valor * s.gasto }
        if (x.vencido && !s.vencidos) return null
        const f = x.vencido ? sumarDias(H, s.demora || 7) : x.cheque ? x.fecha : sumarDias(x.fecha, s.demora)
        return { fecha: f, v: x.valor * (x.cheque ? 1 : s.cobro) }
      }).filter(Boolean) as { fecha: string; v: number }[]
      for (let d = 0; d <= 90; d++) { const dia = sumarDias(H, d); for (const m of movs) if (m.fecha === dia || (d === 0 && m.fecha < H)) saldo += m.v; r[e].push(r2(saldo)) }
    }
    return r
  }, [ev, k.saldo, H])
  const HORIZ = [7, 15, 30, 60, 90]
  const sel = proy[esc]
  const minimo = sel.length ? Math.min(...sel) : 0, diaMin = sel.indexOf(minimo)
  const entradas = (d: number) => suma(ev.filter(x => x.tipo === 'entrada' && x.fecha <= sumarDias(H, d) && (!x.vencido || ESCENARIO[esc].vencidos)), x => x.valor * (x.cheque ? 1 : ESCENARIO[esc].cobro))
  const salidas = (d: number) => suma(ev.filter(x => x.tipo === 'salida' && x.fecha <= sumarDias(H, d)), x => x.valor * ESCENARIO[esc].gasto)
  // Indicadores de planificación
  const margenContrib = k.varPct != null ? 1 - k.varPct : null
  const equilibrio = margenContrib && margenContrib > 0 ? r2(k.fijosMes / margenContrib) : null
  const capitalTrabajo = r2(k.saldo + k.porCobrar + k.inventarioCosto - k.porPagar)
  const capitalRequerido = r2(k.fijosMes / 30 * k.diasLiq)
  const cobrosNecesarios = r2(Math.max(0, salidas(30) - k.saldo))
  const capacidadInversion = r2(Math.max(0, k.saldo - k.reservado + entradas(30) - salidas(30) - capitalRequerido))
  const cobertura = k.sueldosMes ? Math.min(999, (k.fondoSueldos + Math.max(0, k.saldo - k.reservado)) / k.sueldosMes * 100) : null

  if (cargando) return <p>Calculando…</p>
  return (
    <>
      <div className="encabezado"><h1>Flujo de efectivo</h1>
        <div className="pestanas" style={{ margin: 0 }}>{(Object.keys(ESCENARIO) as Esc[]).map(e => <button key={e} className={esc === e ? 'sel' : ''} onClick={() => setEsc(e)}>{ESCENARIO[e].nombre}</button>)}</div></div>
      {minimo < 0 ? <Aviso tipo="error">Riesgo de falta de liquidez: en el escenario {ESCENARIO[esc].nombre.toLowerCase()} el dinero se acaba alrededor del {sumarDias(H, diaMin).split('-').reverse().join('/')} (llega a {dinero(minimo)}). Revisa cobros pendientes y pagos que se puedan mover.</Aviso>
        : minimo < capitalRequerido ? <Aviso>El saldo baja a {dinero(minimo)}, por debajo de los {k.diasLiq} días de gastos fijos recomendados ({dinero(capitalRequerido)}).</Aviso> : <Aviso tipo="ok">Con este escenario hay liquidez para los próximos 90 días.</Aviso>}
      <div className="kpis">
        {HORIZ.map(d => <div key={d} className={`kpi ${sel[d] < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 22 }}>{dinero(sel[d])}</b><span>en {d} días · entra {dinero(entradas(d))} · sale {dinero(salidas(d))}</span></div>)}
      </div>
      <section className="tarjeta"><h2>Saldo proyectado (90 días)</h2>
        <Svg html={svgLineas(sel.map((_, i) => i % 15 === 0 ? `+${i}d` : ''), (Object.keys(ESCENARIO) as Esc[]).map(e => ({ nombre: ESCENARIO[e].nombre, valores: proy[e] })))} />
        <p className="nota">Conservador: cobra el 80 % con 15 días de demora, no cuenta facturas vencidas y gastos +10 %. Esperado: 95 % con 5 días de demora. Optimista: todo a tiempo. Los cheques suman al acreditarse (2 días después de poder depositarse).</p>
      </section>
      <section className="tarjeta"><h2>Planificación financiera</h2>
        <div className="resumen">
          <div><span>Gastos fijos al mes</span>{dinero(k.fijosMes)}</div>
          <div><span>Costo variable (materia prima y empaque)</span>{k.varPct != null ? `${cant(k.varPct * 100, 1)} % de las ventas` : 'Faltan ventas facturadas'}</div>
          <div><span>Punto de equilibrio (ventas mínimas al mes)</span><b>{equilibrio != null ? dinero(equilibrio) : '—'}</b>{equilibrio != null && k.ventasMes ? <small className={k.ventasMes < equilibrio ? 'alerta' : ''}> · vendes {dinero(k.ventasMes)} en promedio</small> : null}</div>
          <div><span>Cobros necesarios en 30 días</span>{dinero(cobrosNecesarios)}</div>
          <div><span>Capital de trabajo</span>{dinero(capitalTrabajo)}<small className="detalle"> (caja + por cobrar + inventario a costo − por pagar)</small></div>
          <div><span>Capital de trabajo requerido</span>{dinero(capitalRequerido)}<small className="detalle"> ({k.diasLiq} días de gastos fijos)</small></div>
          <div><span>Capacidad de inversión hoy</span><b>{dinero(capacidadInversion)}</b></div>
          <div><span>Cobertura de sueldos del mes</span><b className={cobertura != null && cobertura < 100 ? 'alerta' : ''}>{cobertura != null ? `${cant(cobertura, 0)} %` : '—'}</b></div>
          <div><span>Meta de ahorro / reinversión</span>{capacidadInversion > 0 ? `${dinero(r2(capacidadInversion * k.ahorroPct / 100))} / ${dinero(r2(capacidadInversion * k.reinvPct / 100))}` : '—'}<small className="detalle"> ({k.ahorroPct} % y {k.reinvPct} % del excedente)</small></div>
        </div>
        <p className="nota">Se calcula con los últimos 3 meses cerrados. Si falta información (ventas facturadas, sueldos o gastos registrados), los valores salen en «—» o pueden ser bajos.</p>
      </section>
      <section className="tarjeta tabla-env"><h2>Próximos movimientos</h2>
        {ev.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Concepto</th><th className="n">Entra</th><th className="n">Sale</th></tr></thead><tbody>
          {ev.filter(x => x.fecha <= sumarDias(H, 60)).map((x, i) => <tr key={i}><td data-l="Fecha" className={`nw ${x.vencido ? 'alerta' : ''}`}>{x.fecha.split('-').reverse().join('/')}{x.vencido ? ' (vencido)' : ''}</td><td data-l="Concepto">{x.concepto}</td>
            <td data-l="Entra" className="n">{x.tipo === 'entrada' ? dinero(x.valor) : ''}</td><td data-l="Sale" className="n">{x.tipo === 'salida' ? dinero(x.valor) : ''}</td></tr>)}
        </tbody></table> : <Vacio>No hay cobros ni pagos programados.</Vacio>}
      </section>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Rentabilidad y simuladores                                          */
/* ------------------------------------------------------------------ */
const AGRUPAR = { producto: 'Producto', sabor: 'Sabor', gramaje: 'Gramaje', cadena: 'Cliente', sucursal: 'Sucursal', canal: 'Canal' } as const
type Agr = keyof typeof AGRUPAR
const CANAL: Record<string, string> = { cadena: 'Cadenas de supermercados', cliente_directo: 'Clientes directos', independiente: 'Independientes' }

export function Rentabilidad() {
  const H = hoy()
  const [f, setF] = useState({ desde: `${mesesHasta(H.slice(0, 7), 3)[0]}-01`, hasta: H })
  const [agr, setAgr] = useState<Agr>('producto')
  const [lineas, setLineas] = useState<LineaVenta[]>([])
  const [devs, setDevs] = useState<{ producto_id: string; sucursal_id: string; valor: number }[]>([])
  const [gastos, setGastos] = useState({ comerciales: 0, operativos: 0 })
  const [sabores, setSabores] = useState<Map<string, string>>(new Map())
  const [inv, setInv] = useState({ costo: 0, comercial: 0 })
  const [prods, setProds] = useState<{ id: string; nombre: string; costo: number | null; precio: number | null }[]>([])
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async () => {
    setCargando(true)
    const [v, d, m, s, st, cu, pc, pr] = await Promise.all([
      ventasDetalle(f.desde, f.hasta), supabase.from('devoluciones').select('producto_id,sucursal_id,cantidad,valor_unitario').gte('fecha', f.desde).lte('fecha', f.hasta), movimientosCat(f.desde, f.hasta),
      supabase.from('sabores').select('id,nombre'), supabase.from('v_stock_productos').select('producto_id,fisico'), costosUnitarios(),
      supabase.from('producto_cliente').select('producto_id,precio').eq('activo', true), supabase.from('productos').select('id,nombre_comercial').eq('estado', 'activo').order('nombre_comercial')
    ])
    setLineas(v); setDevs((d.data || []).map(x => ({ producto_id: x.producto_id, sucursal_id: x.sucursal_id, valor: x.cantidad * Number(x.valor_unitario) })))
    const com = m.filter(x => esGastoOperativo(x) && ['Transporte', 'Impulsaciones y promociones'].includes(x.nombre)).reduce((a, x) => a + x.valor, 0)
    setGastos({ comerciales: r2(com), operativos: r2(m.filter(esGastoOperativo).reduce((a, x) => a + x.valor, 0) - com) })
    setSabores(new Map((s.data || []).map(x => [x.id, x.nombre])))
    const precio = new Map<string, number[]>(); for (const x of pc.data || []) if (x.precio) precio.set(x.producto_id, [...(precio.get(x.producto_id) || []), Number(x.precio)])
    const pm = (id: string) => { const a = precio.get(id); return a?.length ? a.reduce((x, y) => x + y, 0) / a.length : null }
    setInv({ costo: r2((st.data || []).reduce((a, x) => a + (x.fisico || 0) * (cu.get(x.producto_id) || 0), 0)), comercial: r2((st.data || []).reduce((a, x) => a + (x.fisico || 0) * (pm(x.producto_id) || 0), 0)) })
    setProds((pr.data || []).map(x => ({ id: x.id, nombre: x.nombre_comercial, costo: cu.get(x.id) ?? null, precio: pm(x.id) })))
    setCargando(false)
  }, [f.desde, f.hasta])
  useEffect(() => { cargar() }, [cargar])

  const ventasTot = suma(lineas, x => x.venta)
  const clave = (x: LineaVenta) => agr === 'producto' ? x.producto : agr === 'sabor' ? (x.sabor_id ? sabores.get(x.sabor_id) || '—' : 'Sin sabor') : agr === 'gramaje' ? (x.gramaje ? `${x.gramaje} g` : '—')
    : agr === 'cadena' ? x.cadena : agr === 'sucursal' ? x.sucursal : CANAL[x.canal] || x.canal
  const grupos = useMemo(() => {
    const m = new Map<string, { k: string; u: number; v: number; c: number; sinCosto: boolean; dev: number }>()
    for (const x of lineas) { const k = clave(x); const g = m.get(k) || { k, u: 0, v: 0, c: 0, sinCosto: false, dev: 0 }
      g.u += x.unidades; g.v += x.venta; g.c += x.costo || 0; if (x.costo == null) g.sinCosto = true; m.set(k, g) }
    // Devoluciones al grupo correspondiente (por producto o sucursal); en otras vistas se reparten por ventas
    const devTot = suma(devs, d => d.valor)
    for (const g of m.values()) {
      if (agr === 'producto') g.dev = suma(devs.filter(d => lineas.find(l => l.producto_id === d.producto_id)?.producto === g.k), d => d.valor)
      else if (agr === 'sucursal') g.dev = suma(devs.filter(d => lineas.find(l => l.sucursal_id === d.sucursal_id)?.sucursal === g.k), d => d.valor)
      else g.dev = ventasTot ? devTot * g.v / ventasTot : 0
    }
    return [...m.values()].map(g => { const com = ventasTot ? gastos.comerciales * g.v / ventasTot : 0; const ut = g.v - g.c - g.dev - com
      return { ...g, com: r2(com), ut: r2(ut), margen: g.v ? ut / g.v * 100 : null } }).sort((a, b) => b.ut - a.ut)
  }, [lineas, devs, agr, gastos, sabores, ventasTot]) // eslint-disable-line react-hooks/exhaustive-deps
  const costoTot = suma(lineas, x => x.costo || 0), devTot = suma(devs, d => d.valor)
  const ub = r2(ventasTot - costoTot), uop = r2(ub - gastos.comerciales - devTot - gastos.operativos)
  const sinCosto = lineas.some(x => x.costo == null)

  return (
    <>
      <div className="encabezado"><h1>Rentabilidad</h1><button className="btn-claro" disabled={!grupos.length} onClick={() => descargarCSV(`rentabilidad_${agr}_${f.desde}_${f.hasta}.csv`,
        [[AGRUPAR[agr], 'Unidades', 'Ventas', 'Costo de producción', 'Devoluciones', 'Gastos comerciales', 'Utilidad', 'Margen %'], ...grupos.map(g => [g.k, g.u, r2(g.v), r2(g.c), r2(g.dev), g.com, g.ut, g.margen != null ? r2(g.margen) : ''])])}>Descargar Excel</button></div>
      <div className="tarjeta filtros">
        <Campo label="Desde"><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></Campo>
        <Campo label="Hasta"><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></Campo>
        <Campo label="Ver por"><select value={agr} onChange={e => setAgr(e.target.value as Agr)}>{Object.entries(AGRUPAR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      </div>
      {sinCosto && <Aviso>Algunos productos no tienen costo (receta con costos o costo registrado): su utilidad sale más alta de lo real.</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 22 }}>{dinero(ventasTot)}</b><span>ventas facturadas (precio Maboli, sin IVA)</span></div>
        <div className="kpi"><b style={{ fontSize: 22 }}>{dinero(ub)}</b><span>utilidad bruta ({ventasTot ? cant(ub / ventasTot * 100, 1) : 0} %)</span></div>
        <div className={`kpi ${uop < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 22 }}>{dinero(uop)}</b><span>utilidad neta realizada ({ventasTot ? cant(uop / ventasTot * 100, 1) : 0} %)</span></div>
        <div className="kpi"><b style={{ fontSize: 22 }}>{dinero(r2(inv.comercial - inv.costo))}</b><span>utilidad potencial del inventario (no realizada) · {dinero(inv.costo)} a costo</span></div>
      </div>
      <section className="tarjeta"><h2>Estado de resultados del período</h2>
        <table className="tabla"><tbody>
          <tr><td>Ventas</td><td className="n">{dinero(ventasTot)}</td></tr>
          <tr><td>− Costo de producción de lo vendido (receta: materia prima, empaque, mano de obra, energía, indirectos)</td><td className="n">{dinero(r2(costoTot))}</td></tr>
          <tr><td><b>Utilidad bruta</b></td><td className="n"><b>{dinero(ub)}</b></td></tr>
          <tr><td>− Devoluciones y caducidades</td><td className="n">{dinero(r2(devTot))}</td></tr>
          <tr><td>− Transporte, impulsaciones y promociones</td><td className="n">{dinero(gastos.comerciales)}</td></tr>
          <tr><td>− Gastos administrativos y operativos (servicios, arriendo, remuneración de la propietaria, impuestos, financieros…)</td><td className="n">{dinero(gastos.operativos)}</td></tr>
          <tr><td><b>Utilidad neta</b></td><td className={`n ${uop < 0 ? 'alerta' : ''}`}><b>{dinero(uop)}</b></td></tr>
        </tbody></table>
        <p className="nota">Los sueldos de planta y las compras de materia prima ya están dentro del costo por receta, por eso no se restan otra vez. El inventario sin vender no cuenta como ganancia. Los retiros personales no entran.</p>
      </section>
      <section className="tarjeta tabla-env"><h2>Por {AGRUPAR[agr].toLowerCase()}</h2>
        {cargando ? <p>Cargando…</p> : grupos.length ? <>
          <div className="grafico" dangerouslySetInnerHTML={{ __html: svgBarras(grupos.slice(0, 10).map(g => g.k.slice(0, 14)), [{ nombre: 'Ventas', valores: grupos.slice(0, 10).map(g => r2(g.v)) }, { nombre: 'Utilidad', valores: grupos.slice(0, 10).map(g => g.ut) }]) }} />
          <table className="tabla apilable"><thead><tr><th>{AGRUPAR[agr]}</th><th className="n">Unidades</th><th className="n">Ventas</th><th className="n">Costo</th><th className="n">Devoluciones</th><th className="n">Gastos comerciales</th><th className="n">Utilidad</th><th className="n">Margen</th></tr></thead><tbody>
            {grupos.map(g => <tr key={g.k}><td data-l={AGRUPAR[agr]}><b>{g.k}</b>{g.sinCosto && <em className="chip prueba">sin costo</em>}</td><td data-l="Unidades" className="n">{cant(g.u, 0)}</td><td data-l="Ventas" className="n">{dinero(r2(g.v))}</td>
              <td data-l="Costo" className="n">{dinero(r2(g.c))}</td><td data-l="Devoluciones" className="n">{dinero(r2(g.dev))}</td><td data-l="Gastos comerciales" className="n">{dinero(g.com)}</td>
              <td data-l="Utilidad" className={`n ${g.ut < 0 ? 'alerta' : ''}`}><b>{dinero(g.ut)}</b></td><td data-l="Margen" className="n">{g.margen != null ? `${cant(g.margen, 1)} %` : '—'}</td></tr>)}
          </tbody></table></> : <Vacio>No hay ventas facturadas en el período. Factura los pedidos en <Link to="/finanzas/cobrar">Cuentas por cobrar</Link>.</Vacio>}
      </section>
      <Simuladores prods={prods} />
    </>
  )
}

function Simuladores({ prods }: { prods: { id: string; nombre: string; costo: number | null; precio: number | null }[] }) {
  const [pid, setPid] = useState('')
  const p = prods.find(x => x.id === pid) || prods[0]
  const [s, setS] = useState({ precio: 0, desc: 0, unidades: 1000, alza: 30, inversion: 3000, unidExtra: 500, ahorroMes: 0 })
  useEffect(() => { if (p) setS(x => ({ ...x, precio: r2(p.precio || 0) })) }, [p?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return null
  const costo = p.costo || 0, precioAct = p.precio || 0
  const precioNuevo = s.precio * (1 - s.desc / 100)
  const mAct = precioAct - costo, mNuevo = precioNuevo - costo
  const utAct = mAct * s.unidades, utNueva = mNuevo * s.unidades
  const unidNec = mNuevo > 0 ? Math.ceil(utAct / mNuevo) : null
  // 2x1: se cobra 1 de cada 2 unidades
  const ut2x1 = (precioAct / 2 - costo) * s.unidades * (1 + s.alza / 100)
  const ganMaq = s.unidExtra * mAct + s.ahorroMes
  const recup = ganMaq > 0 ? s.inversion / ganMaq : null
  const n = (k: keyof typeof s) => ({ value: s[k] || '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) }) })
  return (
    <section className="tarjeta"><h2>Simuladores</h2>
      <Campo label="Producto"><select value={p.id} onChange={e => setPid(e.target.value)}>{prods.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></Campo>
      <p className="nota">Costo unitario {p.costo != null ? dinero(costo) : 'sin calcular'} · precio promedio a clientes {p.precio != null ? dinero(r2(precioAct)) : 'sin precio'}</p>
      <div className="grid3">
        <div><h3>Precio y descuento</h3>
          <div className="grid2 compacto"><Campo label="Nuevo precio"><input type="number" step="0.01" {...n('precio')} /></Campo><Campo label="Descuento %"><input type="number" step="0.5" {...n('desc')} /></Campo></div>
          <Campo label="Unidades al mes"><input type="number" {...n('unidades')} /></Campo>
          <p>Margen por unidad: {dinero(r2(mAct))} → <b className={mNuevo < 0 ? 'alerta' : ''}>{dinero(r2(mNuevo))}</b><br />Utilidad al mes: {dinero(r2(utAct))} → <b>{dinero(r2(utNueva))}</b>
            {unidNec != null && utNueva < utAct && <><br />Para ganar lo mismo necesitas vender <b>{cant(unidNec, 0)}</b> unidades.</>}{mNuevo <= 0 && <><br /><span className="alerta">Con ese precio se vende a pérdida.</span></>}</p></div>
        <div><h3>Promoción 2x1</h3>
          <Campo label="Aumento esperado de ventas %"><input type="number" {...n('alza')} /></Campo>
          <p>Sin promoción: {dinero(r2(utAct))} · con 2x1: <b className={ut2x1 < 0 ? 'alerta' : ''}>{dinero(r2(ut2x1))}</b><br />
            {ut2x1 < utAct ? `El 2x1 reduce la utilidad en ${dinero(r2(utAct - ut2x1))}; úsalo sólo para rotar producto o ganar percha.` : 'El 2x1 mantiene o mejora la utilidad con ese aumento.'}</p></div>
        <div><h3>Inversión en maquinaria</h3>
          <Campo label="Inversión (USD)"><input type="number" {...n('inversion')} /></Campo>
          <div className="grid2 compacto"><Campo label="Unidades extra al mes"><input type="number" {...n('unidExtra')} /></Campo><Campo label="Ahorro mensual (USD)"><input type="number" step="0.01" {...n('ahorroMes')} /></Campo></div>
          <p>Gana {dinero(r2(ganMaq))} al mes · se recupera en <b>{recup != null ? `${cant(recup, 1)} meses` : '—'}</b></p></div>
      </div>
    </section>
  )
}
