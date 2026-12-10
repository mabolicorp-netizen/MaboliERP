import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, cant, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import { ESTADO_OC, cargarFormulas, cargarParametros, consumoTeorico, pNum } from '../lib/produccion'
import type { Proveedor } from './Proveedores'

type Mat = { id: string; nombre: string; unidad: string; unidad_compra: string | null; factor_compra: number; stock: number; stock_minimo: number; tipo: string; activo: boolean }
type PM = { proveedor_id: string; material_id: string; precio: number | null }
type OC = { id: string; numero: number; proveedor_id: string; proveedor_nombre: string; credito_dias: number; fecha: string; fecha_esperada: string | null; estado: string; notas: string | null; total: number; items: number; pendiente: number }
type Item = { id: string; orden_id: string; material_id: string; cantidad: number; precio_unitario: number; recibido: number }
type Recep = { id: string; orden_id: string; fecha: string; factura: string | null; factura_path: string | null; vence_pago: string | null; total: number; nota: string | null }

const unidadCompra = (m?: Mat) => m?.unidad_compra || m?.unidad || ''
const estadoClase = (e: string) => e === 'recibida' ? 'ok' : e === 'parcial' ? 'aviso' : e === 'cancelada' ? 'cancelado' : e === 'enviada' ? 'recibido' : ''

// ---------------------------------------------------------------- Sugeridos
export function SugeridosCompra() {
  const { puede } = useAuth()
  const editar = puede('compras', true)
  const [filas, setFilas] = useState<{ m: Mat; necesidad: number; detalle: string; cantidad: number; proveedor: string; precio: number; sel: boolean }[]>([])
  const [provs, setProvs] = useState<Proveedor[]>([])
  const [pm, setPm] = useState<PM[]>([])
  const [dias, setDias] = useState(14)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async () => {
    setCargando(true)
    const par = await cargarParametros()
    const cobertura = pNum(par, 'dias_cobertura_compra', 14); setDias(cobertura)
    const H = hoy()
    const [m, r, pr, po, pv, pmat, f] = await Promise.all([
      supabase.from('v_materiales').select('id,nombre,unidad,unidad_compra,factor_compra,stock,stock_minimo,tipo,activo').eq('activo', true).order('nombre'),
      supabase.from('v_material_reservas').select('material_id,reservado'),
      supabase.from('v_material_por_recibir').select('material_id,por_recibir'),
      supabase.from('produccion_ordenes').select('producto_id,receta_version_id,paradas,unidades_plan,fecha').eq('estado', 'planificada').gte('fecha', H).lte('fecha', sumarDias(H, cobertura)),
      supabase.from('proveedores').select('*').eq('activo', true).order('nombre'),
      supabase.from('proveedor_materiales').select('proveedor_id,material_id,precio'),
      cargarFormulas()
    ])
    const err = [m, r, pr, po, pv, pmat].find(x => x.error)?.error
    if (err) { setMsg({ t: 'error', m: errorTexto(err) }); setCargando(false); return }
    const res: Record<string, number> = {}, rec: Record<string, number> = {}, plan: Record<string, number> = {}
    for (const x of r.data || []) res[x.material_id] = Number(x.reservado)
    for (const x of pr.data || []) rec[x.material_id] = Number(x.por_recibir)
    for (const o of po.data || []) for (const [k, q] of Object.entries(consumoTeorico(f, o.receta_version_id, o.producto_id, Number(o.paradas), o.unidades_plan))) plan[k] = (plan[k] || 0) + q
    const precios = (pmat.data || []) as PM[]
    setProvs((pv.data || []) as Proveedor[]); setPm(precios)
    const out = []
    for (const x of (m.data || []) as Mat[]) {
      const nec = (res[x.id] || 0) + (plan[x.id] || 0) + Number(x.stock_minimo) - Number(x.stock) - (rec[x.id] || 0)
      if (nec <= 0.0005) continue
      const opciones = precios.filter(p => p.material_id === x.id).sort((a, b) => Number(a.precio ?? 1e12) - Number(b.precio ?? 1e12))
      const det = [res[x.id] && `reservado ${cant(res[x.id])}`, plan[x.id] && `plan ${cant(plan[x.id])}`, `mínimo ${cant(x.stock_minimo)}`, `stock ${cant(x.stock)}`, rec[x.id] && `por llegar ${cant(rec[x.id])}`].filter(Boolean).join(' · ')
      out.push({ m: x, necesidad: nec, detalle: det, cantidad: Math.ceil(nec / Number(x.factor_compra)), proveedor: opciones[0]?.proveedor_id || '', precio: Number(opciones[0]?.precio ?? 0), sel: true })
    }
    setFilas(out); setCargando(false)
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const set = (i: number, cambio: Partial<typeof filas[number]>) => setFilas(filas.map((f, j) => j === i ? { ...f, ...cambio } : f))
  async function crear() {
    const elegidas = filas.filter(f => f.sel && f.cantidad > 0)
    if (!elegidas.length) { setMsg({ t: 'error', m: 'Marca al menos un material con cantidad.' }); return }
    const sinProv = elegidas.filter(f => !f.proveedor)
    if (sinProv.length) { setMsg({ t: 'error', m: `Elige proveedor para: ${sinProv.map(f => f.m.nombre).join(', ')}.` }); return }
    const grupos = new Map<string, typeof elegidas>()
    for (const f of elegidas) grupos.set(f.proveedor, [...(grupos.get(f.proveedor) || []), f])
    const creadas: number[] = []
    for (const [prov, lineas] of grupos) {
      const p = provs.find(x => x.id === prov)
      const o = await supabase.from('ordenes_compra').insert({ proveedor_id: prov, fecha_esperada: p?.entrega_dias != null ? sumarDias(hoy(), p.entrega_dias) : null, notas: 'Desde sugeridos de compra' }).select('id,numero').single()
      if (o.error) { setMsg({ t: 'error', m: errorTexto(o.error) }); return }
      const it = await supabase.from('orden_compra_items').insert(lineas.map(l => ({ orden_id: o.data.id, material_id: l.m.id, cantidad: l.cantidad, precio_unitario: l.precio || 0 })))
      if (it.error) { setMsg({ t: 'error', m: errorTexto(it.error) }); return }
      creadas.push(o.data.numero)
    }
    setMsg({ t: 'ok', m: `Se crearon ${creadas.length} órdenes de compra en borrador (N° ${creadas.join(', ')}). Revísalas en Órdenes de compra y márcalas como enviadas.` })
    cargar()
  }
  const total = filas.filter(f => f.sel).reduce((a, f) => a + f.cantidad * f.precio, 0)
  return (
    <>
      <div className="encabezado"><h1>Sugeridos de compra</h1><button className="btn-claro" onClick={cargar}>Actualizar</button></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <p className="nota">Cuenta lo reservado por la producción aprobada, lo planificado para los próximos {dias} días y el stock mínimo, y resta lo que hay en bodega y lo que ya está pedido.</p>
      <div className="tarjeta tabla-env">
        {cargando ? <p>Calculando…</p> : filas.length ? <table className="tabla apilable"><thead><tr><th></th><th>Material</th><th className="n">Falta</th><th className="n">Comprar</th><th>Proveedor</th><th className="n">Precio</th><th className="n">Subtotal</th></tr></thead><tbody>
          {filas.map((f, i) => <tr key={f.m.id}>
            <td><input type="checkbox" checked={f.sel} onChange={e => set(i, { sel: e.target.checked })} aria-label={`Incluir ${f.m.nombre}`} /></td>
            <td data-l="Material"><b>{f.m.nombre}</b><div className="detalle">{f.detalle} ({f.m.unidad})</div></td>
            <td data-l="Falta" className="n alerta">{cant(f.necesidad)} {f.m.unidad}</td>
            <td data-l="Comprar" className="n"><input type="number" min="0" step="any" className="num" value={f.cantidad} onChange={e => set(i, { cantidad: Number(e.target.value) })} aria-label="Cantidad a comprar" /> {unidadCompra(f.m)}</td>
            <td data-l="Proveedor"><select value={f.proveedor} onChange={e => { const pr = pm.find(p => p.proveedor_id === e.target.value && p.material_id === f.m.id); set(i, { proveedor: e.target.value, precio: Number(pr?.precio ?? f.precio) }) }} aria-label="Proveedor">
              <option value="">— Elige —</option>{provs.map(p => { const pr = pm.find(x => x.proveedor_id === p.id && x.material_id === f.m.id); return <option key={p.id} value={p.id}>{p.nombre}{pr?.precio != null ? ` · ${dinero(pr.precio)}` : ''}</option> })}</select></td>
            <td data-l="Precio" className="n"><input type="number" min="0" step="0.0001" className="num" value={f.precio} onChange={e => set(i, { precio: Number(e.target.value) })} aria-label="Precio" /></td>
            <td data-l="Subtotal" className="n">{dinero(Math.round(f.cantidad * f.precio * 100) / 100)}</td>
          </tr>)}
        </tbody></table> : <Vacio>No hace falta comprar nada por ahora.</Vacio>}
      </div>
      {filas.length > 0 && editar && <div className="acciones"><b>Total estimado: {dinero(Math.round(total * 100) / 100)}</b>
        <Confirmar texto="Crear órdenes de compra" clase="btn" pregunta="¿Crear una orden por proveedor?" accion={crear} /></div>}
    </>
  )
}

// ---------------------------------------------------------------- Órdenes
export function OrdenesCompra({ recepcion = false }: { recepcion?: boolean }) {
  const { puede } = useAuth()
  const editar = puede('compras', true)
  const [ocs, setOcs] = useState<OC[]>([])
  const [provs, setProvs] = useState<Proveedor[]>([])
  const [mats, setMats] = useState<Mat[]>([])
  const [recs, setRecs] = useState<Recep[]>([])
  const [estado, setEstado] = useState(recepcion ? 'por_recibir' : '')
  const [sel, setSel] = useState<OC | null>(null)
  const [nueva, setNueva] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)

  const cargar = useCallback(async () => {
    const [o, p, m, r] = await Promise.all([
      supabase.from('v_ordenes_compra').select('*').order('numero', { ascending: false }).limit(300),
      supabase.from('proveedores').select('*').order('nombre'),
      supabase.from('materiales').select('id,nombre,unidad,unidad_compra,factor_compra,stock_minimo,tipo,activo').order('nombre'),
      supabase.from('recepciones').select('*').order('creado', { ascending: false }).limit(recepcion ? 30 : 300)
    ])
    if (o.error) { setMsg({ t: 'error', m: errorTexto(o.error) }); return }
    setOcs(o.data as OC[]); setProvs((p.data || []) as Proveedor[]); setMats((m.data || []) as Mat[]); setRecs((r.data || []) as Recep[])
    setSel(s => s ? (o.data as OC[]).find(x => x.id === s.id) || null : null)
  }, [recepcion])
  useEffect(() => { cargar() }, [cargar])

  const vista = ocs.filter(o => estado === 'por_recibir' ? ['enviada', 'parcial'].includes(o.estado) : !estado || o.estado === estado)
  async function crear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const p = provs.find(x => x.id === d.get('proveedor_id'))
    const r = await supabase.from('ordenes_compra').insert({ proveedor_id: d.get('proveedor_id'), fecha_esperada: txt(d.get('fecha_esperada')) || (p?.entrega_dias != null ? sumarDias(hoy(), p.entrega_dias) : null), notas: txt(d.get('notas')) }).select('id').single()
    if (r.error) { setMsg({ t: 'error', m: errorTexto(r.error) }); return }
    setNueva(false); await cargar()
    const { data } = await supabase.from('v_ordenes_compra').select('*').eq('id', r.data.id).single()
    if (data) setSel(data as OC)
  }
  const porPagar = recs.filter(r => r.vence_pago && r.vence_pago >= hoy()).reduce((a, r) => a + Number(r.total), 0)

  return (
    <>
      <div className="encabezado"><h1>{recepcion ? 'Recepción de materiales' : 'Órdenes de compra'}</h1>
        {editar && !recepcion && <button className="btn" onClick={() => setNueva(true)}>+ Nueva orden</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{ocs.filter(o => o.estado === 'borrador').length}</b><span>en borrador</span></div>
        <div className={`kpi ${ocs.some(o => ['enviada', 'parcial'].includes(o.estado) && o.fecha_esperada && o.fecha_esperada < hoy()) ? 'alerta' : ''}`}><b>{ocs.filter(o => ['enviada', 'parcial'].includes(o.estado)).length}</b><span>por recibir</span></div>
        <div className="kpi"><b style={{ fontSize: 26 }}>{dinero(Math.round(porPagar * 100) / 100)}</b><span>facturas recibidas aún en plazo de crédito</span></div>
      </div>
      <div className="tarjeta filtros">
        <select value={estado} onChange={e => setEstado(e.target.value)} aria-label="Estado"><option value="">Todas</option><option value="por_recibir">Por recibir</option>
          {Object.entries(ESTADO_OC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <div className="tarjeta tabla-env">
        {vista.length ? <table className="tabla apilable"><thead><tr><th>N°</th><th>Proveedor</th><th>Fecha</th><th>Llega</th><th className="n">Total</th><th>Estado</th><th></th></tr></thead><tbody>
          {vista.map(o => <tr key={o.id}>
            <td data-l="N°"><b>OC-{o.numero}</b></td><td data-l="Proveedor">{o.proveedor_nombre}<div className="detalle">{o.items} líneas</div></td>
            <td data-l="Fecha" className="nw">{fecha(o.fecha)}</td>
            <td data-l="Llega" className={`nw ${['enviada', 'parcial'].includes(o.estado) && o.fecha_esperada && o.fecha_esperada < hoy() ? 'alerta' : ''}`}>{fecha(o.fecha_esperada)}</td>
            <td data-l="Total" className="n">{dinero(o.total)}</td>
            <td data-l="Estado"><span className={`estado ${estadoClase(o.estado)}`}>{ESTADO_OC[o.estado]}</span></td>
            <td><button className={recepcion && ['enviada', 'parcial'].includes(o.estado) ? 'btn chico-b' : 'btn-claro chico'} onClick={() => setSel(o)}>{recepcion && ['enviada', 'parcial'].includes(o.estado) ? 'Recibir' : 'Ver'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>{recepcion ? 'No hay compras esperando llegar. Las órdenes aparecen aquí cuando se marcan como enviadas.' : 'No hay órdenes de compra.'}</Vacio>}
      </div>
      {recepcion && recs.length > 0 && <div className="tarjeta tabla-env"><h2>Últimas recepciones</h2><Recepciones recs={recs} ocs={ocs} /></div>}

      <Modal titulo="Nueva orden de compra" abierto={nueva} cerrar={() => setNueva(false)}>
        <form className="form" onSubmit={crear}><div className="grid2">
          <Campo label="Proveedor"><select name="proveedor_id" required><option value="">— Elige —</option>{provs.filter(p => p.activo).map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></Campo>
          <Campo label="Fecha esperada" ayuda="Vacío = según días de entrega del proveedor"><input name="fecha_esperada" type="date" /></Campo>
          <Campo label="Notas"><input name="notas" /></Campo></div>
          {!provs.length && <Aviso>Primero registra un proveedor en Compras → Proveedores.</Aviso>}
          <div className="acciones"><button className="btn">Crear</button></div></form>
      </Modal>
      <Modal titulo={sel ? `OC-${sel.numero} · ${sel.proveedor_nombre}` : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={860}>
        {sel && <DetalleOC oc={sel} mats={mats} prov={provs.find(p => p.id === sel.proveedor_id)} recs={recs.filter(r => r.orden_id === sel.id)} editar={editar}
          recibir={recepcion} listo={(t) => { if (t) setMsg({ t: 'ok', m: t }); cargar() }} cerrar={() => setSel(null)} />}
      </Modal>
    </>
  )
}

export const RecepcionCompras = () => <OrdenesCompra recepcion />

function Recepciones({ recs, ocs }: { recs: Recep[]; ocs?: OC[] }) {
  async function abrir(path: string) {
    const { data } = await supabase.storage.from('documentos').createSignedUrl(path, 120)
    if (data) window.open(data.signedUrl, '_blank', 'noopener')
  }
  return <table className="tabla apilable"><thead><tr><th>Fecha</th>{ocs && <th>Orden</th>}<th>Factura</th><th className="n">Total</th><th>Vence pago</th><th></th></tr></thead><tbody>
    {recs.map(r => { const o = ocs?.find(x => x.id === r.orden_id); return <tr key={r.id}><td data-l="Fecha" className="nw">{fecha(r.fecha)}</td>
      {ocs && <td data-l="Orden">{o ? `OC-${o.numero} · ${o.proveedor_nombre}` : '—'}</td>}
      <td data-l="Factura">{r.factura || '—'}{r.nota && <div className="detalle">{r.nota}</div>}</td><td data-l="Total" className="n">{dinero(r.total)}</td>
      <td data-l="Vence pago" className="nw">{fecha(r.vence_pago)}</td>
      <td>{r.factura_path && <button className="btn-claro chico" onClick={() => abrir(r.factura_path!)}>Ver factura</button>}</td></tr> })}
  </tbody></table>
}

function DetalleOC({ oc, mats, prov, recs, editar, recibir, listo, cerrar }: {
  oc: OC; mats: Mat[]; prov?: Proveedor; recs: Recep[]; editar: boolean; recibir: boolean; listo: (t?: string) => void; cerrar: () => void
}) {
  const [items, setItems] = useState<Item[]>([])
  const [msg, setMsg] = useState('')
  const [rec, setRec] = useState<Record<string, { cantidad: string; lote: string; vencimiento: string }>>({})
  const [archivo, setArchivo] = useState<File | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const cambiable = editar && ['borrador', 'enviada'].includes(oc.estado)
  const puedeRecibir = editar && ['enviada', 'parcial', 'borrador'].includes(oc.estado)
  const [modoRecibir, setModoRecibir] = useState(recibir && ['enviada', 'parcial'].includes(oc.estado))

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('orden_compra_items').select('*').eq('orden_id', oc.id)
    if (error) setMsg(errorTexto(error)); setItems((data || []) as Item[])
  }, [oc.id])
  useEffect(() => { cargar() }, [cargar])
  const mat = (id: string) => mats.find(m => m.id === id)
  const total = useMemo(() => items.reduce((a, i) => a + Number(i.cantidad) * Number(i.precio_unitario), 0), [items])

  async function actualizar(i: Item, cambio: Partial<Item>) {
    const { error } = await supabase.from('orden_compra_items').update(cambio).eq('id', i.id)
    if (error) setMsg(errorTexto(error)); else { cargar(); listo() }
  }
  async function quitar(i: Item) {
    const { error } = await supabase.from('orden_compra_items').delete().eq('id', i.id)
    if (error) setMsg(errorTexto(error)); else { cargar(); listo() }
  }
  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, d = new FormData(form)
    const { error } = await supabase.from('orden_compra_items').insert({ orden_id: oc.id, material_id: d.get('material_id'), cantidad: num(d.get('cantidad')), precio_unitario: num(d.get('precio')) ?? 0 })
    if (error) setMsg(errorTexto(error)); else { form.reset(); cargar(); listo() }
  }
  async function estado(e: string, t: string) {
    const { error } = await supabase.from('ordenes_compra').update({ estado: e }).eq('id', oc.id)
    if (error) setMsg(errorTexto(error)); else listo(t)
  }
  function textoPedido() {
    const l = items.map(i => `• ${cant(i.cantidad)} ${unidadCompra(mat(i.material_id))} de ${mat(i.material_id)?.nombre}`).join('\n')
    const t = `Hola${prov?.contacto ? ' ' + prov.contacto : ''}, le saluda Maboli. Quisiéramos pedir (orden OC-${oc.numero}):\n${l}\n${oc.fecha_esperada ? `Para el ${fecha(oc.fecha_esperada)}. ` : ''}Gracias.`
    navigator.clipboard?.writeText(t).then(() => setMsg('Texto copiado. Pégalo en WhatsApp o en un correo.'), () => setMsg(t))
  }
  async function registrarRecepcion(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const lineas = items.map(i => ({ item_id: i.id, cantidad: Number(rec[i.id]?.cantidad ?? Math.max(0, i.cantidad - i.recibido)), lote: rec[i.id]?.lote || '', vencimiento: rec[i.id]?.vencimiento || '' }))
      .filter(l => l.cantidad > 0)
    if (!lineas.length) { setMsg('Escribe al menos una cantidad recibida.'); return }
    setOcupado(true); setMsg('')
    let path: string | null = null
    if (archivo) {
      path = `facturas/oc-${oc.numero}/${Date.now()}-${archivo.name.replace(/[^\w.-]+/g, '_')}`
      const up = await supabase.storage.from('documentos').upload(path, archivo, { contentType: archivo.type })
      if (up.error) { setOcupado(false); setMsg('No se pudo subir la factura: ' + errorTexto(up.error)); return }
    }
    const { error } = await supabase.rpc('compra_recibir', { p_orden: oc.id, p_items: lineas, p_factura: txt(d.get('factura')), p_fecha: txt(d.get('fecha')), p_factura_path: path, p_nota: txt(d.get('nota')) })
    setOcupado(false)
    if (error) { setMsg(errorTexto(error)); return }
    listo(`Recepción de OC-${oc.numero} registrada: los materiales entraron a bodega y se actualizó el costo promedio.`); cerrar()
  }

  return (
    <div className="form">
      <div className="resumen">
        <div><span>Estado</span><b><span className={`estado ${estadoClase(oc.estado)}`}>{ESTADO_OC[oc.estado]}</span></b></div>
        <div><span>Fecha</span><b>{fecha(oc.fecha)}</b></div><div><span>Llega</span><b>{fecha(oc.fecha_esperada)}</b></div>
        <div><span>Crédito</span><b>{oc.credito_dias} días</b></div><div><span>Total</span><b>{dinero(Math.round(total * 100) / 100)}</b></div>
      </div>
      {oc.notas && <p className="nota">{oc.notas}</p>}
      {!modoRecibir ? <>
        {items.length ? <table className="tabla lineas-ped"><thead><tr><th>Material</th><th className="n">Cantidad</th><th className="n">Precio</th><th className="n">Recibido</th><th className="n">Subtotal</th><th></th></tr></thead><tbody>
          {items.map(i => { const m = mat(i.material_id); return <tr key={i.id}><td>{m?.nombre}<div className="detalle">{m?.unidad_compra && m.factor_compra > 1 ? `1 ${m.unidad_compra} = ${cant(m.factor_compra)} ${m.unidad}` : ''}</div></td>
            <td className="n">{cambiable ? <input type="number" className="num" step="any" min="0.001" defaultValue={i.cantidad} onBlur={e => Number(e.target.value) !== Number(i.cantidad) && actualizar(i, { cantidad: Number(e.target.value) })} aria-label="Cantidad" /> : cant(i.cantidad)} {unidadCompra(m)}</td>
            <td className="n">{cambiable ? <input type="number" className="num" step="0.0001" min="0" defaultValue={i.precio_unitario} onBlur={e => Number(e.target.value) !== Number(i.precio_unitario) && actualizar(i, { precio_unitario: Number(e.target.value) })} aria-label="Precio" /> : dinero(i.precio_unitario)}</td>
            <td className={`n ${i.recibido >= i.cantidad ? '' : i.recibido > 0 ? 'alerta' : ''}`}>{cant(i.recibido)}</td>
            <td className="n">{dinero(Math.round(i.cantidad * i.precio_unitario * 100) / 100)}</td>
            <td>{cambiable && <button className="x" type="button" aria-label="Quitar" onClick={() => quitar(i)}>×</button>}</td></tr> })}
        </tbody></table> : <p className="nota">La orden no tiene líneas.</p>}
        {cambiable && <form className="fila-form" onSubmit={agregar}>
          <select name="material_id" required aria-label="Material"><option value="">— Material —</option>{mats.filter(m => m.activo && !items.some(i => i.material_id === m.id)).map(m => <option key={m.id} value={m.id}>{m.nombre}{m.unidad_compra ? ` (${m.unidad_compra})` : ''}</option>)}</select>
          <input name="cantidad" type="number" step="any" min="0.001" placeholder="Cantidad" required aria-label="Cantidad" />
          <input name="precio" type="number" step="0.0001" min="0" placeholder="Precio unidad" aria-label="Precio" />
          <button className="btn">Agregar</button></form>}
        {msg && <Aviso>{msg}</Aviso>}
        <div className="acciones">
          {items.length > 0 && <button type="button" className="btn-claro" onClick={textoPedido}>Copiar pedido para WhatsApp</button>}
          {editar && oc.estado === 'borrador' && items.length > 0 && <button type="button" className="btn" onClick={() => estado('enviada', `OC-${oc.numero} marcada como enviada.`)}>Marcar como enviada</button>}
          {editar && ['borrador', 'enviada'].includes(oc.estado) && <Confirmar texto="Cancelar orden" pregunta="¿Cancelar esta orden?" accion={() => estado('cancelada', `OC-${oc.numero} cancelada.`)} />}
          {puedeRecibir && items.length > 0 && <button type="button" className="btn" onClick={() => setModoRecibir(true)}>Registrar lo que llegó</button>}
        </div>
      </> : <form onSubmit={registrarRecepcion}>
        <table className="tabla lineas-ped"><thead><tr><th>Material</th><th className="n">Pendiente</th><th className="n">Llegó</th><th>Lote</th><th>Vence</th></tr></thead><tbody>
          {items.map(i => { const m = mat(i.material_id), pend = Math.max(0, i.cantidad - i.recibido), r = rec[i.id] || { cantidad: String(pend), lote: '', vencimiento: '' }
            const set = (c: Partial<typeof r>) => setRec({ ...rec, [i.id]: { ...r, ...c } })
            return <tr key={i.id}><td>{m?.nombre}</td><td className="n">{cant(pend)} {unidadCompra(m)}</td>
              <td className="n"><input type="number" className="num" step="any" min="0" value={r.cantidad} onChange={e => set({ cantidad: e.target.value })} aria-label="Cantidad recibida" /></td>
              <td><input value={r.lote} onChange={e => set({ lote: e.target.value })} placeholder="Opcional" aria-label="Lote" /></td>
              <td><input type="date" value={r.vencimiento} onChange={e => set({ vencimiento: e.target.value })} aria-label="Vencimiento" /></td></tr> })}
        </tbody></table>
        <div className="grid2">
          <Campo label="N° de factura"><input name="factura" /></Campo>
          <Campo label="Fecha de recepción"><input name="fecha" type="date" defaultValue={hoy()} /></Campo>
          <Campo label="Foto o PDF de la factura (opcional)"><input type="file" accept="application/pdf,image/*" capture="environment" onChange={e => setArchivo(e.target.files?.[0] || null)} /></Campo>
          <Campo label="Nota"><input name="nota" placeholder="Ej.: llegó un saco roto" /></Campo>
        </div>
        {msg && <Aviso tipo="error">{msg}</Aviso>}
        <div className="acciones"><button type="button" className="btn-claro" onClick={() => setModoRecibir(false)}>Volver</button>
          <button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar recepción'}</button></div>
        <p className="nota">Puedes recibir una parte; la orden queda "Recibida en parte" hasta que llegue todo. El pago vence según los días de crédito del proveedor.</p>
      </form>}
      {recs.length > 0 && <div className="sub"><h3>Recepciones</h3><Recepciones recs={recs} /></div>}
    </div>
  )
}
