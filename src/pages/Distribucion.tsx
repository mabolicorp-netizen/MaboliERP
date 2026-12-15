import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { comprimir } from '../lib/fotos'
import { Aviso, Campo, Confirmar, Modal, Vacio, txt } from '../components/ui'
import { sumarDias } from './Materiales'

type Ped = { id: string; numero: string; cadena_nombre: string; sucursal_id: string | null; sucursal_nombre: string | null; fecha_entrega: string; estado: string; unidades: number; observaciones: string | null }
type Item = { id: string; pedido_id: string; producto_id: string; cantidad: number; despachado: number }
type Suc = { id: string; zona: string | null; direccion: string | null; horario_recepcion: string | null; contacto_telefono: string | null }
type Ruta = { id: string; fecha: string; nombre: string; zona: string | null; responsable: string | null; vehiculo: string | null; estado: string }
type Parada = { id: string; ruta_id: string; pedido_id: string; orden: number; estado: string; recibido_por: string | null; diferencias: string | null; comprobante_path: string | null; entregado_en: string | null }
type Lote = { producto_id: string; lote: string; vencimiento: string | null; saldo: number }
const RESERVA = ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho']
const ESTADO_PED: Record<string, string> = { recibido: 'Recibido', pendiente_produccion: 'Pend. producción', en_preparacion: 'En preparación', listo_despacho: 'Listo', despachado: 'Despachado', entregado: 'Entregado', facturado: 'Facturado', cobrado: 'Cobrado', cancelado: 'Cancelado' }
const ESTADO_PAR: Record<string, string> = { pendiente: 'Pendiente', entregado: 'Entregado', con_diferencias: 'Con diferencias', no_entregado: 'No entregado' }

export default function Distribucion() {
  const { puede } = useAuth()
  const editar = puede('distribucion', true)
  const [tab, setTab] = useState<'despachar' | 'rutas'>('despachar')
  const [peds, setPeds] = useState<Ped[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [faltan, setFaltan] = useState<Record<string, number>>({})
  const [sucs, setSucs] = useState<Suc[]>([])
  const [prods, setProds] = useState<Record<string, string>>({})
  const [rutas, setRutas] = useState<Ruta[]>([])
  const [paradas, setParadas] = useState<Parada[]>([])
  const [lotes, setLotes] = useState<Lote[]>([])
  const [dias, setDias] = useState(7)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [despachar, setDespachar] = useState<Ped | null>(null)
  const [nuevaRuta, setNuevaRuta] = useState(false)
  const [rutaVer, setRutaVer] = useState<Ruta | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const H = hoy()

  const cargar = useCallback(async () => {
    const [p, s, pr, r, pa, f, l] = await Promise.all([
      supabase.from('v_pedidos').select('id,numero,cadena_nombre,sucursal_id,sucursal_nombre,fecha_entrega,estado,unidades,observaciones').in('estado', [...RESERVA, 'despachado']).order('fecha_entrega'),
      supabase.from('sucursales').select('id,zona,direccion,horario_recepcion,contacto_telefono'),
      supabase.from('productos').select('id,nombre_comercial'),
      supabase.from('rutas').select('*').gte('fecha', sumarDias(H, -30)).order('fecha', { ascending: false }),
      supabase.from('ruta_paradas').select('*').order('orden'),
      supabase.from('v_pedido_items_stock').select('pedido_id,faltante').gt('faltante', 0),
      supabase.from('v_lotes_despacho').select('producto_id,lote,vencimiento,saldo').order('vencimiento', { nullsFirst: false })
    ])
    if (p.error) setMsg({ t: 'error', m: errorTexto(p.error) })
    const lista = (p.data || []) as Ped[]
    setPeds(lista); setSucs((s.data || []) as Suc[]); setProds(Object.fromEntries((pr.data || []).map(x => [x.id, x.nombre_comercial])))
    setRutas((r.data || []) as Ruta[]); setParadas((pa.data || []) as Parada[]); setLotes((l.data || []) as Lote[])
    const fm: Record<string, number> = {}; for (const x of f.data || []) fm[x.pedido_id] = (fm[x.pedido_id] || 0) + x.faltante; setFaltan(fm)
    if (lista.length) {
      const it = await supabase.from('pedido_items').select('id,pedido_id,producto_id,cantidad,despachado').in('pedido_id', lista.map(x => x.id))
      setItems((it.data || []) as Item[])
    }
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const zona = (p: Ped) => sucs.find(s => s.id === p.sucursal_id)?.zona || 'Sin zona'
  const enRuta = (pid: string) => paradas.some(x => x.pedido_id === pid && rutas.some(r => r.id === x.ruta_id && r.estado !== 'cerrada'))
  const porDespachar = peds.filter(p => (RESERVA.includes(p.estado) || (p.estado === 'despachado' && !paradas.some(x => x.pedido_id === p.id && x.estado !== 'pendiente' && x.estado !== 'no_entregado'))) && p.fecha_entrega <= sumarDias(H, dias))
  const grupos = useMemo(() => {
    const m = new Map<string, Ped[]>(); for (const p of porDespachar) m.set(zona(p), [...(m.get(zona(p)) || []), p])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [porDespachar, sucs]) // eslint-disable-line react-hooks/exhaustive-deps

  async function crearRuta(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const r = await supabase.from('rutas').insert({ fecha: d.get('fecha'), nombre: String(d.get('nombre')).trim(), zona: txt(d.get('zona')), responsable: txt(d.get('responsable')), vehiculo: txt(d.get('vehiculo')) }).select().single()
    if (r.error) { setMsg({ t: 'error', m: errorTexto(r.error) }); return }
    const orden = porDespachar.filter(p => sel.has(p.id)).sort((a, b) => zona(a).localeCompare(zona(b)) || (a.sucursal_nombre || '').localeCompare(b.sucursal_nombre || ''))
    const pa = await supabase.from('ruta_paradas').insert(orden.map((p, i) => ({ ruta_id: r.data.id, pedido_id: p.id, orden: i + 1 })))
    if (pa.error) { setMsg({ t: 'error', m: errorTexto(pa.error) }); return }
    setNuevaRuta(false); setSel(new Set()); setMsg({ t: 'ok', m: `Ruta "${r.data.nombre}" creada con ${orden.length} entregas.` }); await cargar(); setTab('rutas'); setRutaVer(r.data as Ruta)
  }
  const zonaSel = [...new Set(porDespachar.filter(p => sel.has(p.id)).map(zona))]

  return (
    <>
      <div className="encabezado"><h1>Distribución y entregas</h1></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{peds.filter(p => RESERVA.includes(p.estado) && p.fecha_entrega <= H).length}</b><span>pedidos para hoy o atrasados</span></div>
        <div className={`kpi ${Object.keys(faltan).length ? 'alerta' : ''}`}><b>{Object.keys(faltan).length}</b><span>pedidos con faltantes</span></div>
        <div className="kpi"><b>{peds.filter(p => p.estado === 'despachado').length}</b><span>despachados sin confirmar entrega</span></div>
        <div className="kpi"><b>{rutas.filter(r => r.estado !== 'cerrada').length}</b><span>rutas abiertas</span></div>
      </div>
      <div className="pestanas">
        <button className={tab === 'despachar' ? 'sel' : ''} onClick={() => setTab('despachar')}>Por despachar</button>
        <button className={tab === 'rutas' ? 'sel' : ''} onClick={() => setTab('rutas')}>Rutas</button>
      </div>
      {tab === 'despachar' && <>
        <div className="tarjeta filtros">
          <Campo label="Entregas hasta"><select value={dias} onChange={e => setDias(Number(e.target.value))}><option value={1}>Mañana</option><option value={3}>3 días</option><option value={7}>7 días</option><option value={30}>30 días</option></select></Campo>
          {editar && <button className="btn" disabled={!sel.size} onClick={() => setNuevaRuta(true)}>Crear ruta con {sel.size} pedido(s)</button>}
        </div>
        {grupos.length ? grupos.map(([z, lista]) => <section key={z} className="tarjeta tabla-env"><h2>{z}</h2>
          <table className="tabla apilable"><thead><tr><th></th><th>Pedido</th><th>Sucursal</th><th>Entrega</th><th className="n">Unid.</th><th>Estado</th><th></th></tr></thead><tbody>
            {lista.map(p => <tr key={p.id}>
              <td>{editar && !enRuta(p.id) && <input type="checkbox" checked={sel.has(p.id)} onChange={e => { const n = new Set(sel); if (e.target.checked) n.add(p.id); else n.delete(p.id); setSel(n) }} aria-label={`Elegir ${p.numero}`} />}</td>
              <td data-l="Pedido"><b>{p.numero}</b><div className="detalle">{p.cadena_nombre}</div></td>
              <td data-l="Sucursal">{p.sucursal_nombre || '—'}<div className="detalle">{sucs.find(s => s.id === p.sucursal_id)?.horario_recepcion}</div></td>
              <td data-l="Entrega" className={`nw ${p.fecha_entrega < H && p.estado !== 'despachado' ? 'alerta' : ''}`}>{fecha(p.fecha_entrega)}</td>
              <td data-l="Unid." className="n">{p.unidades}</td>
              <td data-l="Estado"><span className={`estado ${p.estado}`}>{ESTADO_PED[p.estado]}</span>{faltan[p.id] ? <span className="estado falta">Faltan {faltan[p.id]}</span> : null}{enRuta(p.id) && <span className="chip">En ruta</span>}</td>
              <td>{editar && RESERVA.includes(p.estado) && <button className="btn chico-b" onClick={() => setDespachar(p)}>Despachar</button>}</td>
            </tr>)}
          </tbody></table></section>) : <div className="tarjeta"><Vacio>No hay pedidos por despachar en este período.</Vacio></div>}
        <p className="nota">Marca los pedidos de una misma zona y crea la ruta. Despachar descuenta de bodega por lote (primero lo que vence antes y cumple la vida útil que pide el cliente).</p>
      </>}
      {tab === 'rutas' && <div className="tarjeta tabla-env">
        {rutas.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Ruta</th><th>Responsable</th><th className="n">Entregas</th><th>Estado</th><th></th></tr></thead><tbody>
          {rutas.map(r => { const ps = paradas.filter(x => x.ruta_id === r.id); return <tr key={r.id}>
            <td data-l="Fecha" className="nw">{fecha(r.fecha)}</td><td data-l="Ruta"><b>{r.nombre}</b><div className="detalle">{r.zona}</div></td>
            <td data-l="Responsable">{r.responsable || '—'}<div className="detalle">{r.vehiculo}</div></td>
            <td data-l="Entregas" className="n">{ps.filter(x => x.estado !== 'pendiente').length} / {ps.length}</td>
            <td data-l="Estado"><span className={`estado ${r.estado === 'cerrada' ? 'ok' : r.estado === 'en_ruta' ? 'recibido' : 'aviso'}`}>{r.estado === 'cerrada' ? 'Cerrada' : r.estado === 'en_ruta' ? 'En ruta' : 'Planificada'}</span></td>
            <td><button className="btn-claro chico" onClick={() => setRutaVer(r)}>Abrir</button></td></tr> })}
        </tbody></table> : <Vacio>Aún no hay rutas. Créalas desde "Por despachar".</Vacio>}
      </div>}

      <Modal titulo="Nueva ruta" abierto={nuevaRuta} cerrar={() => setNuevaRuta(false)}>
        <form className="form" onSubmit={crearRuta}><div className="grid2">
          <Campo label="Nombre"><input name="nombre" required defaultValue={`Ruta ${zonaSel.join(' / ') || ''} ${fecha(sumarDias(H, 1))}`.trim()} /></Campo>
          <Campo label="Fecha"><input name="fecha" type="date" defaultValue={sumarDias(H, 1)} required /></Campo>
          <Campo label="Zona"><input name="zona" defaultValue={zonaSel.join(' / ')} /></Campo>
          <Campo label="Responsable"><input name="responsable" /></Campo>
          <Campo label="Vehículo"><input name="vehiculo" /></Campo></div>
          <div className="acciones"><button className="btn">Crear ruta</button></div></form>
      </Modal>
      <Modal titulo={despachar ? `Despachar ${despachar.numero} · ${despachar.sucursal_nombre || despachar.cadena_nombre}` : ''} abierto={!!despachar} cerrar={() => setDespachar(null)} ancho={760}>
        {despachar && <FormDespacho p={despachar} items={items.filter(i => i.pedido_id === despachar.id)} prods={prods} lotes={lotes}
          listo={t => { setDespachar(null); setMsg({ t: 'ok', m: t }); cargar() }} />}
      </Modal>
      <Modal titulo={rutaVer ? `${rutaVer.nombre} · ${fecha(rutaVer.fecha)}` : ''} abierto={!!rutaVer} cerrar={() => setRutaVer(null)} ancho={900}>
        {rutaVer && <DetalleRuta r={rutaVer} paradas={paradas.filter(x => x.ruta_id === rutaVer.id)} peds={peds} items={items} prods={prods} lotes={lotes} sucs={sucs} editar={editar}
          despachar={p => setDespachar(p)} listo={t => { if (t) setMsg({ t: 'ok', m: t }); cargar() }} />}
      </Modal>
    </>
  )
}

function FormDespacho({ p, items, prods, lotes, listo }: { p: Ped; items: Item[]; prods: Record<string, string>; lotes: Lote[]; listo: (t: string) => void }) {
  const disp = (pid: string) => lotes.filter(l => l.producto_id === pid).reduce((a, l) => a + l.saldo, 0)
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(items.map(i => [i.id, Math.min(i.cantidad - i.despachado, disp(i.producto_id))])))
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const pend = items.filter(i => i.cantidad > i.despachado)
  const completo = pend.every(i => q[i.id] === i.cantidad - i.despachado)
  const yaParcial = items.some(i => i.despachado > 0)
  async function ok() {
    setOcupado(true); setMsg('')
    const r = completo ? await supabase.rpc('pedido_despachar', { p_pedido: p.id })
      : await supabase.rpc('pedido_despachar_parcial', { p_pedido: p.id, p_items: pend.map(i => ({ item_id: i.id, cantidad: q[i.id] || 0 })) })
    setOcupado(false)
    if (r.error) setMsg(errorTexto(r.error)); else listo(completo ? `Pedido ${p.numero} despachado completo.` : `Despacho parcial de ${p.numero} registrado; lo pendiente sigue reservado.`)
  }
  async function cerrar(motivo: string) {
    const r = await supabase.rpc('pedido_cerrar_parcial', { p_pedido: p.id, p_motivo: motivo })
    if (r.error) setMsg(errorTexto(r.error)); else listo(`Pedido ${p.numero} cerrado con faltantes.`)
  }
  return (
    <div className="form">
      <table className="tabla lineas-ped"><thead><tr><th>Producto</th><th className="n">Pedido</th><th className="n">Ya enviado</th><th className="n">En bodega</th><th className="n">Enviar ahora</th></tr></thead><tbody>
        {items.map(i => { const pe = i.cantidad - i.despachado, d = disp(i.producto_id)
          return <tr key={i.id}><td>{prods[i.producto_id]}<div className="detalle">{lotes.filter(l => l.producto_id === i.producto_id).slice(0, 2).map(l => `${l.lote}${l.vencimiento ? ' (vence ' + fecha(l.vencimiento) + ')' : ''}`).join(' · ')}</div></td>
            <td className="n">{i.cantidad}</td><td className="n">{i.despachado}</td><td className={`n ${d < pe ? 'alerta' : ''}`}>{d}</td>
            <td className="n">{pe > 0 ? <input type="number" className="num" min="0" max={pe} value={q[i.id] ?? 0} onChange={e => setQ({ ...q, [i.id]: Math.min(pe, Math.max(0, Number(e.target.value))) })} aria-label="Enviar ahora" /> : '✓'}</td></tr> })}
      </tbody></table>
      <p className="nota">Los lotes que se muestran son los que salen primero. El sistema también revisa la vida útil mínima que pide el cliente.</p>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones">
        {yaParcial && <Confirmar texto="Cerrar con faltante" pregunta="¿Cerrar? Lo que falta ya no se enviará." accion={() => cerrar('no había stock')} />}
        <button className="btn" disabled={ocupado || pend.every(i => !q[i.id])} onClick={ok}>{ocupado ? 'Guardando…' : completo ? 'Despachar todo' : 'Despachar lo marcado'}</button>
      </div>
    </div>
  )
}

function DetalleRuta({ r, paradas, peds, items, prods, lotes, sucs, editar, despachar, listo }: {
  r: Ruta; paradas: Parada[]; peds: Ped[]; items: Item[]; prods: Record<string, string>; lotes: Lote[]; sucs: Suc[]; editar: boolean
  despachar: (p: Ped) => void; listo: (t?: string) => void
}) {
  const [conf, setConf] = useState<Parada | null>(null)
  const [msg, setMsg] = useState('')
  const ped = (id: string) => peds.find(p => p.id === id)
  const lista = useMemo(() => {
    const m = new Map<string, number>()
    for (const pa of paradas) for (const i of items.filter(i => i.pedido_id === pa.pedido_id)) m.set(i.producto_id, (m.get(i.producto_id) || 0) + i.cantidad - i.despachado)
    return [...m.entries()].filter(([, q]) => q > 0).sort((a, b) => (prods[a[0]] || '').localeCompare(prods[b[0]] || ''))
  }, [paradas, items, prods])
  function imprimir() {
    const w = window.open('', '_blank'); if (!w) return
    w.document.write(`<html><head><title>${r.nombre}</title><style>body{font-family:sans-serif;color:#3A2A20;padding:24px}h1,h2{color:#5B3A29}table{border-collapse:collapse;width:100%;margin-bottom:18px}td,th{border-bottom:1px solid #E6D8C5;padding:6px;text-align:left}.n{text-align:right}</style></head><body>
      <h1>Maboli · ${r.nombre}</h1><p>${fecha(r.fecha)} · ${r.responsable || ''} ${r.vehiculo || ''}</p>
      <h2>Lista de preparación</h2><table><tr><th>Producto</th><th class="n">Unidades</th><th>Lotes (primero)</th></tr>
      ${lista.map(([pid, q]) => `<tr><td>${prods[pid]}</td><td class="n">${q}</td><td>${lotes.filter(l => l.producto_id === pid).slice(0, 2).map(l => l.lote).join(', ')}</td></tr>`).join('')}</table>
      <h2>Entregas</h2><table><tr><th>#</th><th>Pedido</th><th>Sucursal</th><th>Dirección</th><th>Recibe (firma)</th></tr>
      ${paradas.map(pa => { const p = ped(pa.pedido_id), s = sucs.find(x => x.id === p?.sucursal_id); return `<tr><td>${pa.orden}</td><td>${p?.numero}</td><td>${p?.sucursal_nombre || p?.cadena_nombre}</td><td>${s?.direccion || ''} ${s?.horario_recepcion || ''}</td><td style="height:36px"></td></tr>` }).join('')}
      </table><script>print()</script></body></html>`)
    w.document.close()
  }
  async function quitar(pa: Parada) {
    const { error } = await supabase.from('ruta_paradas').delete().eq('id', pa.id)
    if (error) setMsg(errorTexto(error)); else listo()
  }
  return (
    <div className="form">
      {lista.length > 0 && <div className="sub"><h3>Lista de preparación (falta despachar)</h3>
        <table className="tabla"><thead><tr><th>Producto</th><th className="n">Unidades</th><th>Sale primero</th></tr></thead><tbody>
          {lista.map(([pid, q]) => <tr key={pid}><td>{prods[pid]}</td><td className="n">{q}</td><td className="detalle">{lotes.filter(l => l.producto_id === pid).slice(0, 2).map(l => `${l.lote}${l.vencimiento ? ' · ' + fecha(l.vencimiento) : ''}`).join(' / ') || 'Sin stock'}</td></tr>)}
        </tbody></table></div>}
      <h3>Entregas</h3>
      {paradas.length ? <div className="plan-hoy">{paradas.map(pa => { const p = ped(pa.pedido_id), s = sucs.find(x => x.id === p?.sucursal_id)
        return <div key={pa.id} className="plan-item"><div>
          <b>{pa.orden}. {p?.sucursal_nombre || p?.cadena_nombre}</b> · {p?.numero} <span className={`estado ${pa.estado === 'entregado' ? 'ok' : pa.estado === 'pendiente' ? 'aviso' : 'falta'}`}>{ESTADO_PAR[pa.estado]}</span>
          <div className="detalle">{[s?.direccion, s?.horario_recepcion, s?.contacto_telefono].filter(Boolean).join(' · ')}</div>
          {p && <div className="detalle">Pedido: {ESTADO_PED[p.estado] || p.estado}{pa.entregado_en && pa.estado !== 'pendiente' ? ` · ${new Date(pa.entregado_en).toLocaleDateString('es-EC')}` : ''}{pa.recibido_por ? ` · recibió ${pa.recibido_por}` : ''}{pa.diferencias ? ` · ${pa.diferencias}` : ''}</div>}
        </div>
          {editar && pa.estado === 'pendiente' && <div className="fila">
            {p && RESERVA.includes(p.estado) && <button className="btn-claro chico" onClick={() => despachar(p)}>Despachar</button>}
            {p?.estado === 'despachado' && <button className="btn chico-b" onClick={() => setConf(pa)}>Confirmar entrega</button>}
            <button className="btn-claro chico" onClick={() => setConf({ ...pa, estado: 'no_entregado' })}>No se entregó</button>
            <Confirmar texto="Quitar" clase="btn-claro chico" pregunta="¿Quitar de la ruta?" accion={() => quitar(pa)} />
          </div>}
        </div> })}</div> : <Vacio>La ruta no tiene entregas.</Vacio>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn-claro" onClick={imprimir}>Imprimir hoja de ruta</button></div>
      {conf && <FormEntrega pa={conf} r={r} listo={t => { setConf(null); listo(t) }} cancelar={() => setConf(null)} />}
    </div>
  )
}

function FormEntrega({ pa, r, listo, cancelar }: { pa: Parada; r: Ruta; listo: (t: string) => void; cancelar: () => void }) {
  const [estado, setEstado] = useState(pa.estado === 'no_entregado' ? 'no_entregado' : 'entregado')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    setOcupado(true); setMsg('')
    let path: string | null = null
    if (archivo) {
      try {
        const blob = archivo.type.startsWith('image/') ? await comprimir(archivo, 1280) : archivo
        path = `entregas/${r.id}/${Date.now()}.${archivo.type.startsWith('image/') ? 'webp' : 'pdf'}`
        const up = await supabase.storage.from('visitas').upload(path, blob, { contentType: archivo.type.startsWith('image/') ? 'image/webp' : archivo.type })
        if (up.error) throw up.error
      } catch (er) { setOcupado(false); setMsg('No se pudo subir el comprobante: ' + errorTexto(er)); return }
    }
    const { error } = await supabase.rpc('entrega_confirmar', { p_parada: pa.id, p_estado: estado, p_recibido_por: txt(d.get('recibido_por')), p_diferencias: txt(d.get('diferencias')), p_comprobante: path, p_fecha: estado === 'no_entregado' ? null : (d.get('fecha') || null) })
    setOcupado(false)
    if (error) setMsg(errorTexto(error)); else listo(estado === 'no_entregado' ? 'Registrado como no entregado.' : 'Entrega confirmada.')
  }
  return (
    <form className="tarjeta form" onSubmit={guardar}><h3>{estado === 'no_entregado' ? 'No se entregó' : 'Confirmar entrega'}</h3>
      <div className="grid2">
        <Campo label="Resultado"><select value={estado} onChange={e => setEstado(e.target.value)}><option value="entregado">Entregado completo</option><option value="con_diferencias">Entregado con diferencias</option><option value="no_entregado">No se entregó</option></select></Campo>
        {estado !== 'no_entregado' && <Campo label="Fecha de entrega"><input name="fecha" type="date" defaultValue={hoy()} max={hoy()} min={sumarDias(hoy(), -30)} required /></Campo>}
        {estado !== 'no_entregado' && <Campo label="Recibió"><input name="recibido_por" placeholder="Nombre de quien recibió" /></Campo>}
        {estado !== 'entregado' && <Campo label={estado === 'no_entregado' ? 'Motivo' : 'Diferencias'}><input name="diferencias" required={estado === 'con_diferencias'} placeholder={estado === 'no_entregado' ? 'Ej.: local cerrado' : 'Ej.: rechazaron 6 por empaque'} /></Campo>}
        {estado !== 'no_entregado' && <Campo label="Foto del comprobante firmado"><input type="file" accept="image/*,application/pdf" capture="environment" onChange={e => setArchivo(e.target.files?.[0] || null)} /></Campo>}
      </div>
      {estado === 'con_diferencias' && <p className="nota">Si devolvieron producto, regístralo también en Devoluciones.</p>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button type="button" className="btn-claro" onClick={cancelar}>Cancelar</button><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button></div>
    </form>
  )
}
