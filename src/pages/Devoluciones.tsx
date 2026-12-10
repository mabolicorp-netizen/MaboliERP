import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import { cargarParametros, pNum } from '../lib/produccion'

export const MOTIVOS_DEV: Record<string, string> = {
  vencido: 'Vencido', por_vencer: 'Por vencer', empaque_danado: 'Empaque dañado', producto_danado: 'Producto dañado',
  baja_rotacion: 'Baja rotación', error_pedido: 'Error de pedido', transporte: 'Daño en transporte', calidad: 'Calidad', otro: 'Otro'
}
const DESTINO: Record<string, string> = { pendiente: 'Por definir', destruido: 'Destruido', reproceso: 'Reproceso', donacion: 'Donación', otro: 'Otro' }
const NC: Record<string, string> = { pendiente: 'NC pendiente', emitida: 'NC emitida', aplicada: 'NC aplicada', no_aplica: 'Sin NC' }
const CONSEJO: Record<string, string> = {
  vencido: 'Baja el pedido de este local un 15–20 %, pide que pongan adelante lo más antiguo y entrega cantidades más pequeñas con más frecuencia.',
  por_vencer: 'Haz entregas más pequeñas y frecuentes, y revisa en cada visita que lo más antiguo esté adelante.',
  baja_rotacion: 'Revisa la ubicación en percha, considera una degustación o promoción y reduce la cantidad hasta que se venda mejor.',
  empaque_danado: 'Revisa el embalaje y cómo se acomoda en el transporte; usa cajas más firmes.',
  producto_danado: 'Revisa el empaque primario y la manipulación en bodega del supermercado.',
  transporte: 'Revisa cómo se carga y apila en el vehículo; evita poner peso encima.',
  error_pedido: 'Confirma las cantidades con la sucursal antes de despachar.',
  calidad: 'Revisa el lote en Calidad y bloquéalo si hace falta.',
  otro: 'Revisa las observaciones de estas devoluciones para encontrar la causa.'
}

type Dev = {
  id: string; fecha: string; sucursal_id: string; producto_id: string; lote: string | null; vencimiento: string | null; cantidad: number; motivo: string
  valor_unitario: number; valor: number; destino: string; nota_credito: string | null; nc_estado: string; observaciones: string | null; es_prueba: boolean
  sucursal_nombre: string; cadena_nombre: string; nombre_comercial: string; foto_path: string | null
}
type Inc = { sucursal_id: string; producto_id: string; entregado: number; devuelto: number; valor: number; tasa_pct: number | null }
type Ref = { id: string; nombre: string }
type VenceItem = { producto_id: string; vence_proximo: string; por_vencer: number; visitas: { sucursal_id: string; fecha: string } }

export default function Devoluciones() {
  const { puede } = useAuth()
  const editar = puede('devoluciones', true)
  const [devs, setDevs] = useState<Dev[]>([])
  const [inc, setInc] = useState<Inc[]>([])
  const [sucs, setSucs] = useState<(Ref & { cadena_id: string })[]>([])
  const [prods, setProds] = useState<Ref[]>([])
  const [vence, setVence] = useState<VenceItem[]>([])
  const [tope, setTope] = useState(10)
  const [tab, setTab] = useState<'lista' | 'donde' | 'vence'>('lista')
  const [f, setF] = useState({ desde: sumarDias(hoy(), -90), hasta: hoy(), sucursal: '', motivo: '', nc: '' })
  const [sel, setSel] = useState<Dev | 'nueva' | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const H = hoy()

  const cargar = useCallback(async () => {
    const par = await cargarParametros()
    setTope(pNum(par, 'tope_devolucion_pct', 10))
    const alerta = pNum(par, 'dias_alerta_vencimiento', 30)
    const [d, i, s, p, v] = await Promise.all([
      supabase.from('v_devoluciones').select('*').gte('fecha', f.desde).lte('fecha', f.hasta).order('fecha', { ascending: false }),
      supabase.from('v_devolucion_incidencia').select('*'),
      supabase.from('sucursales').select('id,nombre,cadena_id').order('nombre'),
      supabase.from('productos').select('id,nombre_comercial').order('nombre_comercial'),
      supabase.from('visita_items').select('producto_id,vence_proximo,por_vencer,visitas!inner(sucursal_id,fecha,estado)').not('vence_proximo', 'is', null).lte('vence_proximo', sumarDias(H, alerta)).gte('visitas.fecha', sumarDias(H, -30))
    ])
    if (d.error) setMsg({ t: 'error', m: errorTexto(d.error) })
    setDevs((d.data || []) as Dev[]); setInc((i.data || []) as Inc[]); setSucs((s.data || []) as typeof sucs)
    setProds((p.data || []).map(x => ({ id: x.id, nombre: x.nombre_comercial })))
    setVence((v.data || []) as unknown as VenceItem[])
  }, [f.desde, f.hasta, H])
  useEffect(() => { cargar() }, [cargar])

  const lista = devs.filter(d => (!f.sucursal || d.sucursal_id === f.sucursal) && (!f.motivo || d.motivo === f.motivo) && (!f.nc || d.nc_estado === f.nc))
  const ult30 = devs.filter(d => d.fecha >= sumarDias(H, -30))
  const prev30 = devs.filter(d => d.fecha < sumarDias(H, -30) && d.fecha >= sumarDias(H, -60))
  const valor30 = ult30.reduce((a, d) => a + Number(d.valor), 0), valorPrev = prev30.reduce((a, d) => a + Number(d.valor), 0)
  const top = (arr: Dev[], k: (d: Dev) => string) => { const m = new Map<string, number>(); for (const d of arr) m.set(k(d), (m.get(k(d)) || 0) + Number(d.valor)); return [...m.entries()].sort((a, b) => b[1] - a[1])[0] }
  const motivoTop = top(ult30, d => d.motivo), sucTop = top(ult30, d => d.sucursal_nombre)
  const ncPend = devs.filter(d => d.nc_estado === 'pendiente').reduce((a, d) => a + Number(d.valor), 0)

  // Dónde se pierde más: combinaciones local-producto con motivo principal y consejo
  const ranking = useMemo(() => {
    const m = new Map<string, { s: string; p: string; u: number; v: number; motivos: Record<string, number> }>()
    for (const d of devs) {
      const k = d.sucursal_id + d.producto_id
      const x = m.get(k) || { s: d.sucursal_id, p: d.producto_id, u: 0, v: 0, motivos: {} }
      x.u += d.cantidad; x.v += Number(d.valor); x.motivos[d.motivo] = (x.motivos[d.motivo] || 0) + d.cantidad; m.set(k, x)
    }
    return [...m.values()].sort((a, b) => b.v - a.v).slice(0, 12).map(x => ({ ...x, motivo: Object.entries(x.motivos).sort((a, b) => b[1] - a[1])[0][0], tasa: inc.find(i => i.sucursal_id === x.s && i.producto_id === x.p)?.tasa_pct }))
  }, [devs, inc])
  const nomS = (id: string) => sucs.find(s => s.id === id)?.nombre || '—'
  const nomP = (id: string) => prods.find(p => p.id === id)?.nombre || '—'

  return (
    <>
      <div className="encabezado"><h1>Devoluciones y caducidades</h1>{editar && <button className="btn" onClick={() => setSel('nueva')}>+ Registrar devolución</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className={`kpi ${valor30 > valorPrev ? 'alerta' : ''}`}><b style={{ fontSize: 26 }}>{dinero(Math.round(valor30 * 100) / 100)}</b><span>devuelto en 30 días {valorPrev ? `(${valor30 >= valorPrev ? '+' : ''}${Math.round((valor30 - valorPrev) / valorPrev * 100)} % vs. mes anterior)` : ''}</span></div>
        <div className="kpi"><b>{ult30.reduce((a, d) => a + d.cantidad, 0)}</b><span>unidades en 30 días</span></div>
        <div className="kpi"><b style={{ fontSize: 20 }}>{motivoTop ? MOTIVOS_DEV[motivoTop[0]] : '—'}</b><span>motivo principal</span></div>
        <div className="kpi"><b style={{ fontSize: 20 }}>{sucTop ? sucTop[0] : '—'}</b><span>local que más devuelve</span></div>
        <div className={`kpi ${ncPend ? 'alerta' : ''}`}><b style={{ fontSize: 26 }}>{dinero(Math.round(ncPend * 100) / 100)}</b><span>notas de crédito pendientes</span></div>
      </div>
      <div className="pestanas">
        <button className={tab === 'lista' ? 'sel' : ''} onClick={() => setTab('lista')}>Registro</button>
        <button className={tab === 'donde' ? 'sel' : ''} onClick={() => setTab('donde')}>Dónde se pierde más</button>
        <button className={tab === 'vence' ? 'sel' : ''} onClick={() => setTab('vence')}>Por vencer en percha {vence.length ? `(${vence.length})` : ''}</button>
      </div>
      {tab === 'lista' && <>
        <div className="tarjeta filtros">
          <Campo label="Desde"><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></Campo>
          <Campo label="Hasta"><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></Campo>
          <select value={f.sucursal} onChange={e => setF({ ...f, sucursal: e.target.value })} aria-label="Sucursal"><option value="">Todas las sucursales</option>{sucs.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
          <select value={f.motivo} onChange={e => setF({ ...f, motivo: e.target.value })} aria-label="Motivo"><option value="">Todos los motivos</option>{Object.entries(MOTIVOS_DEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select value={f.nc} onChange={e => setF({ ...f, nc: e.target.value })} aria-label="Nota de crédito"><option value="">Toda nota de crédito</option>{Object.entries(NC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
        <div className="tarjeta tabla-env">
          {lista.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Sucursal</th><th>Producto</th><th className="n">Unid.</th><th>Motivo</th><th className="n">Valor</th><th>Nota de crédito</th><th></th></tr></thead><tbody>
            {lista.map(d => <tr key={d.id}><td data-l="Fecha" className="nw">{fecha(d.fecha)}</td>
              <td data-l="Sucursal"><b>{d.sucursal_nombre}</b><div className="detalle">{d.cadena_nombre}</div></td>
              <td data-l="Producto">{d.nombre_comercial}{d.es_prueba && <em className="chip prueba">PRUEBA</em>}<div className="detalle">{[d.lote && `Lote ${d.lote}`, d.vencimiento && `vence ${fecha(d.vencimiento)}`].filter(Boolean).join(' · ')}</div></td>
              <td data-l="Unid." className="n">{d.cantidad}</td><td data-l="Motivo">{MOTIVOS_DEV[d.motivo]}</td>
              <td data-l="Valor" className="n">{dinero(d.valor)}</td>
              <td data-l="Nota de crédito"><span className={`estado ${d.nc_estado === 'aplicada' ? 'ok' : d.nc_estado === 'pendiente' ? 'aviso' : ''}`}>{NC[d.nc_estado]}</span>{d.nota_credito && <div className="detalle">{d.nota_credito}</div>}</td>
              <td><button className="btn-claro chico" onClick={() => setSel(d)}>{editar ? 'Editar' : 'Ver'}</button></td></tr>)}
          </tbody></table> : <Vacio>No hay devoluciones con estos filtros.</Vacio>}
        </div>
      </>}
      {tab === 'donde' && <div className="consejos">
        {ranking.length ? ranking.map(r => <div key={r.s + r.p} className="tarjeta consejo">
          <header><b>{nomS(r.s)}</b> · {nomP(r.p)}</header>
          <p className="detalle">{r.u} unidades · {dinero(Math.round(r.v * 100) / 100)} · sobre todo {MOTIVOS_DEV[r.motivo].toLowerCase()}{r.tasa != null ? ` · devuelve el ${r.tasa} % de lo entregado` : ''}</p>
          <p>{CONSEJO[r.motivo]}</p>
          {r.tasa != null && r.tasa > tope && <p className="nota">Pasa del {tope} %: el sugerido de este local ya se reduce automáticamente.</p>}
        </div>) : <Vacio>No hay devoluciones en el período.</Vacio>}
      </div>}
      {tab === 'vence' && <div className="tarjeta tabla-env">
        {vence.length ? <table className="tabla apilable"><thead><tr><th>Sucursal</th><th>Producto</th><th>Vence</th><th className="n">Unidades por vencer</th><th>Visto el</th></tr></thead><tbody>
          {[...vence].sort((a, b) => a.vence_proximo.localeCompare(b.vence_proximo)).map((v, k) => <tr key={k}>
            <td data-l="Sucursal"><b>{nomS(v.visitas.sucursal_id)}</b></td><td data-l="Producto">{nomP(v.producto_id)}</td>
            <td data-l="Vence" className={`nw ${v.vence_proximo <= sumarDias(H, 7) ? 'alerta' : ''}`}>{fecha(v.vence_proximo)}</td>
            <td data-l="Unidades" className="n">{v.por_vencer || '—'}</td><td data-l="Visto el" className="nw">{fecha(v.visitas.fecha)}</td></tr>)}
        </tbody></table> : <Vacio>No se vio producto próximo a vencer en las visitas del último mes.</Vacio>}
        <p className="nota">Sale de las visitas: pide que lo pongan adelante o retíralo antes de que venza.</p>
      </div>}
      <p className="nota">Las devoluciones no vuelven al inventario para la venta. Se usan para bajar los sugeridos de los locales que más devuelven.</p>
      <Modal titulo={sel === 'nueva' ? 'Registrar devolución' : sel ? `${sel.nombre_comercial} · ${sel.sucursal_nombre}` : ''} abierto={!!sel} cerrar={() => setSel(null)}>
        {sel && <FormDev d={sel === 'nueva' ? null : sel} sucs={sucs} prods={prods} editar={editar} listo={t => { setSel(null); setMsg({ t: 'ok', m: t }); cargar() }} />}
      </Modal>
    </>
  )
}

function FormDev({ d, sucs, prods, editar, listo }: { d: Dev | null; sucs: (Ref & { cadena_id: string })[]; prods: Ref[]; editar: boolean; listo: (t: string) => void }) {
  const [msg, setMsg] = useState('')
  const [suc, setSuc] = useState(d?.sucursal_id || '')
  const [prod, setProd] = useState(d?.producto_id || '')
  const [precio, setPrecio] = useState<number | ''>(d?.valor_unitario ?? '')
  useEffect(() => {
    if (d || !suc || !prod) return
    const s = sucs.find(x => x.id === suc)
    supabase.from('producto_cliente').select('precio,sucursal_id').eq('producto_id', prod).eq('cadena_id', s?.cadena_id || '').eq('activo', true)
      .then(({ data }) => { const p = (data || []).find(x => x.sucursal_id === suc) || (data || []).find(x => !x.sucursal_id); if (p?.precio != null) setPrecio(Number(p.precio)) })
  }, [suc, prod, d, sucs])
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const x = new FormData(e.currentTarget)
    const fila = {
      fecha: x.get('fecha'), sucursal_id: suc, producto_id: prod, cantidad: num(x.get('cantidad')), motivo: x.get('motivo'), lote: txt(x.get('lote')),
      vencimiento: txt(x.get('vencimiento')), valor_unitario: precio === '' ? 0 : precio, destino: x.get('destino'), nc_estado: x.get('nc_estado'),
      nota_credito: txt(x.get('nota_credito')), observaciones: txt(x.get('observaciones')), es_prueba: x.get('es_prueba') === 'on'
    }
    const { error } = d ? await supabase.from('devoluciones').update(fila).eq('id', d.id) : await supabase.from('devoluciones').insert(fila)
    if (error) setMsg(errorTexto(error)); else listo(d ? 'Devolución actualizada.' : 'Devolución registrada.')
  }
  async function borrar() {
    const { error } = await supabase.from('devoluciones').delete().eq('id', d!.id)
    if (error) setMsg(errorTexto(error)); else listo('Devolución borrada.')
  }
  return (
    <form className="form" onSubmit={guardar}>
      <fieldset disabled={!editar} className="grid2">
        <Campo label="Fecha"><input name="fecha" type="date" defaultValue={d?.fecha || hoy()} required /></Campo>
        <Campo label="Sucursal"><select value={suc} onChange={e => setSuc(e.target.value)} required><option value="">— Elige —</option>{sucs.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></Campo>
        <Campo label="Producto"><select value={prod} onChange={e => setProd(e.target.value)} required><option value="">— Elige —</option>{prods.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></Campo>
        <Campo label="Unidades"><input name="cantidad" type="number" min="1" defaultValue={d?.cantidad} required /></Campo>
        <Campo label="Motivo"><select name="motivo" defaultValue={d?.motivo || 'vencido'}>{Object.entries(MOTIVOS_DEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Valor por unidad (USD)" ayuda="Precio al que vendiste; se llena solo."><input type="number" step="0.0001" min="0" value={precio} onChange={e => setPrecio(e.target.value === '' ? '' : Number(e.target.value))} /></Campo>
        <Campo label="Lote"><input name="lote" defaultValue={d?.lote || ''} /></Campo>
        <Campo label="Vencimiento"><input name="vencimiento" type="date" defaultValue={d?.vencimiento || ''} /></Campo>
        <Campo label="Qué se hizo con el producto"><select name="destino" defaultValue={d?.destino || 'pendiente'}>{Object.entries(DESTINO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Nota de crédito"><select name="nc_estado" defaultValue={d?.nc_estado || 'pendiente'}>{Object.entries(NC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="N° de nota de crédito"><input name="nota_credito" defaultValue={d?.nota_credito || ''} /></Campo>
        <Campo label="Observaciones"><input name="observaciones" defaultValue={d?.observaciones || ''} /></Campo>
        <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={d?.es_prueba} /> Dato de prueba</label>
      </fieldset>
      {precio !== '' && <p className="nota">Valor total: se calcula con las unidades × {dinero(Number(precio))}.</p>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      {editar && <div className="acciones">
        {d && ['pendiente', 'no_aplica'].includes(d.nc_estado) && <Confirmar texto="Borrar" pregunta="¿Borrar esta devolución?" accion={borrar} />}
        <button className="btn">Guardar</button></div>}
    </form>
  )
}
