import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, hoy, errorTexto } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { descargarCSV, nombreMes, finMes, r2 } from '../lib/finanzas'
import { metricasMensuales, mesesHasta, type ResumenMes } from '../lib/metricas'
import { svgLineas } from '../lib/graficos'
import { cargarParametros, pNum } from '../lib/produccion'
import { INFORMES, mayus, armar, cargarDatos, CSS_INFORME, estadoKpi, filasCSV, fmtValor, htmlInforme, kpiSerie, pdfInforme, variacion, type Datos, type Fmt, type Kpi, type TipoInforme } from '../lib/informes'
import { Aviso, Vacio } from '../components/ui'

type Msg = { t: 'ok' | 'error'; m: string } | null
const mesAnterior = (h: string) => mesesHasta(h.slice(0, 7), 2)[0]
const corto = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('es-EC', { month: 'short', year: '2-digit' }).replace('.', '')

/* ------------------------------------------------------------------ */
/* Informes mensuales con cierres guardados                            */
/* ------------------------------------------------------------------ */
type Cierre = { id: string; mes: string; tipo: TipoInforme; datos: Datos; nota: string | null; creado: string }

export default function InformesMensuales() {
  const { puede, esAdmin } = useAuth()
  const H = hoy()
  const guardarOk = esAdmin || puede('finanzas', true)
  const [mes, setMes] = useState(mesAnterior(H))
  const [tipo, setTipo] = useState<TipoInforme>('gerencial')
  const [datos, setDatos] = useState<Datos | null>(null)
  const [version, setVersion] = useState<Cierre | null>(null)
  const [cierres, setCierres] = useState<Cierre[]>([])
  const [cargando, setCargando] = useState(false)
  const [nota, setNota] = useState('')
  const [msg, setMsg] = useState<Msg>(null)

  const cargarCierres = useCallback(async () => {
    const r = await supabase.from('informes').select('*').eq('tipo', tipo).order('creado', { ascending: false }).limit(60)
    setCierres(((r.data || []) as Cierre[]).map(c => ({ ...c, mes: c.mes.slice(0, 7) })))
  }, [tipo])
  useEffect(() => { cargarCierres() }, [cargarCierres])

  const generar = async () => {
    setCargando(true); setMsg(null); setVersion(null)
    try { setDatos(await cargarDatos(mes, [tipo])) } catch (e) { setMsg({ t: 'error', m: errorTexto(e) }) }
    setCargando(false)
  }

  const vista = version ? version.datos : datos
  const inf = useMemo(() => vista ? armar(tipo, vista) : null, [vista, tipo])
  const versionTxt = version ? new Date(version.creado).toLocaleString('es-EC') : undefined

  const guardar = async () => {
    if (!datos) return
    const r = await supabase.from('informes').insert({ mes: `${mes}-01`, tipo, datos, nota: nota.trim() || null })
    if (r.error) return setMsg({ t: 'error', m: errorTexto(r.error) })
    setMsg({ t: 'ok', m: 'Cierre guardado. Queda como versión histórica: aunque cambien los datos, este informe se verá igual.' }); setNota(''); cargarCierres()
  }

  return (
    <>
      <h1>Informes mensuales</h1>
      <div className="tarjeta">
        <div className="filtros">
          <label>Mes<input type="month" value={mes} max={H.slice(0, 7)} onChange={e => { if (e.target.value) { setMes(e.target.value); setDatos(null); setVersion(null) } }} /></label>
          <label>Informe<select value={tipo} onChange={e => { setTipo(e.target.value as TipoInforme); setDatos(null); setVersion(null) }}>{(Object.keys(INFORMES) as TipoInforme[]).map(t => <option key={t} value={t}>{INFORMES[t]}</option>)}</select></label>
          <button className="btn" onClick={generar} disabled={cargando}>{cargando ? 'Calculando…' : 'Generar informe'}</button>
        </div>
        {mes === H.slice(0, 7) && <p className="suave" style={{ fontSize: 13 }}>El mes actual aún no termina: los valores son parciales.</p>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {inf && vista && (
        <div className="tarjeta">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <div><h2 style={{ margin: 0 }}>{inf.titulo} · {mayus(nombreMes(inf.mes))}</h2>
              {version && <span className="estado aviso">Versión guardada el {versionTxt}</span>}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => pdfInforme(inf, vista, version?.nota, versionTxt)}>Descargar PDF</button>
              <button className="btn-claro" onClick={() => descargarCSV(`${tipo}_${inf.mes}.csv`, filasCSV(inf, vista))}>Excel</button>
              {version && <button className="btn-claro" onClick={() => setVersion(null)}>Volver a datos actuales</button>}
            </div>
          </div>
          <style>{CSS_INFORME}</style>
          <div className="informe" dangerouslySetInnerHTML={{ __html: htmlInforme(inf, vista, version?.nota) }} />
          {!version && guardarOk && (
            <div className="filtros" style={{ marginTop: 12, gridTemplateColumns: '1fr auto' }}>
              <input placeholder="Nota del cierre (opcional)" value={nota} onChange={e => setNota(e.target.value)} />
              <button className="btn" onClick={guardar}>Guardar cierre del mes</button>
            </div>
          )}
        </div>
      )}
      {!inf && !cargando && <Vacio>Elige el mes y el informe, y toca “Generar informe”.</Vacio>}

      <div className="tarjeta">
        <h2>Cierres guardados · {INFORMES[tipo]}</h2>
        {!cierres.length ? <p className="suave">Todavía no hay cierres guardados de este informe.</p> : (
          <div className="tabla-env"><table className="tabla"><thead><tr><th>Mes</th><th>Guardado</th><th>Nota</th><th></th></tr></thead>
            <tbody>{cierres.map(c => (
              <tr key={c.id}><td>{mayus(nombreMes(c.mes))}</td><td>{new Date(c.creado).toLocaleString('es-EC')}</td><td>{c.nota}</td>
                <td><button className="btn-claro chico" onClick={() => { setMes(c.mes); setDatos(null); setVersion(c); window.scrollTo(0, 0) }}>Ver</button></td></tr>
            ))}</tbody></table></div>
        )}
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Indicadores con semáforo                                            */
/* ------------------------------------------------------------------ */
type Def = { nombre: string; f: (m: ResumenMes) => number | null; fmt: Fmt; mejor: Kpi['mejor']; grupo: string; modulo: string }
export const INDICADORES: Def[] = [
  { grupo: 'Comercial', modulo: 'finanzas', nombre: 'Ventas facturadas', f: m => m.ventas, fmt: 'dinero', mejor: 'alto' },
  { grupo: 'Comercial', modulo: 'pedidos', nombre: 'Pedidos recibidos', f: m => m.pedidos, fmt: 'num', mejor: 'alto' },
  { grupo: 'Comercial', modulo: 'pedidos', nombre: 'Entregas realizadas', f: m => m.entregas, fmt: 'num', mejor: 'alto' },
  { grupo: 'Comercial', modulo: 'visitas', nombre: 'Visitas de percha', f: m => m.visitas, fmt: 'num', mejor: 'alto' },
  { grupo: 'Comercial', modulo: 'devoluciones', nombre: 'Unidades devueltas', f: m => m.unidadesDevueltas, fmt: 'num', mejor: 'bajo' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Utilidad bruta', f: m => m.utilidadBruta, fmt: 'dinero', mejor: 'alto' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Utilidad neta', f: m => m.utilidadNeta, fmt: 'dinero', mejor: 'alto' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Margen neto', f: m => m.ventas && m.utilidadNeta != null ? m.utilidadNeta / m.ventas * 100 : null, fmt: 'pct', mejor: 'alto' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Cobros acreditados', f: m => m.cobros, fmt: 'dinero', mejor: 'alto' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Gastos operativos', f: m => m.gastosOperativos, fmt: 'dinero', mejor: 'bajo' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Egresos de la empresa', f: m => m.egresosEmpresa, fmt: 'dinero', mejor: 'bajo' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Gastos personales propietaria', f: m => m.egresosPersonales, fmt: 'dinero', mejor: 'bajo' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Flujo neto', f: m => m.flujoNeto, fmt: 'dinero', mejor: 'alto' },
  { grupo: 'Finanzas', modulo: 'finanzas', nombre: 'Compras recibidas', f: m => m.compras, fmt: 'dinero', mejor: 'neutro' },
  { grupo: 'Producción', modulo: 'produccion', nombre: 'Unidades producidas', f: m => m.unidades, fmt: 'num', mejor: 'alto' },
  { grupo: 'Producción', modulo: 'produccion', nombre: 'Kilos producidos', f: m => m.kg, fmt: 'dec', mejor: 'alto' },
  { grupo: 'Producción', modulo: 'produccion', nombre: 'Unidades por parada', f: m => m.paradas ? m.unidades / m.paradas : null, fmt: 'dec', mejor: 'alto' },
  { grupo: 'Producción', modulo: 'produccion', nombre: 'Merma promedio', f: m => m.mermaPct, fmt: 'pct', mejor: 'bajo' },
  { grupo: 'Producción', modulo: 'produccion', nombre: 'Unidades por hora-persona', f: m => m.uHoraPersona, fmt: 'dec', mejor: 'alto' },
  { grupo: 'Producción', modulo: 'costos', nombre: 'Valor de producción a costo', f: m => m.valorProduccionCosto, fmt: 'dinero', mejor: 'neutro' },
  { grupo: 'Personal', modulo: 'personal', nombre: 'Horas trabajadas', f: m => m.horasTrabajadas, fmt: 'dec', mejor: 'neutro' },
  { grupo: 'Personal', modulo: 'finanzas', nombre: 'Costo de personal', f: m => m.costoPersonal, fmt: 'dinero', mejor: 'neutro' },
  { grupo: 'Personal', modulo: 'finanzas', nombre: 'Costo de personal por unidad', f: m => m.unidades && m.costoPersonal ? m.costoPersonal / m.unidades : null, fmt: 'dec', mejor: 'bajo' }
]

export function Indicadores() {
  const { puede } = useAuth()
  const H = hoy()
  const [mes, setMes] = useState(H.slice(0, 7))
  const [serie, setSerie] = useState<ResumenMes[]>([])
  const [umbral, setUmbral] = useState({ verde: 5, amarillo: 10 })
  const [cargando, setCargando] = useState(true)
  useEffect(() => { setCargando(true); Promise.all([metricasMensuales(mesesHasta(mes, 7)), cargarParametros().catch(() => ({}))]).then(([s, p]) => { setSerie(s); setUmbral({ verde: pNum(p, 'estab_verde_pct', 5), amarillo: pNum(p, 'estab_amarillo_pct', 10) }); setCargando(false) }) }, [mes])
  const defs = INDICADORES.filter(d => puede(d.modulo))
  const grupos = [...new Set(defs.map(d => d.grupo))]
  const filas = serie.length ? defs.map(d => ({ d, k: kpiSerie(serie, d.nombre, d.f, d.fmt, d.mejor) })) : []
  const cuenta = (t: string) => filas.filter(x => estadoKpi(x.k, umbral.verde, umbral.amarillo).txt === t).length

  return (
    <>
      <h1>Indicadores</h1>
      <div className="tarjeta"><div className="filtros"><label>Mes<input type="month" value={mes} max={H.slice(0, 7)} onChange={e => e.target.value && setMes(e.target.value)} /></label>
        <p className="suave" style={{ margin: 0, fontSize: 13 }}>Se compara con el mes anterior y con el promedio de los 6 meses previos. Estable: hasta {umbral.verde} % de diferencia; seguimiento: hasta {umbral.amarillo} %.</p></div></div>
      {cargando ? <p>Calculando…</p> : (
        <>
          <div className="kpis">
            <div className="kpi"><b>{cuenta('Estable') + cuenta('Mejora')}</b><span>estables o mejorando</span></div>
            <div className="kpi"><b>{cuenta('Seguimiento') + cuenta('Cambio fuerte') + cuenta('Cambio')}</b><span>en seguimiento</span></div>
            <div className="kpi alerta"><b>{cuenta('Desviación')}</b><span>con desviación</span></div>
            <div className="kpi"><b>{cuenta('Sin historia') + cuenta('Sin movimiento')}</b><span>sin datos suficientes</span></div>
          </div>
          {grupos.map(g => (
            <div className="tarjeta" key={g}><h2>{g}</h2><div className="tabla-env"><table className="tabla">
              <thead><tr><th>Indicador</th><th className="n">Este mes</th><th className="n">Mes anterior</th><th className="n">Promedio 6 meses</th><th className="n">Variación</th><th>Estado</th></tr></thead>
              <tbody>{filas.filter(x => x.d.grupo === g).map(({ d, k }) => { const e = estadoKpi(k, umbral.verde, umbral.amarillo); const v = variacion(k.valor, k.promedio ?? k.anterior)
                return <tr key={d.nombre}><td>{d.nombre}</td><td className="n"><b>{fmtValor(k.valor, k.fmt)}</b></td><td className="n">{fmtValor(k.anterior, k.fmt)}</td><td className="n">{fmtValor(k.promedio, k.fmt)}</td>
                  <td className="n">{v == null ? '—' : `${v > 0 ? '+' : ''}${fmtValor(v, 'pct')}`}</td><td><span className={`estado ${e.clase}`}>{e.txt}</span></td></tr> })}</tbody>
            </table></div></div>
          ))}
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Comparaciones históricas                                            */
/* ------------------------------------------------------------------ */
export function Historico() {
  const { puede } = useAuth()
  const H = hoy()
  const defs = INDICADORES.filter(d => puede(d.modulo))
  const [hasta, setHasta] = useState(H.slice(0, 7))
  const [n, setN] = useState(12)
  const [sel, setSel] = useState<string[]>(() => defs.slice(0, 2).map(d => d.nombre))
  const [serie, setSerie] = useState<ResumenMes[]>([])
  const [cargando, setCargando] = useState(true)
  useEffect(() => { setCargando(true); metricasMensuales(mesesHasta(hasta, n)).then(s => { setSerie(s); setCargando(false) }) }, [hasta, n])
  const elegidos = defs.filter(d => sel.includes(d.nombre))
  const mismoFmt = new Set(elegidos.map(d => d.fmt)).size <= 1

  return (
    <>
      <h1>Comparaciones históricas</h1>
      <div className="tarjeta">
        <div className="filtros">
          <label>Hasta el mes<input type="month" value={hasta} max={H.slice(0, 7)} onChange={e => e.target.value && setHasta(e.target.value)} /></label>
          <label>Período<select value={n} onChange={e => setN(Number(e.target.value))}><option value={6}>6 meses</option><option value={12}>12 meses</option><option value={24}>24 meses</option></select></label>
        </div>
        <div className="cal-leyenda">{defs.map(d => <button key={d.nombre} className={sel.includes(d.nombre) ? '' : 'apagado'} onClick={() => setSel(s => s.includes(d.nombre) ? s.filter(x => x !== d.nombre) : [...s, d.nombre].slice(-4))}>{d.nombre}</button>)}</div>
        <p className="suave" style={{ fontSize: 13 }}>Elige hasta 4 indicadores. Para comparar en un mismo gráfico conviene elegir indicadores de la misma unidad.</p>
      </div>
      {cargando ? <p>Calculando…</p> : (
        <div className="tarjeta">
          {mismoFmt ? <div className="grafico" dangerouslySetInnerHTML={{ __html: svgLineas(serie.map(m => corto(m.mes)), elegidos.map(d => ({ nombre: d.nombre, valores: serie.map(d.f) })), 260, 760) }} />
            : elegidos.map(d => <div key={d.nombre} className="grafico" dangerouslySetInnerHTML={{ __html: svgLineas(serie.map(m => corto(m.mes)), [{ nombre: d.nombre, valores: serie.map(d.f) }], 180, 760) }} />)}
          <div className="tabla-env"><table className="tabla">
            <thead><tr><th>Mes</th>{elegidos.map(d => <th key={d.nombre} className="n">{d.nombre}</th>)}</tr></thead>
            <tbody>{serie.map(m => <tr key={m.mes}><td>{mayus(nombreMes(m.mes))}</td>{elegidos.map(d => <td key={d.nombre} className="n">{fmtValor(d.f(m), d.fmt)}</td>)}</tr>)}
              <tr className="total"><td><b>Promedio</b></td>{elegidos.map(d => { const v = serie.map(d.f).filter((x): x is number => x != null); return <td key={d.nombre} className="n"><b>{v.length ? fmtValor(v.reduce((a, b) => a + b, 0) / v.length, d.fmt) : '—'}</b></td> })}</tr></tbody>
          </table></div>
          <button className="btn-claro" onClick={() => descargarCSV(`historico_${hasta}.csv`, [['Mes', ...elegidos.map(d => d.nombre)], ...serie.map(m => [m.mes, ...elegidos.map(d => { const v = d.f(m); return v == null ? null : r2(v) })])])}>Descargar Excel</button>
        </div>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Exportaciones a Excel                                               */
/* ------------------------------------------------------------------ */
type Exp = { nombre: string; tabla: string; fecha: string | null; modulo: string; columnas?: string }
const EXPORTS: Exp[] = [
  { nombre: 'Pedidos', tabla: 'v_pedidos', fecha: 'fecha_pedido', modulo: 'pedidos', columnas: 'numero,origen,cadena_nombre,sucursal_nombre,fecha_pedido,fecha_entrega,estado,unidades,subtotal,iva,total' },
  { nombre: 'Facturas', tabla: 'v_facturas', fecha: 'fecha_emision', modulo: 'finanzas', columnas: 'numero,pedido_numero,cadena_nombre,sucursal_nombre,fecha_emision,fecha_vencimiento,subtotal,iva,total,retencion_renta,retencion_iva,notas_credito,cobrado,saldo,estado' },
  { nombre: 'Ingresos y egresos', tabla: 'movimientos', fecha: 'fecha', modulo: 'finanzas' },
  { nombre: 'Cheques', tabla: 'cheques', fecha: 'fecha_emision', modulo: 'finanzas' },
  { nombre: 'Cuentas por pagar', tabla: 'v_cuentas_pagar', fecha: 'fecha_emision', modulo: 'finanzas' },
  { nombre: 'Registro de producción', tabla: 'produccion_registros', fecha: 'fecha', modulo: 'produccion' },
  { nombre: 'Plan de producción', tabla: 'produccion_ordenes', fecha: 'fecha', modulo: 'produccion' },
  { nombre: 'Lotes de producto terminado', tabla: 'producto_lotes', fecha: 'fecha_elaboracion', modulo: 'inventario' },
  { nombre: 'Movimientos de producto terminado', tabla: 'producto_movimientos', fecha: 'fecha', modulo: 'inventario' },
  { nombre: 'Movimientos de materiales', tabla: 'material_movimientos', fecha: 'fecha', modulo: 'inventario' },
  { nombre: 'Materiales y existencias', tabla: 'v_materiales', fecha: null, modulo: 'inventario' },
  { nombre: 'Visitas de percha', tabla: 'visitas', fecha: 'fecha', modulo: 'visitas' },
  { nombre: 'Devoluciones', tabla: 'v_devoluciones', fecha: 'fecha', modulo: 'devoluciones' },
  { nombre: 'Asistencia (jornadas)', tabla: 'v_jornadas', fecha: 'fecha', modulo: 'personal' },
  { nombre: 'Roles de pago', tabla: 'roles_pago', fecha: 'mes', modulo: 'finanzas' },
  { nombre: 'Controles de calidad', tabla: 'controles_calidad', fecha: 'fecha', modulo: 'calidad' },
  { nombre: 'Acciones correctivas', tabla: 'acciones_correctivas', fecha: null, modulo: 'calidad' },
  { nombre: 'Mantenimientos', tabla: 'mantenimientos', fecha: 'fecha_programada', modulo: 'maquinaria' }
]

export function Exportaciones() {
  const { puede } = useAuth()
  const H = hoy()
  const [desde, setDesde] = useState(`${mesAnterior(H)}-01`)
  const [hasta, setHasta] = useState(finMes(H.slice(0, 7)))
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const exportar = async (x: Exp) => {
    setTrabajando(x.nombre); setMsg(null)
    try {
      const filas: Record<string, unknown>[] = []
      for (let i = 0; i < 50; i++) {
        let q = supabase.from(x.tabla).select(x.columnas || '*').range(i * 1000, i * 1000 + 999)
        if (x.fecha) q = q.gte(x.fecha, desde).lte(x.fecha, hasta)
        const r = await q
        if (r.error) throw r.error
        filas.push(...((r.data || []) as unknown as Record<string, unknown>[]))
        if ((r.data || []).length < 1000) break
      }
      if (!filas.length) { setMsg({ t: 'error', m: `No hay datos de ${x.nombre.toLowerCase()} en esas fechas.` }); return }
      const cols = Object.keys(filas[0]).filter(c => !['creado_por', 'usuario'].includes(c))
      const val = (v: unknown) => v == null ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' ? v : String(v)
      descargarCSV(`${x.tabla}_${desde}_${hasta}.csv`, [cols, ...filas.map(f => cols.map(c => val(f[c])))])
      setMsg({ t: 'ok', m: `${x.nombre}: ${filas.length} filas descargadas.` })
    } catch (e) { setMsg({ t: 'error', m: errorTexto(e) }) } finally { setTrabajando(null) }
  }
  const lista = EXPORTS.filter(x => puede(x.modulo))

  return (
    <>
      <h1>Exportaciones</h1>
      <div className="tarjeta"><div className="filtros">
        <label>Desde<input type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
        <label>Hasta<input type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      </div><p className="suave" style={{ fontSize: 13 }}>Los archivos se abren en Excel. Sólo aparecen los datos que tu rol puede ver.</p></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tarjeta"><div className="tabla-env"><table className="tabla"><thead><tr><th>Datos</th><th>Filtro de fecha</th><th></th></tr></thead>
        <tbody>{lista.map(x => <tr key={x.tabla}><td>{x.nombre}</td><td className="suave">{x.fecha ? 'Sí' : 'Todo'}</td>
          <td><button className="btn-claro chico" disabled={!!trabajando} onClick={() => exportar(x)}>{trabajando === x.nombre ? 'Descargando…' : 'Descargar Excel'}</button></td></tr>)}</tbody>
      </table></div></div>
    </>
  )
}
