import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errorTexto, dinero, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso } from '../components/ui'
import { svgBarras } from '../lib/graficos'

// Resultado del mes: formulario de ingresos y gastos → utilidad, punto de equilibrio, ahorro y sueldos
type Grupo = 'ingreso' | 'costo_variable' | 'sueldo' | 'gasto_fijo' | 'impuesto'
type Linea = { grupo: Grupo; concepto: string; valor: number | '' }
type MesDB = { mes: string; ahorro_pct: number; fondo_meses: number; notas: string | null; cerrado: boolean }

const GRUPOS: { g: Grupo; titulo: string; ayuda: string; base: string[] }[] = [
  { g: 'ingreso', titulo: 'Ingresos', ayuda: 'Todo lo que entró por ventas y otros ingresos del mes (sin IVA).', base: ['Ventas', 'Otros ingresos'] },
  { g: 'costo_variable', titulo: 'Costos variables', ayuda: 'Suben o bajan según cuánto produces y vendes.', base: ['Materia prima', 'Empaques y etiquetas', 'Transporte y combustible de entregas', 'Descuentos y comisiones de supermercados', 'Devoluciones y mermas'] },
  { g: 'sueldo', titulo: 'Sueldos y beneficios', ayuda: 'Lo que cuesta el personal en el mes.', base: ['Sueldos del personal', 'Aporte patronal IESS', 'Sueldo de la propietaria'] },
  { g: 'gasto_fijo', titulo: 'Gastos fijos', ayuda: 'Se pagan igual aunque vendas poco o mucho.', base: ['Arriendo', 'Luz, agua y gas', 'Internet y teléfono', 'Mantenimiento de maquinaria', 'Contador y servicios profesionales', 'Permisos y registro sanitario', 'Cuota de préstamo', 'Otros gastos'] },
  { g: 'impuesto', titulo: 'Impuestos', ayuda: 'Impuestos pagados al SRI y municipio en el mes (no incluyas el IVA cobrado).', base: ['Impuesto a la renta / RIMPE', 'Patente y otros impuestos'] }
]
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const r2 = (n: number) => Math.round(n * 100) / 100
const pct = (n: number) => `${(Math.round(n * 1000) / 10).toLocaleString('es-EC')} %`
const finDeMes = (m: string) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm, 0).getDate(); return `${m}-${String(d).padStart(2, '0')}` }
const plantilla = (): Linea[] => GRUPOS.flatMap(G => G.base.map(c => ({ grupo: G.g, concepto: c, valor: '' as const })))

export function calcular(lineas: Linea[], ahorroPct: number, fondoMeses: number, unidades: number) {
  const t = (g: Grupo) => r2(lineas.filter(l => l.grupo === g).reduce((s, l) => s + Number(l.valor || 0), 0))
  const ingresos = t('ingreso'), variables = t('costo_variable'), sueldos = t('sueldo'), fijos = t('gasto_fijo'), impuestos = t('impuesto')
  const contribucion = r2(ingresos - variables)
  const mcPct = ingresos > 0 ? contribucion / ingresos : 0
  const fijosTotal = r2(sueldos + fijos)
  const operativa = r2(contribucion - fijosTotal)
  const neta = r2(operativa - impuestos)
  const equilibrio = mcPct > 0 ? r2(fijosTotal / mcPct) : null
  const precioUnidad = unidades > 0 ? ingresos / unidades : 0
  const equilibrioU = equilibrio != null && precioUnidad > 0 ? Math.ceil(equilibrio / precioUnidad) : null
  const seguridad = equilibrio != null && ingresos > 0 ? (ingresos - equilibrio) / ingresos : null
  const ahorro = neta > 0 ? r2(neta * ahorroPct / 100) : 0
  const libre = neta > 0 ? r2(neta - ahorro) : 0
  const reservaSueldos = sueldos
  const fondoMeta = r2((fijosTotal + variables) * fondoMeses)
  const mesesFondo = ahorro > 0 ? Math.ceil(fondoMeta / ahorro) : null
  return { ingresos, variables, sueldos, fijos, impuestos, contribucion, mcPct, fijosTotal, operativa, neta, equilibrio, equilibrioU, precioUnidad, seguridad, ahorro, libre, reservaSueldos, fondoMeta, mesesFondo, egresos: r2(variables + fijosTotal + impuestos) }
}

export default function ResultadoMes() {
  const { puede, esAdmin } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [mes, setMes] = useState(H.slice(0, 7))
  const [lineas, setLineas] = useState<Linea[]>(plantilla())
  const [cab, setCab] = useState<MesDB | null>(null)
  const [ahorroPct, setAhorroPct] = useState(20)
  const [fondoMeses, setFondoMeses] = useState(3)
  const [notas, setNotas] = useState('')
  const [unidades, setUnidades] = useState(0)
  const [anio, setAnio] = useState<{ mes: string; l: Linea[] }[]>([])
  const [cambios, setCambios] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error' | 'info'; m: string } | null>(null)
  const cerrado = !!cab?.cerrado

  const cargarAnio = useCallback(async (y: string) => {
    const { data } = await supabase.from('finanzas_mes_lineas').select('mes,grupo,concepto,valor').gte('mes', `${y}-01-01`).lte('mes', `${y}-12-01`)
    const por: Record<string, Linea[]> = {}
    for (const r of (data || []) as (Linea & { mes: string })[]) (por[r.mes.slice(0, 7)] ||= []).push({ grupo: r.grupo, concepto: r.concepto, valor: Number(r.valor) })
    setAnio(Object.entries(por).map(([m, l]) => ({ mes: m, l })))
  }, [])

  const cargar = useCallback(async () => {
    setMsg(null)
    const m1 = `${mes}-01`
    const [c, l, u] = await Promise.all([
      supabase.from('finanzas_mes').select('*').eq('mes', m1).maybeSingle(),
      supabase.from('finanzas_mes_lineas').select('grupo,concepto,valor,orden').eq('mes', m1).order('orden'),
      supabase.from('ventas_facturador').select('id').gte('fecha', m1).lte('fecha', finDeMes(mes))
    ])
    if (c.error) { setMsg({ t: 'error', m: errorTexto(c.error) }); return }
    const cabecera = c.data as MesDB | null
    setCab(cabecera)
    setAhorroPct(cabecera ? Number(cabecera.ahorro_pct) : 20)
    setFondoMeses(cabecera ? Number(cabecera.fondo_meses) : 3)
    setNotas(cabecera?.notas || '')
    const guardadas = ((l.data || []) as Linea[]).map(x => ({ ...x, valor: Number(x.valor) }))
    // Siempre muestra los conceptos de base, aunque estén vacíos
    const base = plantilla().filter(b => !guardadas.some(g => g.grupo === b.grupo && g.concepto === b.concepto))
    setLineas([...guardadas, ...base])
    const ids = ((u.data || []) as { id: string }[]).map(x => x.id)
    let uds = 0
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await supabase.from('ventas_facturador_items').select('cantidad').in('venta_id', ids.slice(i, i + 100))
      uds += ((data || []) as { cantidad: number }[]).reduce((s, x) => s + Number(x.cantidad), 0)
    }
    setUnidades(uds)
    setCambios(false)
    cargarAnio(mes.slice(0, 4))
  }, [mes, cargarAnio])
  useEffect(() => { cargar() }, [cargar])

  const R = useMemo(() => calcular(lineas, ahorroPct, fondoMeses, unidades), [lineas, ahorroPct, fondoMeses, unidades])

  const poner = (i: number, cambio: Partial<Linea>) => { setLineas(ls => ls.map((l, j) => j === i ? { ...l, ...cambio } : l)); setCambios(true) }
  const ponerConcepto = (g: Grupo, c: string, v: number) => {
    setLineas(ls => ls.some(l => l.grupo === g && l.concepto === c) ? ls.map(l => l.grupo === g && l.concepto === c ? { ...l, valor: r2(v) } : l) : [...ls, { grupo: g, concepto: c, valor: r2(v) }])
    setCambios(true)
  }

  async function traerVentas() {
    const { data, error } = await supabase.from('ventas_facturador').select('subtotal').gte('fecha', `${mes}-01`).lte('fecha', finDeMes(mes))
    if (error) { setMsg({ t: 'error', m: errorTexto(error) }); return }
    const v = (data || []).reduce((s, x) => s + Number(x.subtotal), 0)
    ponerConcepto('ingreso', 'Ventas', v)
    setMsg({ t: 'info', m: v ? `Ventas traídas del facturador: ${dinero(r2(v))} (${data?.length} facturas, sin IVA). Revisa y guarda.` : 'No hay facturas cargadas para este mes en "Ventas".' })
  }
  async function traerSueldos() {
    const { data, error } = await supabase.from('roles_pago').select('costo_total,aporte_patronal').eq('mes', `${mes}-01`)
    if (error) { setMsg({ t: 'error', m: errorTexto(error) }); return }
    if (!data?.length) { setMsg({ t: 'info', m: 'No hay roles de pago de este mes. Escribe los sueldos a mano o crea los roles en "Roles de pago".' }); return }
    const iess = data.reduce((s, x) => s + Number(x.aporte_patronal), 0), total = data.reduce((s, x) => s + Number(x.costo_total), 0)
    ponerConcepto('sueldo', 'Sueldos del personal', total - iess)
    ponerConcepto('sueldo', 'Aporte patronal IESS', iess)
    setMsg({ t: 'info', m: `Sueldos traídos de ${data.length} roles de pago. Revisa y guarda.` })
  }
  async function copiarAnterior() {
    const [y, m] = mes.split('-').map(Number)
    const ant = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`
    const { data } = await supabase.from('finanzas_mes_lineas').select('grupo,concepto,valor').eq('mes', ant).in('grupo', ['gasto_fijo', 'sueldo'])
    if (!data?.length) { setMsg({ t: 'info', m: 'El mes anterior no tiene gastos fijos guardados.' }); return }
    for (const x of data as Linea[]) ponerConcepto(x.grupo, x.concepto, Number(x.valor))
    setMsg({ t: 'info', m: `Copié ${data.length} gastos fijos y sueldos del mes anterior. Cambia lo que haya variado y guarda.` })
  }

  async function guardar() {
    const { error } = await supabase.rpc('finanzas_mes_guardar', {
      p_mes: `${mes}-01`, p_ahorro_pct: ahorroPct, p_fondo_meses: fondoMeses, p_notas: notas || null,
      p_lineas: lineas.filter(l => l.concepto.trim() && Number(l.valor || 0) > 0).map(l => ({ grupo: l.grupo, concepto: l.concepto.trim(), valor: Number(l.valor) }))
    })
    if (error) { setMsg({ t: 'error', m: errorTexto(error) }); return }
    await cargar(); setMsg({ t: 'ok', m: `Guardado el mes de ${MESES[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)}.` })
  }
  async function cerrar(c: boolean) {
    if (cambios) { setMsg({ t: 'error', m: 'Primero guarda los cambios.' }); return }
    const { error } = await supabase.rpc('finanzas_mes_cerrar', { p_mes: `${mes}-01`, p_cerrar: c })
    if (error) { setMsg({ t: 'error', m: errorTexto(error) }); return }
    await cargar(); setMsg({ t: 'ok', m: c ? 'Mes cerrado: ya no se puede cambiar.' : 'Mes reabierto.' })
  }

  // Resumen del año
  const y = mes.slice(0, 4)
  const filasAnio = MESES.map((n, i) => {
    const k = `${y}-${String(i + 1).padStart(2, '0')}`
    const d = anio.find(a => a.mes === k)
    return { k, n, r: d ? calcular(d.l, 0, 0, 0) : null }
  })
  const conDatos = filasAnio.filter(f => f.r)
  const totAnio = calcular(anio.flatMap(a => a.l), 0, 0, 0)

  const consejos: string[] = []
  if (R.ingresos === 0) consejos.push('Falta registrar los ingresos del mes: sin ellos no se puede calcular la utilidad ni el punto de equilibrio.')
  else {
    if (R.variables === 0) consejos.push('No registraste costos variables (materia prima, empaques). Sin ellos la utilidad sale más alta de lo real.')
    if (R.sueldos === 0) consejos.push('No registraste sueldos. Si alguien trabajó este mes, agrégalos para que el resultado sea real.')
    if (R.neta < 0) consejos.push(`Este mes hubo pérdida de ${dinero(-R.neta)}. No conviene retirar dinero ni ahorrar: primero cubre los gastos.`)
    if (R.mcPct > 0 && R.mcPct < 0.3) consejos.push(`De cada $1 vendido te quedan sólo ${dinero(r2(R.mcPct))} después de costos variables. Revisa precios, descuentos de supermercados o el costo de la materia prima.`)
    if (R.seguridad != null && R.seguridad < 0) consejos.push(`Vendiste ${dinero(r2(R.equilibrio! - R.ingresos))} menos de lo necesario para cubrir los gastos fijos.`)
    if (R.seguridad != null && R.seguridad >= 0 && R.seguridad < 0.15) consejos.push('Estás apenas por encima del punto de equilibrio: una mala semana de ventas te deja en pérdida.')
    const gastos = lineas.filter(l => l.grupo !== 'ingreso' && Number(l.valor) > 0).sort((a, b) => Number(b.valor) - Number(a.valor))
    if (gastos[0] && R.egresos > 0) consejos.push(`Tu gasto más grande es "${gastos[0].concepto}": ${pct(Number(gastos[0].valor) / R.egresos)} de todo lo que salió.`)
    if (!R.equilibrioU && R.equilibrio) consejos.push('Para ver el punto de equilibrio en unidades, carga las facturas del mes en "Ventas".')
  }

  return (
    <>
      <p className="migas">Financiero <span>/ Resultado del mes</span></p>
      <div className="encabezado no-imprimir"><h1>Resultado del mes</h1>
        <div className="fila">
          <input type="month" value={mes} onChange={e => { if (!cambios || confirm('Hay cambios sin guardar. ¿Cambiar de mes igual?')) setMes(e.target.value) }} aria-label="Mes" style={{ width: 'auto' }} />
          <button className="btn-claro" onClick={() => window.print()}>Imprimir / PDF</button>
          {editar && !cerrado && <button className="btn" onClick={guardar}>Guardar</button>}
        </div>
      </div>
      <h1 className="solo-imprimir">Maboli · Resultado de {MESES[Number(mes.slice(5)) - 1]} {y}</h1>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {cerrado && <Aviso>Este mes está cerrado. {esAdmin ? 'Puedes reabrirlo abajo si necesitas corregir algo.' : 'Sólo la administradora puede reabrirlo.'}</Aviso>}
      {cambios && <Aviso>Tienes cambios sin guardar.</Aviso>}

      <div className="resultado">
        <div>
          {editar && !cerrado && <div className="tarjeta fila no-imprimir">
            <b>Llenar rápido:</b>
            <button className="btn-claro chico" onClick={traerVentas}>Traer ventas del facturador</button>
            <button className="btn-claro chico" onClick={traerSueldos}>Traer sueldos de roles de pago</button>
            <button className="btn-claro chico" onClick={copiarAnterior}>Copiar gastos fijos del mes anterior</button>
          </div>}
          {GRUPOS.map(G => {
            const idx = lineas.map((l, i) => [l, i] as const).filter(([l]) => l.grupo === G.g)
            const total = idx.reduce((s, [l]) => s + Number(l.valor || 0), 0)
            return <section key={G.g} className="tarjeta form-mes">
              <header><h2>{G.titulo}</h2><b>{dinero(r2(total))}</b></header>
              <p className="nota">{G.ayuda}</p>
              {idx.map(([l, i]) => <div key={i} className="linea-mes">
                <input value={l.concepto} onChange={e => poner(i, { concepto: e.target.value })} disabled={!editar || cerrado} aria-label="Concepto" />
                <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0,00" value={l.valor} disabled={!editar || cerrado}
                  onChange={e => poner(i, { valor: e.target.value === '' ? '' : Math.max(0, Number(e.target.value)) })} aria-label={`Valor de ${l.concepto}`} />
              </div>)}
              {editar && !cerrado && <button className="link no-imprimir" onClick={() => { setLineas(ls => [...ls, { grupo: G.g, concepto: '', valor: '' }]); setCambios(true) }}>+ Agregar otro</button>}
            </section>
          })}
          <section className="tarjeta form-mes">
            <h2>Metas de ahorro</h2>
            <div className="grid2 compacto">
              <label className="campo"><span>% de la utilidad para ahorrar</span><input type="number" min="0" max="100" value={ahorroPct} disabled={!editar || cerrado} onChange={e => { setAhorroPct(Math.min(100, Math.max(0, Number(e.target.value)))); setCambios(true) }} /></label>
              <label className="campo"><span>Fondo de emergencia (meses de gastos)</span><input type="number" min="0" step="0.5" value={fondoMeses} disabled={!editar || cerrado} onChange={e => { setFondoMeses(Math.max(0, Number(e.target.value))); setCambios(true) }} /></label>
            </div>
            <label className="campo"><span>Notas del mes</span><textarea value={notas} disabled={!editar || cerrado} onChange={e => { setNotas(e.target.value); setCambios(true) }} /></label>
            {editar && cab && <div className="acciones no-imprimir">
              {!cerrado ? <button className="btn-claro" onClick={() => cerrar(true)}>Cerrar el mes</button> : esAdmin && <button className="btn-claro" onClick={() => cerrar(false)}>Reabrir el mes</button>}
            </div>}
          </section>
        </div>

        <div className="reporte">
          <section className="tarjeta">
            <h2>Estado de resultados</h2>
            <table className="tabla compacta er"><tbody>
              <tr><td>Ingresos</td><td className="n">{dinero(R.ingresos)}</td></tr>
              <tr><td>− Costos variables</td><td className="n">{dinero(R.variables)}</td></tr>
              <tr className="sub"><td>= Margen de contribución <small>({pct(R.mcPct)} de las ventas)</small></td><td className="n">{dinero(R.contribucion)}</td></tr>
              <tr><td>− Sueldos y beneficios</td><td className="n">{dinero(R.sueldos)}</td></tr>
              <tr><td>− Gastos fijos</td><td className="n">{dinero(R.fijos)}</td></tr>
              <tr className="sub"><td>= Utilidad operativa</td><td className="n">{dinero(R.operativa)}</td></tr>
              <tr><td>− Impuestos</td><td className="n">{dinero(R.impuestos)}</td></tr>
              <tr className={`total ${R.neta < 0 ? 'neg' : 'pos'}`}><td>= {R.neta < 0 ? 'Pérdida' : 'Utilidad neta'} <small>{R.ingresos > 0 ? `(${pct(R.neta / R.ingresos)} de las ventas)` : ''}</small></td><td className="n">{dinero(R.neta)}</td></tr>
            </tbody></table>
          </section>
          <section className="tarjeta">
            <h2>Punto de equilibrio</h2>
            {R.equilibrio == null ? <p className="nota">{R.ingresos ? 'Los costos variables son iguales o mayores que las ventas: no hay punto de equilibrio posible con estos precios.' : 'Registra ingresos y costos para calcularlo.'}</p> : <>
              <p className="grande">{dinero(R.equilibrio)} <small>en ventas al mes</small></p>
              {R.equilibrioU != null && <p>Equivale a unas <b>{R.equilibrioU.toLocaleString('es-EC')} unidades</b> (precio promedio {dinero(r2(R.precioUnidad))} por unidad).</p>}
              <p>Necesitas vender eso para cubrir sueldos y gastos fijos ({dinero(R.fijosTotal)}) sin ganar ni perder.</p>
              {R.seguridad != null && <><div className="barra-avance"><i className={R.seguridad < 0 ? 'rojo' : R.seguridad < 0.15 ? 'ambar' : ''} style={{ width: `${Math.min(100, Math.max(3, R.ingresos / R.equilibrio * 100))}%` }} /></div>
                <p className="nota">{R.seguridad >= 0 ? `Vendiste ${pct(R.seguridad)} por encima del equilibrio (margen de seguridad).` : `Te faltó ${pct(-R.seguridad)} de ventas para llegar al equilibrio.`}</p></>}
            </>}
          </section>
          <section className="tarjeta">
            <h2>Orden del dinero</h2>
            <table className="tabla compacta er"><tbody>
              <tr><td>Ahorrar este mes <small>({ahorroPct}% de la utilidad)</small></td><td className="n"><b>{dinero(R.ahorro)}</b></td></tr>
              <tr><td>Queda libre (reinvertir o retirar)</td><td className="n">{dinero(R.libre)}</td></tr>
              <tr><td>Reservar para sueldos del próximo mes</td><td className="n">{dinero(R.reservaSueldos)}</td></tr>
              <tr><td>Meta del fondo de emergencia <small>({fondoMeses} meses de gastos)</small></td><td className="n">{dinero(R.fondoMeta)}</td></tr>
            </tbody></table>
            {R.mesesFondo != null && <p className="nota">Ahorrando {dinero(R.ahorro)} al mes completas el fondo de emergencia en unos {R.mesesFondo} meses.</p>}
            <p className="nota">Este cálculo es una guía con tus datos. Confirma impuestos y beneficios de ley con tu contador.</p>
          </section>
          {consejos.length > 0 && <section className="tarjeta"><h2>Qué dice tu mes</h2><ul className="consejos-mes">{consejos.map(c => <li key={c}>{c}</li>)}</ul></section>}
        </div>
      </div>

      <section className="tarjeta tabla-env">
        <h2>Resumen del año {y}</h2>
        {conDatos.length ? <>
          <div className="grafico" dangerouslySetInnerHTML={{ __html: svgBarras(conDatos.map(f => f.n.slice(0, 3)), [{ nombre: 'Ingresos', valores: conDatos.map(f => f.r!.ingresos) }, { nombre: 'Egresos', valores: conDatos.map(f => f.r!.egresos) }, { nombre: 'Utilidad neta', valores: conDatos.map(f => f.r!.neta) }]) }} />
          <table className="tabla apilable"><thead><tr><th>Mes</th><th className="n">Ingresos</th><th className="n">Costos variables</th><th className="n">Sueldos y fijos</th><th className="n">Utilidad neta</th><th className="n">Margen</th></tr></thead><tbody>
            {conDatos.map(f => <tr key={f.k} className={f.k === mes ? 'sel' : ''} onClick={() => !cambios && setMes(f.k)} style={{ cursor: 'pointer' }}>
              <td data-l="Mes">{f.n}</td><td data-l="Ingresos" className="n">{dinero(f.r!.ingresos)}</td><td data-l="Variables" className="n">{dinero(f.r!.variables)}</td>
              <td data-l="Sueldos y fijos" className="n">{dinero(f.r!.fijosTotal)}</td>
              <td data-l="Utilidad" className={`n ${f.r!.neta < 0 ? 'alerta' : ''}`}><b>{dinero(f.r!.neta)}</b></td>
              <td data-l="Margen" className="n">{f.r!.ingresos ? pct(f.r!.neta / f.r!.ingresos) : '—'}</td></tr>)}
            <tr className="sub"><td><b>Total</b></td><td className="n"><b>{dinero(totAnio.ingresos)}</b></td><td className="n">{dinero(totAnio.variables)}</td><td className="n">{dinero(totAnio.fijosTotal)}</td>
              <td className={`n ${totAnio.neta < 0 ? 'alerta' : ''}`}><b>{dinero(totAnio.neta)}</b></td><td className="n">{totAnio.ingresos ? pct(totAnio.neta / totAnio.ingresos) : '—'}</td></tr>
          </tbody></table>
          <p className="nota">Promedio mensual: ingresos {dinero(r2(totAnio.ingresos / conDatos.length))}, utilidad {dinero(r2(totAnio.neta / conDatos.length))}. Toca un mes para abrirlo.</p>
        </> : <p className="nota">Aún no hay meses guardados en {y}.</p>}
      </section>
    </>
  )
}
