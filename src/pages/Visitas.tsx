import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { comprimir, useFotos } from '../lib/fotos'
import { Aviso, Campo, Confirmar, Mini, Modal, Vacio, cant } from '../components/ui'
import { sumarDias } from './Materiales'
import { MOTIVOS_DEV } from './Devoluciones'
import { ejecutar, esErrorRed } from '../lib/offline'

/* Copia mínima para trabajar sin internet dentro del supermercado (sin precios ni datos financieros) */
const CACHE_OFF = 'maboli-offline-visitas'
type CacheOff = { sucs: Suc[]; prods: ProdV[]; sabores: Sabor[]; codificados: { producto_id: string; cadena_id: string; sucursal_id: string | null }[]; guardado: string }
const leerCache = (): CacheOff | null => { try { return JSON.parse(localStorage.getItem(CACHE_OFF) || 'null') } catch { return null } }
async function prepararSinConexion(sucs: Suc[]) {
  const [p, sa, pc] = await Promise.all([
    supabase.from('productos').select('id,nombre_comercial,codigo_interno,foto_path,sabor_id,unidades_caja').eq('estado', 'activo'),
    supabase.from('sabores').select('id,color'), supabase.from('producto_cliente').select('producto_id,cadena_id,sucursal_id').eq('activo', true)])
  if (p.error || pc.error) return
  localStorage.setItem(CACHE_OFF, JSON.stringify({ sucs, prods: p.data, sabores: sa.data || [], codificados: pc.data, guardado: new Date().toISOString() }))
}
const visitaLocal = (id: string) => { try { return JSON.parse(localStorage.getItem(`maboli-visita-local-${id}`) || 'null') as Visita | null } catch { return null } }

type Suc = { id: string; nombre: string; cadena_id: string; cadena_nombre: string; zona: string | null; frecuencia_visita_dias: number | null; ultimo_perchado: string | null; proximo_perchado: string | null; ultimo_inventario?: string | null; proximo_inventario?: string | null; activo: boolean }
type Visita = { id: string; sucursal_id: string; fecha: string; inicio: string; estado: string; observaciones: string | null; proxima_visita: string | null; pedido_id: string | null; tipo?: TipoVisita; pedido_entregado?: string | null }
export type VItem = {
  visita_id: string; producto_id: string; percha: number; bodega: number; vence_proximo: string | null; por_vencer: number
  inv_anterior: number | null; entregado: number | null; devuelto: number | null; dias: number | null; rotacion_dia: number | null
  sugerido: number | null; aprobado: number | null; nota: string | null; ingresado?: number
}
export type ProdV = { id: string; nombre_comercial: string; codigo_interno: string; foto_path: string | null; sabor_id: string | null; unidades_caja: number | null }
type Sabor = { id: string; color: string }

const uuid = () => crypto.randomUUID()
export type TipoVisita = 'inventario' | 'perchado' | 'ambos'
export const TIPOS_VISITA: Record<TipoVisita, string> = { inventario: 'Inventario de percha', perchado: 'Perchado (ingreso de producto)', ambos: 'Inventario y perchado' }
const conInventario = (t?: TipoVisita) => t !== 'perchado'
const conPerchado = (t?: TipoVisita) => t === 'perchado' || t === 'ambos'

export default function Visitas() {
  const [sp, setSp] = useSearchParams()
  const id = sp.get('v')
  if (id) return <PantallaVisita id={id} volver={() => setSp({})} />
  return <ListaVisitas abrir={v => setSp({ v })} />
}

function ListaVisitas({ abrir }: { abrir: (id: string) => void }) {
  const { puede } = useAuth()
  const editar = puede('visitas', true)
  const [sucs, setSucs] = useState<Suc[]>([])
  const [visitas, setVisitas] = useState<(Visita & { visita_items: { aprobado: number | null; sugerido: number | null }[] })[]>([])
  const [tab, setTab] = useState<'pendientes' | 'historial'>('pendientes')
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  const H = hoy()
  const [fv, setFv] = useState(H)
  const [elegir, setElegir] = useState<Suc | null>(null)
  const [diasInv, setDiasInv] = useState(15)
  useEffect(() => { supabase.from('parametros').select('valor').eq('clave', 'frecuencia_inventario_dias').maybeSingle().then(({ data }) => { if (data) setDiasInv(Number(data.valor)) }) }, [])
  useEffect(() => {
    Promise.all([
      supabase.from('v_sucursales').select('id,nombre,cadena_id,cadena_nombre,zona,frecuencia_visita_dias,ultimo_perchado,proximo_perchado,ultimo_inventario,proximo_inventario,activo').eq('activo', true).order('nombre'),
      supabase.from('visitas').select('*, visita_items(aprobado,sugerido)').neq('estado', 'anulada').order('inicio', { ascending: false }).limit(200)
    ]).then(([a, b]) => {
      if (a.error || b.error) {
        const c = leerCache()
        if (c && esErrorRed(a.error || b.error)) { setSucs(c.sucs); setMsg(`Sin internet: trabajas con los datos guardados el ${new Date(c.guardado).toLocaleString('es-EC')}. Lo que registres se enviará solo.`); return }
        setMsg(errorTexto(a.error || b.error))
      }
      setSucs((a.data || []) as Suc[]); setVisitas((b.data || []) as typeof visitas)
      if (!a.error) prepararSinConexion((a.data || []) as Suc[])
    })
  }, [])
  const abierta = (s: string) => visitas.find(v => v.sucursal_id === s && v.estado === 'en_curso')
  async function iniciar(s: Suc, tipo: TipoVisita) {
    setElegir(null)
    if (!fv || fv > H) return setMsg('La fecha de la visita no puede ser futura.')
    const id = uuid()
    try {
      const r = await ejecutar(`Visita ${s.cadena_nombre} ${s.nombre}`, [{ t: 'upsert', tabla: 'visitas', filas: [{ id, sucursal_id: s.id, fecha: fv, tipo }] }, ...(tipo === 'perchado' ? [] : [{ t: 'rpc' as const, fn: 'visita_calcular', args: { p_visita: id } }])])
      if (r === 'en_cola') localStorage.setItem(`maboli-visita-local-${id}`, JSON.stringify({ id, sucursal_id: s.id, fecha: fv, tipo, inicio: new Date().toISOString(), estado: 'en_curso', observaciones: null, proxima_visita: null, pedido_id: null }))
    } catch (e) { return setMsg(errorTexto(e)) }
    abrir(id)
  }
  const urgente = (s: Suc) => [s.proximo_inventario || '0000', s.proximo_perchado || '0000'].sort()[0]
  const orden = [...sucs].sort((a, b) => urgente(a).localeCompare(urgente(b)))
    .filter(s => !q || `${s.nombre} ${s.cadena_nombre} ${s.zona || ''}`.toLowerCase().includes(q.toLowerCase()))
  const nom = (id: string) => sucs.find(s => s.id === id)
  const faltaInv = (s: Suc) => !s.proximo_inventario || s.proximo_inventario <= H
  const faltaPer = (s: Suc) => !!s.proximo_perchado && s.proximo_perchado <= H
  const invAtras = sucs.filter(faltaInv).length, perAtras = sucs.filter(faltaPer).length
  return (
    <>
      <div className="encabezado"><h1>Visitas e inventarios de percha</h1></div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="kpis">
        <div className={`kpi ${invAtras ? 'alerta' : ''}`}><b>{invAtras}</b><span>sucursales que necesitan inventario</span></div>
        <div className={`kpi ${perAtras ? 'alerta' : ''}`}><b>{perAtras}</b><span>perchados atrasados</span></div>
        <div className="kpi"><b>{visitas.filter(v => v.estado === 'finalizada' && !v.pedido_id && v.visita_items.some(i => (i.aprobado ?? i.sugerido ?? 0) > 0)).length}</b><span>sugeridos sin pedido</span></div>
      </div>
      <div className="pestanas">
        <button className={tab === 'pendientes' ? 'sel' : ''} onClick={() => setTab('pendientes')}>Por visitar</button>
        <button className={tab === 'historial' ? 'sel' : ''} onClick={() => setTab('historial')}>Historial</button>
      </div>
      {tab === 'pendientes' ? <>
        <div className="tarjeta filtros"><input placeholder="Buscar sucursal, cadena o zona" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar" />
          {editar && <label className="fecha-visita">Fecha de la visita <input type="date" value={fv} max={H} min={sumarDias(H, -30)} onChange={e => setFv(e.target.value)} />{fv !== H && <small className="alerta">Visita de un día pasado</small>}</label>}</div>
        <div className="tarjeta tabla-env">
          {orden.length ? <table className="tabla apilable"><thead><tr><th>Sucursal</th><th>Inventario</th><th>Perchado</th><th></th></tr></thead><tbody>
            {orden.map(s => { const ab = abierta(s.id)
              return <tr key={s.id}><td data-l="Sucursal"><b>{s.nombre}</b><div className="detalle">{s.cadena_nombre}{s.zona ? ` · ${s.zona}` : ''}</div></td>
                <td data-l="Inventario" className={`nw ${faltaInv(s) ? 'alerta' : ''}`}>{!s.ultimo_inventario ? 'Nunca' : faltaInv(s) ? `Falta (último ${fecha(s.ultimo_inventario)})` : `Toca el ${fecha(s.proximo_inventario)}`}</td>
                <td data-l="Perchado" className={`nw ${faltaPer(s) ? 'alerta' : ''}`}>{s.ultimo_perchado ? `${faltaPer(s) ? 'Atrasado · ' : ''}último ${fecha(s.ultimo_perchado)}` : '—'}</td>
                <td>{editar && (ab ? <button className="btn chico-b" onClick={() => abrir(ab.id)}>Continuar visita</button>
                  : <button className={faltaInv(s) || faltaPer(s) ? 'btn chico-b' : 'btn-claro chico'} onClick={() => setElegir(s)}>Registrar visita</button>)}</td></tr> })}
          </tbody></table> : <Vacio>No hay sucursales activas. Agrégalas en Supermercados y sucursales.</Vacio>}
        </div>
      </> : <div className="tarjeta tabla-env">
        {visitas.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Sucursal</th><th>Visita</th><th className="n">Sugerido</th><th>Pedido</th><th></th></tr></thead><tbody>
          {visitas.map(v => <tr key={v.id}><td data-l="Fecha" className="nw">{fecha(v.fecha)}</td>
            <td data-l="Sucursal"><b>{nom(v.sucursal_id)?.nombre || '—'}</b><div className="detalle">{nom(v.sucursal_id)?.cadena_nombre}</div></td>
            <td data-l="Tipo">{TIPOS_VISITA[v.tipo || 'inventario']} <span className={`estado ${v.estado === 'finalizada' ? 'ok' : 'aviso'}`}>{v.estado === 'finalizada' ? 'Finalizada' : 'En curso'}</span></td>
            <td data-l="Sugerido" className="n">{v.visita_items.reduce((a, i) => a + (i.aprobado ?? i.sugerido ?? 0), 0)} u.</td>
            <td data-l="Pedido">{v.pedido_id ? <span className="estado ok">Creado</span> : '—'}</td>
            <td><button className="btn-claro chico" onClick={() => abrir(v.id)}>{v.estado === 'en_curso' ? 'Continuar' : 'Ver'}</button></td></tr>)}
        </tbody></table> : <Vacio>Aún no hay visitas.</Vacio>}
      </div>}
      <p className="nota">Arriba salen las sucursales más urgentes. El inventario de percha toca cada {diasInv} días (se cambia en Parámetros); el perchado según la frecuencia de cada sucursal.</p>
      <Modal titulo={elegir ? `${elegir.nombre} · ¿qué hiciste?` : ''} abierto={!!elegir} cerrar={() => setElegir(null)} ancho={460}>
        {elegir && <div className="tipo-visita">
          <p className="nota">Fecha: <b>{fecha(fv)}</b>{fv !== H ? ' (día pasado)' : ''}</p>
          <button className="btn" onClick={() => iniciar(elegir, 'inventario')}>📋 Inventario de percha<small>Contar lo que hay y sacar el sugerido</small></button>
          <button className="btn" onClick={() => iniciar(elegir, 'perchado')}>📦 Perchado<small>Ingresé producto (entrega de pedido)</small></button>
          <button className="btn-claro" onClick={() => iniciar(elegir, 'ambos')}>📋 + 📦 Las dos cosas</button>
        </div>}
      </Modal>
    </>
  )
}

/** Pantalla de la visita: pensada para el celular, guarda en el teléfono mientras no haya internet */
function PantallaVisita({ id, volver }: { id: string; volver: () => void }) {
  const { puede } = useAuth()
  const editar = puede('visitas', true)
  const [v, setV] = useState<Visita | null>(null)
  const [suc, setSuc] = useState<Suc | null>(null)
  const [items, setItems] = useState<VItem[]>([])
  const [prods, setProds] = useState<ProdV[]>([])
  const [sabores, setSabores] = useState<Sabor[]>([])
  const [fotos, setFotos] = useState<{ id: string; path: string }[]>([])
  const [cap, setCap] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState<{ t: 'ok' | 'error' | 'info'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [dev, setDev] = useState<string | null>(null)
  const [proxima, setProxima] = useState('')
  const [obs, setObs] = useState('')
  const CLAVE = `maboli-visita-${id}`

  const cargar = useCallback(async () => {
    const { data: vis0, error } = await supabase.from('visitas').select('*').eq('id', id).maybeSingle()
    const vLocal = visitaLocal(id), cache = leerCache()
    if ((error && esErrorRed(error)) || (!vis0 && vLocal)) {
      // Sin internet (o la visita aún no llega al servidor): se arma con la copia del celular
      const vl = vLocal, c = cache
      if (!vl || !c) { setMsg({ t: 'error', m: 'Sin internet y sin datos guardados de esta visita en el celular.' }); return }
      const su = c.sucs.find(x => x.id === vl.sucursal_id) || null
      setV(vl); setSuc(su); setProds(c.prods); setSabores(c.sabores)
      const guard = JSON.parse(localStorage.getItem(CLAVE) || '{}') as Record<string, Partial<VItem>>
      const cod = c.codificados.filter(x => su && x.cadena_id === su.cadena_id && (!x.sucursal_id || x.sucursal_id === su.id)).map(x => x.producto_id)
      setItems([...new Set(cod)].map(pid => ({ producto_id: pid, percha: 0, bodega: 0, por_vencer: 0, vence_proximo: null, aprobado: null, nota: null, ...(guard[pid] || {}) }) as unknown as VItem))
      setProxima(sumarDias(vl.fecha, su?.frecuencia_visita_dias || 7))
      setMsg({ t: 'info', m: 'Sin internet: registra los conteos; se enviarán y el sugerido se calculará al volver la señal.' })
      return
    }
    if (error || !vis0) { setMsg({ t: 'error', m: errorTexto(error || 'Visita no encontrada') }); return }
    const vis = vis0
    setV(vis as Visita); setObs(vis.observaciones || '')
    const [s, it, p, sa, f, c] = await Promise.all([
      supabase.from('v_sucursales').select('*').eq('id', vis.sucursal_id).single(),
      supabase.from('visita_items').select('*').eq('visita_id', id),
      supabase.from('productos').select('id,nombre_comercial,codigo_interno,foto_path,sabor_id,unidades_caja'),
      supabase.from('sabores').select('id,color'),
      supabase.from('visita_fotos').select('id,path').eq('visita_id', id),
      supabase.from('percha_capacidad').select('producto_id,capacidad').eq('sucursal_id', vis.sucursal_id)
    ])
    setSuc(s.data as Suc); setProds((p.data || []) as ProdV[]); setSabores((sa.data || []) as Sabor[]); setFotos(f.data || [])
    setCap(Object.fromEntries((c.data || []).map(x => [x.producto_id, x.capacidad])))
    let lista = (it.data || []) as VItem[]
    // Si hay datos guardados en el celular sin enviar, mandan esos
    const local = localStorage.getItem(CLAVE)
    if (local && vis.estado === 'en_curso') {
      const m = JSON.parse(local) as Record<string, Partial<VItem>>
      lista = lista.map(i => ({ ...i, ...(m[i.producto_id] || {}) }))
      setMsg({ t: 'info', m: 'Se recuperaron conteos guardados en este celular. Pulsa "Guardar y calcular" para enviarlos.' })
    }
    setItems(lista)
    const fr = (s.data as Suc)?.frecuencia_visita_dias || 7
    setProxima(vis.proxima_visita || sumarDias(vis.fecha, fr))
  }, [id, CLAVE])
  useEffect(() => { cargar() }, [cargar])

  const abierta = v?.estado === 'en_curso' && editar
  const prod = (pid: string) => prods.find(p => p.id === pid)
  const urls = useFotos(prods.filter(p => items.some(i => i.producto_id === p.id)).map(p => p.foto_path))
  const [fotoUrls, setFotoUrls] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!fotos.length) return
    supabase.storage.from('visitas').createSignedUrls(fotos.map(f => f.path), 3600).then(({ data }) =>
      setFotoUrls(Object.fromEntries((data || []).filter(d => d.path).map(d => [d.path!, d.signedUrl]))))
  }, [fotos])

  function cambiar(pid: string, c: Partial<VItem>) {
    const nuevos = items.map(i => i.producto_id === pid ? { ...i, ...c } : i)
    setItems(nuevos)
    const guardado: Record<string, Partial<VItem>> = {}
    for (const i of nuevos) guardado[i.producto_id] = { percha: i.percha, bodega: i.bodega, por_vencer: i.por_vencer, vence_proximo: i.vence_proximo, aprobado: i.aprobado }
    localStorage.setItem(CLAVE, JSON.stringify(guardado))
  }

  async function guardar(): Promise<boolean | 'en_cola'> {
    setOcupado(true); setMsg(null)
    const filas = items.map(i => ({ visita_id: id, producto_id: i.producto_id, percha: i.percha || 0, bodega: i.bodega || 0, por_vencer: i.por_vencer || 0, vence_proximo: i.vence_proximo || null, aprobado: i.aprobado ?? null, nota: i.nota }))
    try {
      const q = await ejecutar(`Conteos de visita ${suc?.nombre || ''}`, [{ t: 'upsert', tabla: 'visita_items', filas, conflicto: 'visita_id,producto_id', ignorar: false }, { t: 'rpc', fn: 'visita_calcular', args: { p_visita: id } }])
      if (q === 'en_cola') { setOcupado(false); setMsg({ t: 'info', m: 'Sin internet: los conteos quedaron guardados y se enviarán solos. El sugerido se calcula al volver la señal.' }); return 'en_cola' }
    } catch (e) { setOcupado(false); setMsg({ t: 'error', m: errorTexto(e) }); return false }
    const c = await supabase.rpc('visita_calcular', { p_visita: id })
    setOcupado(false)
    if (c.error) { setMsg({ t: 'error', m: errorTexto(c.error) }); return false }
    localStorage.removeItem(CLAVE)
    setItems(c.data as VItem[])
    setMsg({ t: 'ok', m: 'Conteos guardados y sugerido calculado.' })
    return true
  }
  async function finalizar() {
    const g = conInventario(v?.tipo) ? await guardar() : true
    if (!g) return
    if (g === 'en_cola') {
      await ejecutar(`Finalizar visita ${suc?.nombre || ''}`, [{ t: 'rpc', fn: 'visita_finalizar', args: { p_visita: id, p_proxima: proxima || null, p_observaciones: obs || null }, ignorarError: 'ya está finalizada' }]).catch(() => null)
      localStorage.removeItem(`maboli-visita-local-${id}`)
      setMsg({ t: 'ok', m: `Visita cerrada sin internet. Se enviará sola; próxima visita: ${fecha(proxima)}.` }); return
    }
    setOcupado(true)
    const { error } = await supabase.rpc('visita_finalizar', { p_visita: id, p_proxima: proxima || null, p_observaciones: obs || null })
    setOcupado(false)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setMsg({ t: 'ok', m: `Visita finalizada. Próxima visita: ${fecha(proxima)}.` }); cargar() }
  }
  async function anular() {
    const { error } = await supabase.from('visitas').delete().eq('id', id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { localStorage.removeItem(CLAVE); volver() }
  }
  async function subirFoto(file?: File) {
    if (!file) return
    setOcupado(true)
    try {
      const blob = await comprimir(file, 1280)
      const path = `visitas/${id}/${Date.now()}.webp`
      const up = await supabase.storage.from('visitas').upload(path, blob, { contentType: 'image/webp' })
      if (up.error) throw up.error
      const r = await supabase.from('visita_fotos').insert({ visita_id: id, path }).select('id,path').single()
      if (r.error) throw r.error
      setFotos([...fotos, r.data])
    } catch (e) { setMsg({ t: 'error', m: 'No se pudo subir la foto: ' + errorTexto(e) }) }
    setOcupado(false)
  }
  async function guardarCap(pid: string, valor: string) {
    const n = valor === '' ? null : Number(valor)
    const r = n == null ? await supabase.from('percha_capacidad').delete().eq('sucursal_id', v!.sucursal_id).eq('producto_id', pid)
      : await supabase.from('percha_capacidad').upsert({ sucursal_id: v!.sucursal_id, producto_id: pid, capacidad: n })
    if (r.error) setMsg({ t: 'error', m: errorTexto(r.error) }); else setCap(c => { const x = { ...c }; if (n == null) delete x[pid]; else x[pid] = n; return x })
  }

  if (!v || !suc) return <>{msg && <Aviso tipo="error">{msg.m}</Aviso>}<p>Cargando…</p></>
  const ordenados = [...items].sort((a, b) => (prod(a.producto_id)?.nombre_comercial || '').localeCompare(prod(b.producto_id)?.nombre_comercial || ''))
  return (
    <>
      <div className="encabezado"><h1>{suc.nombre}</h1><button className="btn-claro" onClick={volver}>← Volver</button></div>
      <p className="nota"><b>{TIPOS_VISITA[v.tipo || 'inventario']}</b> · {suc.cadena_nombre} · visita del {editar && !visitaLocal(id) ? <FechaVisita id={id} actual={v.fecha} listo={(m, ok) => { setMsg({ t: ok ? 'ok' : 'error', m }); if (ok) cargar() }} /> : fecha(v.fecha)} · <span className={`estado ${v.estado === 'finalizada' ? 'ok' : 'aviso'}`}>{v.estado === 'finalizada' ? 'Finalizada' : 'En curso'}</span></p>
      {msg && <Aviso tipo={msg.t === 'info' ? 'info' : msg.t}>{msg.m}</Aviso>}
      {v.estado === 'finalizada' ? <>
        {conPerchado(v.tipo) && <ResumenPerchado visita={v} items={items} prods={prods} />}
        {conInventario(v.tipo) && <ResumenSugerido visita={v} suc={suc} items={items} prods={prods} recargar={cargar} />}
      </> : <>
        {conPerchado(v.tipo) && <Perchado visita={v} editar={!!abierta} prods={prods} listo={m => { setMsg(m); cargar() }} />}
        {conInventario(v.tipo) && <><h2 className="subtitulo">Inventario de percha</h2>
        <div className="visita-items">
          {ordenados.map(i => { const p = prod(i.producto_id); if (!p) return null
            return <div key={i.producto_id} className="visita-item tarjeta">
              <header><Mini url={p.foto_path ? urls[p.foto_path] : undefined} color={sabores.find(s => s.id === p.sabor_id)?.color} nombre={p.nombre_comercial} tam={52} />
                <div><b>{p.nombre_comercial}</b><div className="detalle">Antes: {i.inv_anterior ?? '—'} · Entregado desde entonces: {i.entregado ?? 0}{i.devuelto ? ` · Devuelto: ${i.devuelto}` : ''}</div></div></header>
              <div className="conteo">
                <Campo label="En percha"><input type="number" inputMode="numeric" min="0" value={i.percha || ''} placeholder="0" disabled={!abierta} onChange={e => cambiar(i.producto_id, { percha: Number(e.target.value) })} /></Campo>
                <Campo label="En bodega"><input type="number" inputMode="numeric" min="0" value={i.bodega || ''} placeholder="0" disabled={!abierta} onChange={e => cambiar(i.producto_id, { bodega: Number(e.target.value) })} /></Campo>
                <Campo label="Por vencer"><input type="number" inputMode="numeric" min="0" value={i.por_vencer || ''} placeholder="0" disabled={!abierta} onChange={e => cambiar(i.producto_id, { por_vencer: Number(e.target.value) })} /></Campo>
                <Campo label="Vence primero"><input type="date" value={i.vence_proximo || ''} disabled={!abierta} onChange={e => cambiar(i.producto_id, { vence_proximo: e.target.value || null })} /></Campo>
              </div>
              {i.sugerido != null && <div className="sug-linea">
                <span>Vende ≈ <b>{i.rotacion_dia != null ? cant(i.rotacion_dia, 1) : '—'}</b>/día</span>
                <span>Sugerido <b>{i.sugerido}</b></span>
                <label>Aprobar <input type="number" min="0" className="num" value={i.aprobado ?? ''} placeholder={String(i.sugerido)} disabled={!abierta} onChange={e => cambiar(i.producto_id, { aprobado: e.target.value === '' ? null : Number(e.target.value) })} /></label>
              </div>}
              {i.sugerido != null && i.rotacion_dia == null && <p className="nota">Sin historial de ventas aquí: escribe el espacio en percha o aprueba la cantidad a mano.</p>}
              <div className="fila">
                <label className="detalle">Espacio en percha <input type="number" min="0" className="num" defaultValue={cap[i.producto_id] ?? ''} placeholder="sin tope" disabled={!abierta} onBlur={e => e.target.value !== String(cap[i.producto_id] ?? '') && guardarCap(i.producto_id, e.target.value)} /></label>
                {abierta && <button className="btn-claro chico" onClick={() => setDev(dev === i.producto_id ? null : i.producto_id)}>Registrar devolución</button>}
              </div>
              {dev === i.producto_id && <FormDevVisita visita={v} sucursal={suc} producto={p} listo={t => { setDev(null); setMsg({ t: 'ok', m: t }) }} />}
            </div> })}
          {!items.length && <Vacio>Esta sucursal no tiene productos codificados. Agrégalos en el catálogo (precios por cliente).</Vacio>}
        </div></>}
        <section className="tarjeta"><h2>Fotos de la percha</h2>
          <div className="fotos-visita">{fotos.map(f => fotoUrls[f.path] ? <img key={f.id} src={fotoUrls[f.path]} alt="Foto de percha" /> : null)}</div>
          {abierta && <label className="btn-claro subir">📷 Agregar foto<input type="file" accept="image/*" capture="environment" hidden onChange={e => subirFoto(e.target.files?.[0])} /></label>}
        </section>
        {abierta && <section className="tarjeta form"><h2>Terminar</h2>
          <div className="grid2">
            <Campo label="Próxima visita"><input type="date" value={proxima} onChange={e => setProxima(e.target.value)} /></Campo>
            <Campo label="Observaciones"><input value={obs} onChange={e => setObs(e.target.value)} placeholder="Ej.: pidieron más merengue de fresa" /></Campo>
          </div>
          <div className="acciones">
            <Confirmar texto="Anular visita" pregunta="¿Borrar esta visita?" accion={anular} />
            {conInventario(v.tipo) && <button className="btn-claro" disabled={ocupado} onClick={guardar}>{ocupado ? 'Guardando…' : 'Guardar y calcular'}</button>}
            <Confirmar texto="Finalizar visita" clase="btn" pregunta={conPerchado(v.tipo) && v.pedido_entregado ? '¿Finalizar? El pedido elegido quedará entregado.' : '¿Finalizar? Ya no se podrán cambiar los conteos.'} accion={finalizar} />
          </div>
        </section>}
      </>}
    </>
  )
}

function FormDevVisita({ visita, sucursal, producto, listo }: { visita: Visita; sucursal: Suc; producto: ProdV; listo: (t: string) => void }) {
  const [f, setF] = useState({ cantidad: '', motivo: 'vencido', lote: '', vencimiento: '' })
  const [msg, setMsg] = useState('')
  async function guardar() {
    if (!(Number(f.cantidad) > 0)) return setMsg('Escribe la cantidad.')
    const { data: pc } = await supabase.from('producto_cliente').select('precio,sucursal_id').eq('producto_id', producto.id).eq('cadena_id', sucursal.cadena_id).eq('activo', true)
    const precio = (pc || []).find(x => x.sucursal_id === sucursal.id)?.precio ?? (pc || []).find(x => !x.sucursal_id)?.precio ?? 0
    try {
      const r = await ejecutar(`Devolución ${producto.nombre_comercial}`, [{ t: 'upsert', tabla: 'devoluciones', filas: [{ id: crypto.randomUUID(),
        sucursal_id: sucursal.id, producto_id: producto.id, cantidad: Number(f.cantidad), motivo: f.motivo, lote: f.lote || null,
        vencimiento: f.vencimiento || null, valor_unitario: precio, visita_id: visita.id, fecha: visita.fecha }] }])
      listo(r === 'en_cola' ? `Devolución de ${f.cantidad} ${producto.nombre_comercial} guardada sin internet (el valor se revisa en Devoluciones).` : `Devolución de ${f.cantidad} ${producto.nombre_comercial} registrada.`)
    } catch (e) { setMsg(errorTexto(e)) }
  }
  return <div className="dev-visita">
    <div className="grid2 compacto">
      <Campo label="Unidades"><input type="number" inputMode="numeric" min="1" value={f.cantidad} onChange={e => setF({ ...f, cantidad: e.target.value })} /></Campo>
      <Campo label="Motivo"><select value={f.motivo} onChange={e => setF({ ...f, motivo: e.target.value })}>{Object.entries(MOTIVOS_DEV).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
      <Campo label="Lote"><input value={f.lote} onChange={e => setF({ ...f, lote: e.target.value })} /></Campo>
      <Campo label="Vence"><input type="date" value={f.vencimiento} onChange={e => setF({ ...f, vencimiento: e.target.value })} /></Campo>
    </div>
    {msg && <Aviso tipo="error">{msg}</Aviso>}
    <button className="btn chico-b" onClick={guardar}>Guardar devolución</button>
    <p className="nota">Lo devuelto no vuelve al inventario para la venta.</p>
  </div>
}

/** Resumen del sugerido: aprobar cantidades, compartir y convertir en pedido */
export function ResumenSugerido({ visita, suc, items, prods, recargar }: { visita: Visita; suc: Suc; items: VItem[]; prods: ProdV[]; recargar: () => void }) {
  const { puede } = useAuth()
  const [apr, setApr] = useState<Record<string, number>>(() => Object.fromEntries(items.map(i => [i.producto_id, i.aprobado ?? i.sugerido ?? 0])))
  useEffect(() => { setApr(Object.fromEntries(items.map(i => [i.producto_id, i.aprobado ?? i.sugerido ?? 0]))) }, [items])
  const [entrega, setEntrega] = useState(sumarDias(hoy(), 1))
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const prod = (id: string) => prods.find(p => p.id === id)
  const lineas = useMemo(() => items.filter(i => (apr[i.producto_id] || 0) > 0).sort((a, b) => (prod(a.producto_id)?.nombre_comercial || '').localeCompare(prod(b.producto_id)?.nombre_comercial || '')), [items, apr]) // eslint-disable-line react-hooks/exhaustive-deps
  const cambiado = items.some(i => (i.aprobado ?? i.sugerido ?? 0) !== (apr[i.producto_id] || 0))
  const texto = () => `Sugerido Maboli · ${suc.cadena_nombre} ${suc.nombre} · ${fecha(visita.fecha)}\n` +
    lineas.map(i => `• ${prod(i.producto_id)?.nombre_comercial}: ${apr[i.producto_id]} u.`).join('\n') + `\nTotal: ${lineas.reduce((a, i) => a + apr[i.producto_id], 0)} unidades`

  async function guardarAprobado() {
    const { error } = await supabase.rpc('visita_aprobar', { p_visita: visita.id, p_items: Object.entries(apr).map(([producto_id, aprobado]) => ({ producto_id, aprobado })) })
    if (error) { setMsg({ t: 'error', m: errorTexto(error) }); return false }
    recargar(); return true
  }
  function imprimir() {
    const w = window.open('', '_blank'); if (!w) return
    w.document.write(`<html><head><title>Sugerido ${suc.nombre}</title><style>body{font-family:sans-serif;color:#3A2A20;padding:24px}h1{color:#5B3A29}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #E6D8C5;padding:8px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
      <h1>Maboli · Sugerido de reposición</h1><p>${suc.cadena_nombre} · ${suc.nombre}<br>Visita del ${fecha(visita.fecha)}</p>
      <table><thead><tr><th>Producto</th><th class="n">En percha + bodega</th><th class="n">Cantidad sugerida</th></tr></thead><tbody>
      ${lineas.map(i => `<tr><td>${prod(i.producto_id)?.nombre_comercial}</td><td class="n">${i.percha + i.bodega}</td><td class="n"><b>${apr[i.producto_id]}</b></td></tr>`).join('')}
      </tbody></table><script>print()</script></body></html>`)
    w.document.close()
  }
  async function crearPedido() {
    if (cambiado && !(await guardarAprobado())) return
    if (!lineas.length) return setMsg({ t: 'error', m: 'No hay cantidades aprobadas.' })
    setOcupado(true)
    const { data: iv } = await supabase.from('parametros').select('valor').eq('clave', 'iva_porcentaje').maybeSingle()
    const { data: pc } = await supabase.from('producto_cliente').select('producto_id,sucursal_id,codigo_comercial,precio,vigente_desde').eq('cadena_id', suc.cadena_id).eq('activo', true).order('vigente_desde', { ascending: false })
    const precio = (pid: string) => (pc || []).find(x => x.producto_id === pid && x.sucursal_id === suc.id) || (pc || []).find(x => x.producto_id === pid && !x.sucursal_id)
    const { data, error } = await supabase.rpc('pedido_guardar', { p: {
      numero: `SUG-${visita.fecha.replace(/-/g, '').slice(2)}-${visita.id.slice(0, 4).toUpperCase()}`, origen: 'sugerido', cadena_id: suc.cadena_id, sucursal_id: suc.id,
      fecha_pedido: hoy(), fecha_entrega: entrega, iva_pct: Number(iv?.valor ?? 15), observaciones: 'Desde la visita del ' + fecha(visita.fecha), es_prueba: false,
      items: lineas.map(i => ({ producto_id: i.producto_id, codigo_comercial: precio(i.producto_id)?.codigo_comercial || null, cantidad: apr[i.producto_id], precio_unitario: Number(precio(i.producto_id)?.precio || 0), descuento_pct: 0 }))
    } })
    if (error) { setOcupado(false); return setMsg({ t: 'error', m: errorTexto(error) }) }
    const r = await supabase.rpc('visita_vincular_pedido', { p_visita: visita.id, p_pedido: data })
    setOcupado(false)
    if (r.error) return setMsg({ t: 'error', m: errorTexto(r.error) })
    setMsg({ t: 'ok', m: 'Pedido creado. Ya reserva inventario; revísalo en Pedidos (ajusta el IVA si aplica).' }); recargar()
  }
  const total = lineas.reduce((a, i) => a + apr[i.producto_id], 0)
  return (
    <section className="tarjeta"><h2>Sugerido de reposición</h2>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tabla-env"><table className="tabla apilable"><thead><tr><th>Producto</th><th className="n">Hay</th><th className="n">Vende/día</th><th className="n">Sugerido</th><th className="n">Aprobado</th></tr></thead><tbody>
        {[...items].sort((a, b) => (b.sugerido || 0) - (a.sugerido || 0)).map(i => <tr key={i.producto_id}>
          <td data-l="Producto"><b>{prod(i.producto_id)?.nombre_comercial}</b>{i.vence_proximo && <div className={`detalle ${i.vence_proximo <= sumarDias(hoy(), 30) ? 'alerta' : ''}`}>vence {fecha(i.vence_proximo)}{i.por_vencer ? ` · ${i.por_vencer} por vencer` : ''}</div>}</td>
          <td data-l="Hay" className="n">{i.percha + i.bodega}</td>
          <td data-l="Vende/día" className="n">{i.rotacion_dia != null ? cant(i.rotacion_dia, 1) : '—'}</td>
          <td data-l="Sugerido" className="n">{i.sugerido ?? 0}</td>
          <td data-l="Aprobado" className="n">{!visita.pedido_id && puede('visitas', true) ? <input type="number" min="0" className="num" value={apr[i.producto_id] ?? 0} onChange={e => setApr({ ...apr, [i.producto_id]: Number(e.target.value) })} aria-label="Aprobado" /> : <b>{apr[i.producto_id]}</b>}</td>
        </tr>)}
      </tbody></table></div>
      <p><b>Total: {total} unidades</b></p>
      <div className="acciones">
        {cambiado && !visita.pedido_id && <button className="btn-claro" onClick={guardarAprobado}>Guardar cambios</button>}
        <a className="btn-claro" href={`https://wa.me/?text=${encodeURIComponent(texto())}`} target="_blank" rel="noopener">Compartir por WhatsApp</a>
        <button className="btn-claro" onClick={imprimir}>Imprimir / PDF</button>
        {!visita.pedido_id && puede('pedidos', true) && total > 0 && <>
          <label className="detalle">Entrega <input type="date" value={entrega} onChange={e => setEntrega(e.target.value)} /></label>
          <Confirmar texto="Convertir en pedido" clase="btn" pregunta="¿Crear el pedido? Reservará inventario." accion={crearPedido} deshabilitado={ocupado} />
        </>}
        {visita.pedido_id && <span className="estado ok">Ya es pedido</span>}
      </div>
      <p className="nota">El sugerido no reserva inventario hasta convertirse en pedido. Usa lo que vendió desde la visita anterior, las últimas visitas, el espacio en percha, la vida útil, lo ya pedido y las devoluciones.</p>
    </section>
  )
}

/** La fecha de la visita se puede corregir (hasta 30 días atrás, nunca futura) */
function FechaVisita({ id, actual, listo }: { id: string; actual: string; listo: (m: string, ok: boolean) => void }) {
  const H = hoy()
  const [f, setF] = useState(actual)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => setF(actual), [actual])
  async function cambiar() {
    setOcupado(true)
    const { error } = await supabase.rpc('visita_cambiar_fecha', { p_visita: id, p_fecha: f })
    setOcupado(false)
    if (error) { setF(actual); listo(errorTexto(error), false) } else listo(`Fecha de la visita cambiada al ${fecha(f)}.`, true)
  }
  return <span className="fecha-visita"><input type="date" value={f} max={H} min={sumarDias(H, -30)} onChange={e => setF(e.target.value)} aria-label="Fecha de la visita" />
    {f !== actual && <button className="btn chico-b" disabled={ocupado || !f} onClick={cambiar}>{ocupado ? 'Guardando…' : 'Cambiar fecha'}</button>}</span>
}

type PedPerchar = { id: string; numero: string; estado: string; fecha_entrega: string; pedido_items: { producto_id: string; cantidad: number; despachado: number }[] }
const EST_PED: Record<string, string> = { recibido: 'Por despachar', pendiente_produccion: 'Esperando producción', en_preparacion: 'En preparación', listo_despacho: 'Listo para despachar', despachado: 'Despachado' }

/** Perchado: se elige el pedido que se entregó; al finalizar queda despachado y entregado */
function Perchado({ visita, editar, prods, listo }: { visita: Visita; editar: boolean; prods: ProdV[]; listo: (m: { t: 'ok' | 'error' | 'info'; m: string }) => void }) {
  const [peds, setPeds] = useState<PedPerchar[] | null>(null)
  const [sel, setSel] = useState<string | null>(visita.pedido_entregado || null)
  useEffect(() => {
    supabase.from('pedidos').select('id,numero,estado,fecha_entrega,pedido_items(producto_id,cantidad,despachado)').eq('sucursal_id', visita.sucursal_id)
      .in('estado', ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho', 'despachado']).order('fecha_entrega')
      .then(({ data, error }) => { if (error) { setPeds([]); listo({ t: 'info', m: esErrorRed(error) ? 'Sin internet: elige el pedido cuando vuelva la señal.' : errorTexto(error) }) } else setPeds((data || []) as PedPerchar[]) })
  }, [visita.sucursal_id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (peds && peds.length === 1 && !visita.pedido_entregado && editar) elegir(peds[0].id) }, [peds]) // eslint-disable-line react-hooks/exhaustive-deps
  async function elegir(id: string | null) {
    setSel(id)
    const { error } = await supabase.from('visitas').update({ pedido_entregado: id }).eq('id', visita.id)
    if (error) listo({ t: 'error', m: errorTexto(error) })
  }
  const nom = (pid: string) => prods.find(p => p.id === pid)?.nombre_comercial || 'Producto'
  const p = peds?.find(x => x.id === sel)
  return <section className="tarjeta perchado"><h2>📦 Perchado · ingreso de producto</h2>
    {peds == null ? <p>Cargando pedidos…</p> : <>
      <p className="nota">{peds.length ? '¿Qué pedido entregaste y perchaste?' : 'No hay pedidos pendientes para esta sucursal.'}</p>
      <div className="opciones-pedido">
        {peds.map(x => <label key={x.id} className={sel === x.id ? 'sel' : ''}><input type="radio" name="ped" checked={sel === x.id} disabled={!editar} onChange={() => elegir(x.id)} />
          <span><b>Pedido {x.numero}</b><small>{EST_PED[x.estado] || x.estado} · entrega {fecha(x.fecha_entrega)} · {(x.pedido_items || []).reduce((a, i) => a + i.cantidad, 0)} u.</small></span></label>)}
        <label className={sel == null ? 'sel' : ''}><input type="radio" name="ped" checked={sel == null} disabled={!editar} onChange={() => elegir(null)} />
          <span><b>Sin pedido</b><small>Sólo acomodé producto que ya estaba en el local</small></span></label>
      </div>
      {p && <table className="tabla compacta"><thead><tr><th>Producto</th><th className="n">Unidades</th></tr></thead><tbody>
        {(p.pedido_items || []).map(i => <tr key={i.producto_id}><td>{nom(i.producto_id)}</td><td className="n">{p.estado === 'despachado' ? i.despachado : i.cantidad}</td></tr>)}
      </tbody></table>}
      {p && p.estado !== 'despachado' && <p className="nota">Al finalizar se descuenta de la bodega de Maboli y queda entregado con la fecha de esta visita.</p>}
      {p && p.estado === 'despachado' && <p className="nota">Al finalizar queda entregado con la fecha de esta visita.</p>}
    </>}
  </section>
}

function ResumenPerchado({ visita, items, prods }: { visita: Visita; items: VItem[]; prods: ProdV[] }) {
  const [num, setNum] = useState('')
  useEffect(() => { if (visita.pedido_entregado) supabase.from('pedidos').select('numero').eq('id', visita.pedido_entregado).maybeSingle().then(({ data }) => setNum(data?.numero || '')) }, [visita.pedido_entregado])
  const ing = items.filter(i => (i.ingresado || 0) > 0)
  return <section className="tarjeta perchado"><h2>📦 Perchado</h2>
    {visita.pedido_entregado ? <p>Pedido <b>{num}</b> entregado el {fecha(visita.fecha)}.</p> : <p className="nota">Sin pedido: se acomodó producto del local.</p>}
    {ing.length > 0 && <table className="tabla compacta"><tbody>{ing.map(i => <tr key={i.producto_id}><td>{prods.find(p => p.id === i.producto_id)?.nombre_comercial}</td><td className="n">{i.ingresado} u.</td></tr>)}</tbody></table>}
  </section>
}
