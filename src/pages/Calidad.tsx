import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, cant, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import { cargarParametros, pNum } from '../lib/produccion'
import { descargarCSV } from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null
type Prod = { id: string; nombre_comercial: string; codigo_interno: string; gramaje_g: number | null }

async function subirCalidad(archivo: File, carpeta: string) {
  if (archivo.size > 5 * 1024 * 1024) throw new Error('El archivo pesa más de 5 MB.')
  const ext = (archivo.name.split('.').pop() || 'pdf').toLowerCase()
  const path = `calidad/${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('documentos').upload(path, archivo, { contentType: archivo.type })
  if (error) throw error
  return path
}
async function abrir(path: string) { const { data } = await supabase.storage.from('documentos').createSignedUrl(path, 120); if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener') }

/* ------------------------------------------------------------------ */
/* Trazabilidad de lotes                                               */
/* ------------------------------------------------------------------ */
type Lote = { lote_id: string; producto_id: string; nombre_comercial: string; codigo_interno: string; lote: string; fecha_elaboracion: string; vencimiento: string | null; cantidad_inicial: number; saldo: number; estado: string; motivo_estado: string | null; registro_id: string | null; fecha_produccion: string | null; personal: string | null; paradas: number | null; kg: number | null }

export function Trazabilidad() {
  const { puede } = useAuth()
  const [q, setQ] = useState('')
  const [lotes, setLotes] = useState<Lote[]>([])
  const [sel, setSel] = useState<Lote | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const cargar = useCallback(async () => {
    let c = supabase.from('v_trazabilidad_lotes').select('*').order('fecha_elaboracion', { ascending: false }).limit(200)
    if (q.trim()) c = c.ilike('lote', `%${q.trim()}%`)
    const { data, error } = await c
    if (error) setMsg({ t: 'error', m: errorTexto(error) })
    setLotes((data || []) as Lote[])
  }, [q])
  useEffect(() => { const t = setTimeout(cargar, 300); return () => clearTimeout(t) }, [cargar])
  return (
    <>
      <div className="encabezado"><h1>Trazabilidad</h1></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tarjeta filtros"><input type="search" placeholder="Buscar por número de lote" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="tarjeta tabla-env">
        {lotes.length ? <table className="tabla apilable"><thead><tr><th>Lote</th><th>Producto</th><th>Elaborado</th><th>Vence</th><th className="n">Saldo</th><th>Estado</th><th></th></tr></thead><tbody>
          {lotes.map(l => <tr key={l.lote_id}><td data-l="Lote"><b>{l.lote}</b></td><td data-l="Producto">{l.nombre_comercial}</td><td data-l="Elaborado" className="nw">{fecha(l.fecha_elaboracion)}</td>
            <td data-l="Vence" className="nw">{fecha(l.vencimiento)}</td><td data-l="Saldo" className="n">{l.saldo} / {l.cantidad_inicial}</td>
            <td data-l="Estado"><span className={`estado ${l.estado === 'disponible' ? 'ok' : 'falta'}`}>{l.estado === 'disponible' ? 'Disponible' : l.estado === 'bloqueado' ? 'Bloqueado' : 'No comercializable'}</span></td>
            <td><button className="btn-claro chico" onClick={() => setSel(l)}>Seguir lote</button></td></tr>)}
        </tbody></table> : <Vacio>No hay lotes con ese número.</Vacio>}
      </div>
      <Modal titulo={sel ? `Lote ${sel.lote} · ${sel.nombre_comercial}` : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={820}>
        {sel && <DetalleLote l={sel} bloquear={puede('calidad', true) || puede('inventario', true)} listo={m => { setSel(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function DetalleLote({ l, bloquear, listo }: { l: Lote; bloquear: boolean; listo: (m: Msg) => void }) {
  const [d, setD] = useState<{ cons: { material: string; unidad: string; cantidad: number; lotes: string }[]; destinos: { fecha: string; cantidad: number; pedido: string; sucursal: string }[]; controles: { fecha: string; tipo: string; resultado: string; detalle: string | null }[]; devs: { fecha: string; cantidad: number; motivo: string }[] } | null>(null)
  const [motivo, setMotivo] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { (async () => {
    const [c, mats, mm, ml, mov, ped, suc, cc, dv] = await Promise.all([
      l.registro_id ? supabase.from('produccion_consumos').select('material_id,cantidad').eq('registro_id', l.registro_id) : Promise.resolve({ data: [] as { material_id: string; cantidad: number }[] }),
      supabase.from('materiales').select('id,nombre,unidad'),
      l.fecha_produccion ? supabase.from('material_movimientos').select('material_id,lote_id,cantidad,referencia').eq('tipo', 'consumo').eq('fecha', l.fecha_produccion).ilike('referencia', `%${l.codigo_interno}%`) : Promise.resolve({ data: [] as { material_id: string; lote_id: string | null; cantidad: number; referencia: string }[] }),
      supabase.from('material_lotes').select('id,lote,vencimiento'),
      supabase.from('producto_movimientos').select('fecha,cantidad,pedido_id,tipo').eq('lote_id', l.lote_id).eq('tipo', 'despacho'),
      supabase.from('pedidos').select('id,numero,sucursal_id'), supabase.from('sucursales').select('id,nombre'),
      supabase.from('controles_calidad').select('fecha,tipo,resultado,detalle').eq('producto_id', l.producto_id).eq('lote', l.lote),
      supabase.from('devoluciones').select('fecha,cantidad,motivo').eq('producto_id', l.producto_id).eq('lote', l.lote)
    ])
    const mat = new Map((mats.data || []).map(x => [x.id, x])), lot = new Map((ml.data || []).map(x => [x.id, x]))
    const pe = new Map((ped.data || []).map(x => [x.id, x])), su = new Map((suc.data || []).map(x => [x.id, x.nombre]))
    setD({
      cons: (c.data || []).map(x => ({ material: mat.get(x.material_id)?.nombre || '—', unidad: mat.get(x.material_id)?.unidad || '', cantidad: Number(x.cantidad),
        lotes: [...new Set((mm.data || []).filter(m => m.material_id === x.material_id && m.lote_id).map(m => { const k = lot.get(m.lote_id!); return k ? `${k.lote}${k.vencimiento ? ` (vence ${fecha(k.vencimiento)})` : ''}` : '' }))].filter(Boolean).join(', ') })),
      destinos: (mov.data || []).map(x => { const p = x.pedido_id ? pe.get(x.pedido_id) : null; return { fecha: x.fecha, cantidad: Math.abs(x.cantidad), pedido: p?.numero || '—', sucursal: p?.sucursal_id ? su.get(p.sucursal_id) || '—' : '—' } }),
      controles: (cc.data || []) as { fecha: string; tipo: string; resultado: string; detalle: string | null }[], devs: (dv.data || []) as { fecha: string; cantidad: number; motivo: string }[]
    })
  })() }, [l])
  async function cambiar(estado: string) {
    const { error } = await supabase.rpc('producto_lote_estado', { p_lote: l.lote_id, p_estado: estado, p_motivo: motivo || null })
    if (error) return setErr(errorTexto(error))
    listo({ t: 'ok', m: estado === 'disponible' ? 'Lote liberado para la venta.' : 'Lote bloqueado: ya no se despacha.' })
  }
  if (!d) return <p>Cargando…</p>
  return (
    <>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="resumen">
        <div><span>Elaborado</span>{fecha(l.fecha_elaboracion)}</div><div><span>Vence</span>{fecha(l.vencimiento)}</div><div><span>Producido</span>{l.cantidad_inicial} unid.</div><div><span>En bodega</span>{l.saldo} unid.</div>
        <div><span>Personal</span>{l.personal || '—'}</div><div><span>Paradas</span>{l.paradas ?? '—'}{l.kg ? ` · ${cant(l.kg, 1)} kg` : ''}</div>
      </div>
      {l.motivo_estado && <Aviso>Estado: {l.estado} · {l.motivo_estado}</Aviso>}
      <h3>1. Materias primas usadas</h3>
      {d.cons.length ? <table className="tabla"><thead><tr><th>Material</th><th className="n">Cantidad</th><th>Lote del material</th></tr></thead><tbody>
        {d.cons.map((c, i) => <tr key={i}><td>{c.material}</td><td className="n">{cant(c.cantidad)} {c.unidad}</td><td>{c.lotes || '—'}</td></tr>)}</tbody></table> : <p className="nota">Sin registro de producción asociado (lote inicial o ingresado a mano).</p>}
      <h3>2. Controles de calidad</h3>
      {d.controles.length ? <ul className="lista">{d.controles.map((c, i) => <li key={i}><span className="nw">{fecha(c.fecha)}</span><span style={{ flex: 1 }}>{TIPO_CTRL[c.tipo]}{c.detalle ? ` · ${c.detalle}` : ''}</span><span className={`estado ${RES_CLASE[c.resultado]}`}>{RES[c.resultado]}</span></li>)}</ul> : <p className="nota">Sin controles registrados para este lote.</p>}
      <h3>3. Destinos (despachos)</h3>
      {d.destinos.length ? <table className="tabla"><thead><tr><th>Fecha</th><th>Pedido</th><th>Sucursal</th><th className="n">Unidades</th></tr></thead><tbody>
        {d.destinos.map((x, i) => <tr key={i}><td>{fecha(x.fecha)}</td><td>{x.pedido}</td><td>{x.sucursal}</td><td className="n">{x.cantidad}</td></tr>)}</tbody></table> : <p className="nota">Aún no se despachó.</p>}
      {d.devs.length > 0 && <><h3>4. Devoluciones</h3><ul className="lista">{d.devs.map((x, i) => <li key={i}><span className="nw">{fecha(x.fecha)}</span><span style={{ flex: 1 }}>{x.motivo}</span><span>{x.cantidad} unid.</span></li>)}</ul></>}
      {bloquear && <div className="fila-form">
        <input placeholder="Motivo" value={motivo} onChange={e => setMotivo(e.target.value)} aria-label="Motivo" />
        {l.estado === 'disponible' ? <button className="btn" onClick={() => cambiar('bloqueado')} disabled={!motivo.trim()}>Bloquear lote</button> : <button className="btn-claro" onClick={() => cambiar('disponible')}>Liberar lote</button>}
      </div>}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Controles de calidad                                                */
/* ------------------------------------------------------------------ */
export const TIPO_CTRL: Record<string, string> = { limpieza: 'Limpieza y desinfección', higiene: 'Higiene del personal', almacenamiento: 'Almacenamiento', peso_neto: 'Peso neto', mantenimiento: 'Mantenimiento', materia_prima: 'Materia prima recibida', producto: 'Producto terminado', otro: 'Otro' }
const RES: Record<string, string> = { conforme: 'Conforme', observacion: 'Con observación', no_conforme: 'No conforme' }
const RES_CLASE: Record<string, string> = { conforme: 'ok', observacion: 'aviso', no_conforme: 'falta' }
type Control = { id: string; fecha: string; tipo: string; area: string | null; producto_id: string | null; lote: string | null; resultado: string; mediciones: number[] | null; objetivo: number | null; detalle: string | null; responsable: string | null; foto_path: string | null }

export function Controles() {
  const { puede } = useAuth()
  const editar = puede('calidad', true)
  const H = hoy()
  const [f, setF] = useState({ desde: sumarDias(H, -30), hasta: H, tipo: '' })
  const [ctrls, setCtrls] = useState<Control[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [tol, setTol] = useState(3)
  const [nuevo, setNuevo] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const cargar = useCallback(async () => {
    let q = supabase.from('controles_calidad').select('*').gte('fecha', f.desde).lte('fecha', f.hasta).order('fecha', { ascending: false }).order('creado', { ascending: false })
    if (f.tipo) q = q.eq('tipo', f.tipo)
    const [c, p, par] = await Promise.all([q, supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g').order('nombre_comercial'), cargarParametros()])
    setCtrls((c.data || []) as Control[]); setProds((p.data || []) as Prod[]); setTol(pNum(par, 'tolerancia_peso_pct', 3))
  }, [f])
  useEffect(() => { cargar() }, [cargar])
  const hoyHechos = new Set(ctrls.filter(c => c.fecha === H).map(c => c.tipo))
  const nc = ctrls.filter(c => c.resultado === 'no_conforme').length
  const nomP = (id: string | null) => prods.find(p => p.id === id)?.nombre_comercial
  return (
    <>
      <div className="encabezado"><h1>Controles de calidad</h1>{editar && <button className="btn" onClick={() => setNuevo(true)}>+ Registrar control</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{ctrls.length}</b><span>controles en el período</span></div>
        <div className={`kpi ${nc ? 'alerta' : ''}`}><b>{nc}</b><span>no conformes</span></div>
        <div className={`kpi ${!hoyHechos.has('limpieza') ? 'alerta' : ''}`}><b style={{ fontSize: 20 }}>{hoyHechos.has('limpieza') ? 'Hecho' : 'Pendiente'}</b><span>limpieza y desinfección de hoy</span></div>
      </div>
      <div className="tarjeta filtros">
        <Campo label="Desde"><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></Campo>
        <Campo label="Hasta"><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></Campo>
        <select aria-label="Tipo" value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}><option value="">Todos los controles</option>{Object.entries(TIPO_CTRL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn-claro" disabled={!ctrls.length} onClick={() => descargarCSV(`controles_${f.desde}_${f.hasta}.csv`, [['Fecha', 'Control', 'Área', 'Producto', 'Lote', 'Resultado', 'Mediciones', 'Detalle', 'Responsable'], ...ctrls.map(c => [c.fecha, TIPO_CTRL[c.tipo], c.area, nomP(c.producto_id) || '', c.lote, RES[c.resultado], (c.mediciones || []).join(' '), c.detalle, c.responsable])])}>Descargar Excel</button>
      </div>
      <div className="tarjeta tabla-env">
        {ctrls.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Control</th><th>Detalle</th><th>Resultado</th><th></th></tr></thead><tbody>
          {ctrls.map(c => { const avg = c.mediciones?.length ? c.mediciones.reduce((a, b) => a + b, 0) / c.mediciones.length : null
            return <tr key={c.id}><td data-l="Fecha" className="nw">{fecha(c.fecha)}</td><td data-l="Control"><b>{TIPO_CTRL[c.tipo]}</b><div className="detalle">{[c.area, nomP(c.producto_id), c.lote && `Lote ${c.lote}`].filter(Boolean).join(' · ')}</div></td>
              <td data-l="Detalle">{avg != null && <div>Promedio {cant(avg, 1)} g de {c.objetivo} g · mín. {cant(Math.min(...c.mediciones!), 1)} ({c.mediciones!.length} muestras)</div>}{c.detalle}<div className="detalle">{c.responsable}</div></td>
              <td data-l="Resultado"><span className={`estado ${RES_CLASE[c.resultado]}`}>{RES[c.resultado]}</span></td>
              <td>{c.foto_path && <button className="btn-claro chico" onClick={() => abrir(c.foto_path!)}>Ver foto</button>}</td></tr> })}
        </tbody></table> : <Vacio>No hay controles en este período.</Vacio>}
      </div>
      <Modal titulo="Registrar control" abierto={nuevo} cerrar={() => setNuevo(false)} ancho={600}>
        {nuevo && <FormControl prods={prods} tol={tol} listo={m => { setNuevo(false); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

const CHECK: Record<string, string[]> = {
  limpieza: ['Superficies de trabajo limpias y desinfectadas', 'Utensilios y moldes lavados', 'Pisos y desagües limpios', 'Basura retirada', 'Hornos y equipos limpios'],
  higiene: ['Uniforme limpio y cofia', 'Manos lavadas y uñas cortas', 'Sin joyas', 'Sin síntomas de enfermedad'],
  almacenamiento: ['Productos sobre pallets, no en el piso', 'Bodega seca y ventilada', 'Rotación FEFO respetada', 'Sin plagas', 'Materias primas tapadas y rotuladas'],
  mantenimiento: ['Equipos funcionando sin ruidos extraños', 'Sin fugas', 'Calibración de balanza revisada']
}

function FormControl({ prods, tol, listo }: { prods: Prod[]; tol: number; listo: (m: Msg) => void }) {
  const [tipo, setTipo] = useState('limpieza')
  const [pid, setPid] = useState('')
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [pesos, setPesos] = useState('')
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const p = prods.find(x => x.id === pid)
  const lista = CHECK[tipo] || []
  const med = pesos.split(/[\s,;]+/).map(Number).filter(x => x > 0)
  const minimo = p?.gramaje_g ? p.gramaje_g * (1 - tol / 100) : null
  const avg = med.length ? med.reduce((a, b) => a + b, 0) / med.length : null
  const sugerido = tipo === 'peso_neto' ? (!med.length || !p?.gramaje_g ? 'conforme' : avg! < p.gramaje_g || med.some(m => m < minimo!) ? (med.some(m => m < minimo!) ? 'no_conforme' : 'observacion') : 'conforme')
    : lista.length ? (lista.every(c => checks[c]) ? 'conforme' : lista.filter(c => !checks[c]).length > 1 ? 'no_conforme' : 'observacion') : 'conforme'
  const [res, setRes] = useState<string | null>(null)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget), resultado = res || sugerido
    setOcupado(true)
    try {
      const foto = fd.get('foto') as File | null
      const foto_path = foto && foto.size ? await subirCalidad(foto, 'controles') : null
      const fallas = lista.filter(c => !checks[c])
      const detalle = [fallas.length ? `No cumple: ${fallas.join('; ')}` : null, txt(fd.get('detalle'))].filter(Boolean).join('. ') || null
      const id = crypto.randomUUID()
      const { error } = await supabase.from('controles_calidad').insert({ id, fecha: fd.get('fecha'), tipo, area: txt(fd.get('area')), producto_id: pid || null, lote: txt(fd.get('lote')), resultado,
        mediciones: med.length ? med : null, objetivo: tipo === 'peso_neto' ? p?.gramaje_g ?? null : null, detalle, responsable: txt(fd.get('resp')), foto_path })
      if (error) throw error
      if (resultado === 'no_conforme') await supabase.from('acciones_correctivas').insert({ origen: 'control', control_id: id, referencia: `${TIPO_CTRL[tipo]} ${fd.get('fecha')}`, producto_id: pid || null, lote: txt(fd.get('lote')), descripcion: detalle || TIPO_CTRL[tipo] + ' no conforme' })
      listo({ t: 'ok', m: resultado === 'no_conforme' ? 'Control guardado. Se abrió una acción correctiva para resolverlo.' : 'Control guardado.' })
    } catch (e) { setErr(errorTexto(e)) } finally { setOcupado(false) }
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Control"><select value={tipo} onChange={e => { setTipo(e.target.value); setChecks({}); setRes(null) }}>{Object.entries(TIPO_CTRL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      {lista.length > 0 && <div className="lista-check">{lista.map(c => <label key={c} className="fila"><input type="checkbox" checked={!!checks[c]} onChange={e => setChecks({ ...checks, [c]: e.target.checked })} /> {c}</label>)}</div>}
      {['peso_neto', 'producto', 'materia_prima'].includes(tipo) && <div className="grid2 compacto">
        <Campo label="Producto"><select value={pid} onChange={e => setPid(e.target.value)} required={tipo === 'peso_neto'}><option value="">—</option>{prods.map(x => <option key={x.id} value={x.id}>{x.nombre_comercial}</option>)}</select></Campo>
        <Campo label="Lote"><input name="lote" /></Campo>
      </div>}
      {tipo === 'peso_neto' && <Campo label="Pesos de la muestra (g), separados por espacio" ayuda={p?.gramaje_g ? `Declarado ${p.gramaje_g} g · mínimo aceptable ${cant(minimo!, 1)} g (−${tol} %)` : undefined}>
        <input value={pesos} onChange={e => setPesos(e.target.value)} placeholder="101.2 99.8 100.5 …" inputMode="decimal" /></Campo>}
      {tipo === 'peso_neto' && avg != null && <p>Promedio <b>{cant(avg, 1)} g</b> · mínimo {cant(Math.min(...med), 1)} g · {med.length} muestras</p>}
      <div className="grid2 compacto">
        <Campo label="Área"><input name="area" placeholder="Planta, bodega…" /></Campo>
        <Campo label="Responsable"><input name="resp" /></Campo>
      </div>
      <Campo label="Observaciones"><input name="detalle" /></Campo>
      <Campo label="Foto (opcional)"><input type="file" name="foto" accept="image/*,application/pdf" /></Campo>
      <Campo label="Resultado" ayuda="Se propone según lo marcado; puedes cambiarlo."><select value={res || sugerido} onChange={e => setRes(e.target.value)}>{Object.entries(RES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      <div className="acciones"><button className="btn" disabled={ocupado}>Guardar</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Documentación sanitaria                                             */
/* ------------------------------------------------------------------ */
const TIPO_DOC: Record<string, string> = { notificacion_sanitaria: 'Notificación sanitaria (ARCSA)', ficha_tecnica: 'Ficha técnica', permiso_funcionamiento: 'Permiso de funcionamiento', certificado: 'Certificado', analisis: 'Análisis de laboratorio', calificacion_artesanal: 'Calificación artesanal', otro: 'Otro' }
type Doc = { id: string; tipo: string; nombre: string; numero: string | null; entidad: string | null; producto_id: string | null; emision: string | null; vencimiento: string | null; archivo_path: string | null; notas: string | null; activo: boolean }

export function Documentos() {
  const { esAdmin } = useAuth()
  const H = hoy()
  const [docs, setDocs] = useState<Doc[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [dias, setDias] = useState(60)
  const [sel, setSel] = useState<Doc | 'nuevo' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const cargar = useCallback(async () => {
    const [d, p, par] = await Promise.all([supabase.from('documentos_sanitarios').select('*').order('vencimiento', { nullsFirst: false }), supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g').order('nombre_comercial'), cargarParametros()])
    setDocs((d.data || []) as Doc[]); setProds((p.data || []) as Prod[]); setDias(pNum(par, 'dias_alerta_documentos', 60))
  }, [])
  useEffect(() => { cargar() }, [cargar])
  const activos = docs.filter(d => d.activo)
  const vencidos = activos.filter(d => d.vencimiento && d.vencimiento < H), porVencer = activos.filter(d => d.vencimiento && d.vencimiento >= H && d.vencimiento <= sumarDias(H, dias))
  const sinNotif = prods.filter(p => !activos.some(d => d.tipo === 'notificacion_sanitaria' && d.producto_id === p.id))
  const estadoDoc = (d: Doc) => !d.vencimiento ? ['', 'Sin vencimiento'] : d.vencimiento < H ? ['falta', 'Vencido'] : d.vencimiento <= sumarDias(H, dias) ? ['aviso', 'Por renovar'] : ['ok', 'Vigente']
  return (
    <>
      <div className="encabezado"><h1>Documentación sanitaria</h1>{esAdmin && <button className="btn" onClick={() => setSel('nuevo')}>+ Documento</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{activos.length}</b><span>documentos vigentes registrados</span></div>
        <div className={`kpi ${vencidos.length ? 'alerta' : ''}`}><b>{vencidos.length}</b><span>vencidos</span></div>
        <div className={`kpi ${porVencer.length ? 'alerta' : ''}`}><b>{porVencer.length}</b><span>por renovar en {dias} días</span></div>
        <div className={`kpi ${sinNotif.length ? 'alerta' : ''}`}><b>{sinNotif.length}</b><span>productos sin notificación sanitaria registrada</span></div>
      </div>
      <div className="tarjeta tabla-env">
        {docs.length ? <table className="tabla apilable"><thead><tr><th>Documento</th><th>Producto</th><th>Emitido</th><th>Vence</th><th>Estado</th><th></th></tr></thead><tbody>
          {docs.map(d => { const [cl, tx] = estadoDoc(d); return <tr key={d.id} style={{ opacity: d.activo ? 1 : .5 }}>
            <td data-l="Documento"><b>{d.nombre}</b><div className="detalle">{[TIPO_DOC[d.tipo], d.numero && `N.º ${d.numero}`, d.entidad].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Producto">{prods.find(p => p.id === d.producto_id)?.nombre_comercial || '—'}</td><td data-l="Emitido" className="nw">{fecha(d.emision)}</td><td data-l="Vence" className="nw">{fecha(d.vencimiento)}</td>
            <td data-l="Estado"><span className={`estado ${cl}`}>{d.activo ? tx : 'Archivado'}</span></td>
            <td className="nw">{d.archivo_path && <button className="btn-claro chico" onClick={() => abrir(d.archivo_path!)}>Abrir</button>}{esAdmin && <> <button className="btn-claro chico" onClick={() => setSel(d)}>Editar</button></>}</td></tr> })}
        </tbody></table> : <Vacio>Registra aquí las notificaciones sanitarias, permisos, fichas técnicas y certificados con su fecha de vencimiento: el sistema te avisará antes de que venzan.</Vacio>}
      </div>
      <Modal titulo={sel === 'nuevo' ? 'Nuevo documento' : 'Editar documento'} abierto={!!sel} cerrar={() => setSel(null)} ancho={560}>
        {sel && <FormDoc d={sel === 'nuevo' ? null : sel} prods={prods} listo={m => { setSel(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormDoc({ d, prods, listo }: { d: Doc | null; prods: Prod[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget)
    setOcupado(true)
    try {
      const a = fd.get('archivo') as File | null
      const archivo_path = a && a.size ? await subirCalidad(a, 'documentos') : d?.archivo_path || null
      const fila = { tipo: fd.get('tipo'), nombre: txt(fd.get('nombre')), numero: txt(fd.get('numero')), entidad: txt(fd.get('entidad')), producto_id: txt(fd.get('producto')), emision: txt(fd.get('emision')),
        vencimiento: txt(fd.get('vence')), archivo_path, notas: txt(fd.get('notas')), activo: fd.get('activo') === 'on' }
      const r = d ? await supabase.from('documentos_sanitarios').update(fila).eq('id', d.id) : await supabase.from('documentos_sanitarios').insert(fila)
      if (r.error) throw r.error
      listo({ t: 'ok', m: 'Documento guardado.' })
    } catch (e) { setErr(errorTexto(e)) } finally { setOcupado(false) }
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Tipo"><select name="tipo" defaultValue={d?.tipo || 'notificacion_sanitaria'}>{Object.entries(TIPO_DOC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Producto (si aplica)"><select name="producto" defaultValue={d?.producto_id || ''}><option value="">—</option>{prods.map(p => <option key={p.id} value={p.id}>{p.nombre_comercial}</option>)}</select></Campo>
      </div>
      <Campo label="Nombre"><input name="nombre" required defaultValue={d?.nombre} /></Campo>
      <div className="grid2 compacto"><Campo label="Número o código"><input name="numero" defaultValue={d?.numero || ''} /></Campo><Campo label="Entidad"><input name="entidad" defaultValue={d?.entidad || ''} placeholder="ARCSA, Municipio…" /></Campo></div>
      <div className="grid2 compacto"><Campo label="Emitido"><input type="date" name="emision" defaultValue={d?.emision || ''} /></Campo><Campo label="Vence"><input type="date" name="vence" defaultValue={d?.vencimiento || ''} /></Campo></div>
      <Campo label="Archivo (PDF o foto)"><input type="file" name="archivo" accept="application/pdf,image/*" /></Campo>
      <Campo label="Notas"><input name="notas" defaultValue={d?.notas || ''} /></Campo>
      <label className="fila"><input type="checkbox" name="activo" defaultChecked={d?.activo ?? true} /> Vigente (desmarca para archivar)</label>
      <div className="acciones"><button className="btn" disabled={ocupado}>Guardar</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Acciones correctivas                                                */
/* ------------------------------------------------------------------ */
const ORIGEN: Record<string, string> = { control: 'Control de calidad', produccion: 'Producción', estabilidad: 'Estabilidad', devolucion: 'Devolución', cliente: 'Reclamo de cliente', mantenimiento: 'Mantenimiento', otro: 'Otro' }
type Accion = { id: string; fecha: string; origen: string; referencia: string | null; producto_id: string | null; lote: string | null; descripcion: string; causa: string | null; accion: string | null; responsable: string | null; fecha_limite: string | null; estado: string; verificacion: string | null; cerrada_en: string | null }

export function Acciones() {
  const { puede } = useAuth()
  const editar = puede('calidad', true)
  const H = hoy()
  const [acc, setAcc] = useState<Accion[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [filtro, setFiltro] = useState('abiertas')
  const [sel, setSel] = useState<Accion | 'nueva' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const cargar = useCallback(async () => {
    const [a, p] = await Promise.all([supabase.from('acciones_correctivas').select('*').order('fecha', { ascending: false }), supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g')])
    setAcc((a.data || []) as Accion[]); setProds((p.data || []) as Prod[])
  }, [])
  useEffect(() => { cargar() }, [cargar])
  const abiertas = acc.filter(a => a.estado !== 'cerrada')
  const lista = filtro === 'abiertas' ? abiertas : filtro === 'cerradas' ? acc.filter(a => a.estado === 'cerrada') : acc
  const atrasadas = abiertas.filter(a => a.fecha_limite && a.fecha_limite < H)
  return (
    <>
      <div className="encabezado"><h1>Acciones correctivas</h1>{(editar || puede('produccion', true)) && <button className="btn" onClick={() => setSel('nueva')}>+ Registrar problema</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className={`kpi ${abiertas.length ? 'alerta' : ''}`}><b>{abiertas.length}</b><span>abiertas</span></div>
        <div className={`kpi ${atrasadas.length ? 'alerta' : ''}`}><b>{atrasadas.length}</b><span>atrasadas</span></div>
        <div className="kpi"><b>{acc.filter(a => a.estado === 'cerrada' && (a.cerrada_en || '') >= sumarDias(H, -30)).length}</b><span>cerradas en 30 días</span></div>
      </div>
      <div className="pestanas">{[['abiertas', 'Abiertas'], ['cerradas', 'Cerradas'], ['todas', 'Todas']].map(([k, v]) => <button key={k} className={filtro === k ? 'sel' : ''} onClick={() => setFiltro(k)}>{v}</button>)}</div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Problema</th><th>Acción</th><th>Hasta</th><th>Estado</th><th></th></tr></thead><tbody>
          {lista.map(a => <tr key={a.id}><td data-l="Fecha" className="nw">{fecha(a.fecha)}</td>
            <td data-l="Problema"><b>{a.descripcion}</b><div className="detalle">{[ORIGEN[a.origen], a.referencia, prods.find(p => p.id === a.producto_id)?.nombre_comercial, a.lote && `Lote ${a.lote}`].filter(Boolean).join(' · ')}</div>{a.causa && <div className="detalle">Causa: {a.causa}</div>}</td>
            <td data-l="Acción">{a.accion || '—'}<div className="detalle">{a.responsable}</div>{a.verificacion && <div className="detalle">Verificado: {a.verificacion}</div>}</td>
            <td data-l="Hasta" className={`nw ${a.estado !== 'cerrada' && a.fecha_limite && a.fecha_limite < H ? 'alerta' : ''}`}>{fecha(a.fecha_limite)}</td>
            <td data-l="Estado"><span className={`estado ${a.estado === 'cerrada' ? 'ok' : a.estado === 'en_proceso' ? 'aviso' : 'falta'}`}>{a.estado === 'cerrada' ? 'Cerrada' : a.estado === 'en_proceso' ? 'En proceso' : 'Abierta'}</span></td>
            <td>{editar && a.estado !== 'cerrada' && <button className="btn-claro chico" onClick={() => setSel(a)}>Actualizar</button>}</td></tr>)}
        </tbody></table> : <Vacio>No hay acciones {filtro === 'abiertas' ? 'abiertas' : ''}.</Vacio>}
        <p className="nota">Para cerrar una acción hay que escribir cómo se verificó que el problema se resolvió.</p>
      </div>
      <Modal titulo={sel === 'nueva' ? 'Registrar problema' : 'Actualizar acción'} abierto={!!sel} cerrar={() => setSel(null)} ancho={560}>
        {sel && <FormAccion a={sel === 'nueva' ? null : sel} prods={prods} listo={m => { setSel(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormAccion({ a, prods, listo }: { a: Accion | null; prods: Prod[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [estado, setEstado] = useState(a?.estado || 'abierta')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget)
    const fila = { origen: fd.get('origen'), referencia: txt(fd.get('ref')), producto_id: txt(fd.get('producto')), lote: txt(fd.get('lote')), descripcion: txt(fd.get('desc')), causa: txt(fd.get('causa')),
      accion: txt(fd.get('accion')), responsable: txt(fd.get('resp')), fecha_limite: txt(fd.get('limite')), estado, verificacion: txt(fd.get('verif')), cerrada_en: estado === 'cerrada' ? hoy() : null }
    if (estado === 'cerrada' && !fila.verificacion) return setErr('Escribe cómo se verificó antes de cerrar.')
    const r = a ? await supabase.from('acciones_correctivas').update(fila).eq('id', a.id) : await supabase.from('acciones_correctivas').insert(fila)
    if (r.error) return setErr(errorTexto(r.error)); listo({ t: 'ok', m: estado === 'cerrada' ? 'Acción cerrada.' : 'Acción guardada.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Origen"><select name="origen" defaultValue={a?.origen || 'produccion'}>{Object.entries(ORIGEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Referencia"><input name="ref" defaultValue={a?.referencia || ''} /></Campo>
      </div>
      <Campo label="Problema"><input name="desc" required defaultValue={a?.descripcion} /></Campo>
      <div className="grid2 compacto">
        <Campo label="Producto"><select name="producto" defaultValue={a?.producto_id || ''}><option value="">—</option>{prods.map(p => <option key={p.id} value={p.id}>{p.nombre_comercial}</option>)}</select></Campo>
        <Campo label="Lote"><input name="lote" defaultValue={a?.lote || ''} /></Campo>
      </div>
      <Campo label="Causa"><input name="causa" defaultValue={a?.causa || ''} /></Campo>
      <Campo label="Acción correctiva"><input name="accion" defaultValue={a?.accion || ''} /></Campo>
      <div className="grid2 compacto"><Campo label="Responsable"><input name="resp" defaultValue={a?.responsable || ''} /></Campo><Campo label="Hasta"><input type="date" name="limite" defaultValue={a?.fecha_limite || ''} /></Campo></div>
      <Campo label="Estado"><select value={estado} onChange={e => setEstado(e.target.value)}><option value="abierta">Abierta</option><option value="en_proceso">En proceso</option><option value="cerrada">Cerrada</option></select></Campo>
      {estado === 'cerrada' && <Campo label="¿Cómo se verificó?"><input name="verif" required defaultValue={a?.verificacion || ''} /></Campo>}
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}
