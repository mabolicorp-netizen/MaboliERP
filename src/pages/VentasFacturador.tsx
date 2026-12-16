import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errorTexto, fecha, dinero } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Vacio, cant } from '../components/ui'
import { textoPdf } from '../lib/pdfPedido'
import { leerVentas, normalizarDescripcion, type ReporteVentas } from '../lib/pdfVentas'
import { svgBarras } from '../lib/graficos'

type Prod = { id: string; nombre_comercial: string; categoria_id: string | null }
type Cad = { id: string; nombre: string; ruc: string | null }
type Fila = { mes: string; fecha: string; numero: string; cliente: string; cadena_id: string | null; cadena_nombre: string | null; producto_id: string | null; nombre_comercial: string | null; descripcion: string; cantidad: number; total: number }
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const r2 = (n: number) => Math.round(n * 100) / 100

export default function VentasFacturador() {
  const { puede } = useAuth()
  const editar = puede('finanzas', true)
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error' | 'info'; m: string } | null>(null)
  const [vista, setVista] = useState<'producto' | 'cliente' | 'mes'>('producto')
  const [importar, setImportar] = useState(false)

  const cargar = useCallback(async () => {
    const todas: Fila[] = []
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabase.from('v_ventas_facturador').select('mes,fecha,numero,cliente,cadena_id,cadena_nombre,producto_id,nombre_comercial,descripcion,cantidad,total')
        .gte('fecha', `${anio}-01-01`).lte('fecha', `${anio}-12-31`).order('fecha').range(desde, desde + 999)
      if (error) { setMsg({ t: 'error', m: errorTexto(error) }); break }
      todas.push(...(data as Fila[]).map(f => ({ ...f, cantidad: Number(f.cantidad), total: Number(f.total) })))
      if ((data || []).length !== 1000 || desde > 50000) break
    }
    setFilas(todas)
  }, [anio])
  useEffect(() => { cargar() }, [cargar])

  const res = useMemo(() => {
    const f = filas || []
    const total = f.reduce((a, x) => a + x.total, 0), unidades = f.reduce((a, x) => a + x.cantidad, 0)
    const facturas = new Set(f.map(x => x.numero)).size
    const agrupar = (clave: (x: Fila) => string, detalle?: (x: Fila) => string | null) => {
      const m = new Map<string, { k: string; d: string | null; u: number; v: number; n: Set<string> }>()
      for (const x of f) { const k = clave(x); const g = m.get(k) || { k, d: detalle ? detalle(x) : null, u: 0, v: 0, n: new Set() }; g.u += x.cantidad; g.v += x.total; g.n.add(x.numero); m.set(k, g) }
      return [...m.values()].sort((a, b) => b.v - a.v)
    }
    const porMes = MESES.map((_, i) => f.filter(x => Number(x.fecha.slice(5, 7)) === i + 1).reduce((a, x) => a + x.total, 0))
    return { total, unidades, facturas, sinProducto: f.filter(x => !x.producto_id).length,
      producto: agrupar(x => x.nombre_comercial || `¿? ${x.descripcion}`), cliente: agrupar(x => x.cliente, x => x.cadena_nombre), porMes }
  }, [filas])

  const lista = vista === 'producto' ? res.producto : vista === 'cliente' ? res.cliente : null
  return (
    <>
      <div className="encabezado"><h1>Ventas del facturador</h1>
        <div className="acciones">
          <select value={anio} onChange={e => setAnio(Number(e.target.value))} aria-label="Año">{[0, 1, 2].map(i => new Date().getFullYear() - i).map(a => <option key={a}>{a}</option>)}</select>
          {editar && <button className="btn" onClick={() => setImportar(true)}>Cargar reporte PDF</button>}
        </div></div>
      <p className="nota">Facturas emitidas en tu facturador. Sirven para ver qué y a quién vendes; no crean cuentas por cobrar.</p>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {importar && <Importar cerrar={(m) => { setImportar(false); if (m) { setMsg({ t: 'ok', m }); cargar() } }} />}
      {filas == null ? <p>Cargando…</p> : !filas.length ? <Vacio>No hay ventas cargadas de {anio}. {editar ? 'Pulsa "Cargar reporte PDF" y elige el "Reporte Ventas Detallado" del facturador.' : ''}</Vacio> : <>
        <div className="kpis">
          <div className="kpi"><b>{dinero(res.total)}</b><span>vendido en {anio}</span></div>
          <div className="kpi"><b>{cant(res.unidades, 0)}</b><span>unidades</span></div>
          <div className="kpi"><b>{res.facturas}</b><span>facturas</span></div>
          <div className="kpi"><b>{dinero(r2(res.facturas ? res.total / res.facturas : 0))}</b><span>promedio por factura</span></div>
        </div>
        {res.sinProducto > 0 && <Aviso tipo="info">{res.sinProducto} línea(s) no están enlazadas a un producto del catálogo. Vuelve a cargar el reporte para enlazarlas.</Aviso>}
        <section className="tarjeta"><h2>Ventas por mes</h2>
          <div className="grafico" dangerouslySetInnerHTML={{ __html: svgBarras(MESES, [{ nombre: 'Ventas ($)', valores: res.porMes.map(r2) }]) }} />
        </section>
        <div className="pestanas">
          <button className={vista === 'producto' ? 'sel' : ''} onClick={() => setVista('producto')}>Por producto</button>
          <button className={vista === 'cliente' ? 'sel' : ''} onClick={() => setVista('cliente')}>Por cliente</button>
          <button className={vista === 'mes' ? 'sel' : ''} onClick={() => setVista('mes')}>Por mes</button>
        </div>
        <div className="tarjeta tabla-env">
          {lista ? <table className="tabla apilable"><thead><tr><th>{vista === 'producto' ? 'Producto' : 'Razón social'}</th><th className="n">Unidades</th><th className="n">Ventas</th><th className="n">%</th><th className="n">{vista === 'producto' ? 'Precio prom.' : 'Facturas'}</th></tr></thead><tbody>
            {lista.map(g => <tr key={g.k}><td data-l={vista === 'producto' ? 'Producto' : 'Razón social'}><b>{g.k}</b>{g.d && <div className="detalle">{g.d}</div>}</td><td data-l="Unidades" className="n">{cant(g.u, 0)}</td>
              <td data-l="Ventas" className="n">{dinero(g.v)}</td><td data-l="%" className="n">{res.total ? cant(g.v * 100 / res.total, 1) : 0}%</td>
              <td data-l={vista === 'producto' ? 'Precio prom.' : 'Facturas'} className="n">{vista === 'producto' ? dinero(r2(g.u ? g.v / g.u : 0)) : g.n.size}</td></tr>)}
          </tbody></table>
            : <table className="tabla apilable"><thead><tr><th>Mes</th><th className="n">Ventas</th><th className="n">Unidades</th><th className="n">Facturas</th></tr></thead><tbody>
              {MESES.map((m, i) => { const f = filas.filter(x => Number(x.fecha.slice(5, 7)) === i + 1); if (!f.length) return null
                return <tr key={m}><td data-l="Mes"><b>{m} {anio}</b></td><td data-l="Ventas" className="n">{dinero(f.reduce((a, x) => a + x.total, 0))}</td>
                  <td data-l="Unidades" className="n">{cant(f.reduce((a, x) => a + x.cantidad, 0), 0)}</td><td data-l="Facturas" className="n">{new Set(f.map(x => x.numero)).size}</td></tr> })}
            </tbody></table>}
        </div>
        <p className="nota">Última factura cargada: {fecha(filas[filas.length - 1].fecha)}.</p>
      </>}
    </>
  )
}

/** Cargar el "Reporte Ventas Detallado": enlaza productos y clientes antes de guardar */
function Importar({ cerrar }: { cerrar: (m?: string) => void }) {
  const [rep, setRep] = useState<ReporteVentas | null>(null)
  const [prods, setProds] = useState<Prod[]>([])
  const [cads, setCads] = useState<Cad[]>([])
  const [alias, setAlias] = useState<Record<string, string>>({})        // texto normalizado → producto
  const [rucs, setRucs] = useState<Record<string, string>>({})          // ruc → cadena
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    Promise.all([supabase.from('productos').select('id,nombre_comercial,categoria_id').order('nombre_comercial'), supabase.from('cadenas').select('id,nombre,ruc').order('nombre'),
      supabase.from('producto_alias').select('texto,producto_id')]).then(([p, c, a]) => {
      const ps = (p.data || []) as Prod[]; setProds(ps); setCads((c.data || []) as Cad[])
      const m: Record<string, string> = {}
      for (const x of ps) m[normalizarDescripcion(x.nombre_comercial)] = x.id
      for (const x of a.data || []) m[x.texto] = x.producto_id
      setAlias(m)
      setRucs(Object.fromEntries((c.data || []).filter(x => x.ruc).map(x => [x.ruc!, x.id])))
    })
  }, [])
  async function leer(file?: File) {
    if (!file) return
    setMsg(''); setOcupado(true)
    try { const r = leerVentas(await textoPdf(await file.arrayBuffer())); if (!r.docs.length) setMsg('No encontré facturas en este PDF. ¿Es el "Reporte Ventas Detallado"?'); setRep(r) }
    catch (e) { setMsg('No se pudo leer el PDF: ' + errorTexto(e)) }
    setOcupado(false)
  }
  const textos = useMemo(() => {
    const m = new Map<string, { ejemplo: string; u: number }>()
    for (const d of rep?.docs || []) for (const l of d.lineas) { const k = normalizarDescripcion(l.descripcion); const g = m.get(k) || { ejemplo: l.descripcion, u: 0 }; g.u += l.cantidad; m.set(k, g) }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]))
  }, [rep])
  const clientes = useMemo(() => {
    const m = new Map<string, { nombre: string; n: number }>()
    for (const d of rep?.docs || []) { const k = d.ruc || d.cliente; const g = m.get(k) || { nombre: d.cliente, n: 0 }; g.n++; m.set(k, g) }
    return [...m].sort((a, b) => b[1].n - a[1].n)
  }, [rep])
  const faltan = textos.filter(([k]) => !alias[k]).length
  async function guardar() {
    if (!rep) return
    setOcupado(true); setMsg('')
    // Guardar los enlaces nuevos de productos y el RUC de los clientes
    const nuevos = textos.filter(([k]) => alias[k]).map(([k]) => ({ texto: k, producto_id: alias[k] }))
    const a = await supabase.from('producto_alias').upsert(nuevos)
    if (a.error) { setOcupado(false); return setMsg(errorTexto(a.error)) }
    for (const [ruc, cid] of Object.entries(rucs)) {
      const c = cads.find(x => x.id === cid)
      if (c && c.ruc !== ruc && /^\d{10,13}$/.test(ruc) && ruc !== '9999999999999' && !c.ruc) await supabase.from('cadenas').update({ ruc }).eq('id', cid)
    }
    const docs = rep.docs.map(d => ({ numero: d.numero, tipo: d.tipo, fecha: d.fecha, cliente: d.cliente, ruc: d.ruc, cadena_id: rucs[d.ruc || d.cliente] || null,
      lineas: d.lineas.map(l => ({ ...l, producto_id: alias[normalizarDescripcion(l.descripcion)] || null })) }))
    let tot = { nuevos: 0, repetidos: 0, lineas: 0 }
    for (let i = 0; i < docs.length; i += 25) {
      const { data, error } = await supabase.rpc('ventas_importar', { p_docs: docs.slice(i, i + 25) })
      if (error) { setOcupado(false); return setMsg(errorTexto(error)) }
      tot = { nuevos: tot.nuevos + data.nuevos, repetidos: tot.repetidos + data.repetidos, lineas: tot.lineas + data.lineas }
    }
    await supabase.rpc('ventas_reenlazar')
    setOcupado(false)
    cerrar(`Listo: ${tot.nuevos} facturas nuevas (${tot.lineas} líneas)${tot.repetidos ? `; ${tot.repetidos} ya estaban y no se duplicaron` : ''}.`)
  }
  const total = rep ? rep.docs.reduce((a, d) => a + d.lineas.reduce((s, l) => s + l.total, 0), 0) : 0
  return <section className="tarjeta form">
    <h2>Cargar "Reporte Ventas Detallado"</h2>
    <p className="nota">En tu facturador saca el reporte de ventas detallado en PDF (el período que quieras). Si una factura ya estaba cargada, no se repite.</p>
    <input type="file" accept="application/pdf" onChange={e => leer(e.target.files?.[0])} disabled={ocupado} />
    {ocupado && !rep && <p>Leyendo…</p>}
    {msg && <Aviso tipo="error">{msg}</Aviso>}
    {rep && rep.docs.length > 0 && <>
      <Aviso tipo={rep.totalReporte != null && Math.abs(rep.totalReporte - total) > 1 ? 'error' : 'ok'}>
        {rep.docs.length} facturas del {fecha(rep.desde)} al {fecha(rep.hasta)} · {dinero(total)}{rep.totalReporte != null ? ` (el reporte dice ${dinero(rep.totalReporte)})` : ''}
      </Aviso>
      {rep.avisos.map(a => <p key={a} className="nota">⚠ {a}</p>)}
      <h3>Productos ({textos.length}){faltan ? ` · ${faltan} por enlazar` : ' · todos enlazados ✓'}</h3>
      <table className="tabla compacta"><thead><tr><th>Así sale en el facturador</th><th className="n">Unid.</th><th>Producto del sistema</th></tr></thead><tbody>
        {textos.map(([k, g]) => <tr key={k} className={alias[k] ? '' : 'alerta'}><td>{g.ejemplo}</td><td className="n">{cant(g.u, 0)}</td>
          <td><select value={alias[k] || ''} onChange={e => setAlias({ ...alias, [k]: e.target.value })} aria-label={`Producto para ${g.ejemplo}`}>
            <option value="">— sin enlazar —</option>{prods.map(p => <option key={p.id} value={p.id}>{p.nombre_comercial}</option>)}</select></td></tr>)}
      </tbody></table>
      <h3>Clientes</h3>
      <table className="tabla compacta"><thead><tr><th>Cliente en el facturador</th><th className="n">Facturas</th><th>Cliente del sistema</th></tr></thead><tbody>
        {clientes.map(([k, g]) => <tr key={k}><td>{g.nombre}<div className="detalle">{k}</div></td><td className="n">{g.n}</td>
          <td><select value={rucs[k] || ''} onChange={e => setRucs({ ...rucs, [k]: e.target.value })} aria-label={`Cliente para ${g.nombre}`}>
            <option value="">— sólo guardar el nombre —</option>{cads.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></td></tr>)}
      </tbody></table>
      {faltan > 0 && <p className="nota">Los productos sin enlazar se guardan igual con su nombre; si falta alguno en el catálogo, créalo en Catálogo visual y vuelve a cargar el reporte.</p>}
    </>}
    <div className="acciones">
      <button className="btn-claro" onClick={() => cerrar()}>Cancelar</button>
      {rep && rep.docs.length > 0 && <button className="btn" disabled={ocupado} onClick={guardar}>{ocupado ? 'Guardando…' : `Guardar ${rep.docs.length} facturas`}</button>}
    </div>
  </section>
}
