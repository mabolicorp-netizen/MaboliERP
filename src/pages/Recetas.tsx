import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, cant, num, txt } from '../components/ui'

type Ref = { id: string; nombre: string; color?: string; activo: boolean }
type Receta = { id: string; nombre: string; linea_id: string | null; sabor_id: string | null; descripcion: string | null; activo: boolean }
type Version = {
  id: string; receta_id: string; version: number; estado: 'borrador' | 'vigente' | 'historica'; masa_kg_parada: number; merma_pct: number
  procedimiento: string | null; temperatura: string | null; tiempo_min: number | null; notas: string | null; vigente_desde: string | null; creado: string
}
type Ingr = { id: string; version_id: string; material_id: string; cantidad: number; nota: string | null }
type Mat = { id: string; tipo: string; nombre: string; unidad: string; activo: boolean; stock?: number }
type Prod = { id: string; nombre_comercial: string; codigo_interno: string; gramaje_g: number | null; receta_id: string | null; sabor_id: string | null; estado: string }
type Emp = { producto_id: string; material_id: string; cantidad_por_unidad: number }
type Costo = { mano_obra_parada: number; energia_parada: number; indirectos_parada: number }

const ESTADO_V = { borrador: 'Borrador', vigente: 'Vigente', historica: 'Histórica' }

export default function Recetas() {
  const { puede } = useAuth()
  const editar = puede('recetas', true)
  const [recetas, setRecetas] = useState<Receta[]>([])
  const [versiones, setVersiones] = useState<Version[]>([])
  const [sabores, setSabores] = useState<Ref[]>([])
  const [lineas, setLineas] = useState<Ref[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [sel, setSel] = useState<Receta | 'nueva' | null>(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const [r, v, s, l, p] = await Promise.all([
      supabase.from('recetas').select('*').order('nombre'),
      supabase.from('receta_versiones').select('id,receta_id,version,estado'),
      supabase.from('sabores').select('id,nombre,color,activo').order('nombre'),
      supabase.from('lineas').select('id,nombre,activo').order('nombre'),
      supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g,receta_id,sabor_id,estado').order('nombre_comercial')
    ])
    if (r.error) { setError(errorTexto(r.error)); return }
    setRecetas(r.data as Receta[]); setVersiones((v.data || []) as Version[]); setSabores((s.data || []) as Ref[]); setLineas((l.data || []) as Ref[]); setProds((p.data || []) as Prod[])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const lista = recetas.filter(r => !q || r.nombre.toLowerCase().includes(q.toLowerCase()))

  return (
    <>
      <div className="encabezado"><h1>Recetas y fichas técnicas</h1>
        {editar && <button className="btn" onClick={() => setSel('nueva')}>+ Nueva receta</button>}
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="tarjeta filtros"><input placeholder="Buscar receta" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar" /></div>
      {lista.length ? <div className="receta-cards">
        {lista.map(r => {
          const vs = versiones.filter(v => v.receta_id === r.id)
          const vig = vs.find(v => v.estado === 'vigente'), bor = vs.find(v => v.estado === 'borrador')
          const sabor = sabores.find(s => s.id === r.sabor_id)
          const n = prods.filter(p => p.receta_id === r.id).length
          return <button key={r.id} className={`receta-card ${r.activo ? '' : 'apagado'}`} style={{ ['--sabor' as string]: sabor?.color }} onClick={() => setSel(r)}>
            <b>{r.nombre}</b>
            <small>{[sabor?.nombre, lineas.find(l => l.id === r.linea_id)?.nombre].filter(Boolean).join(' · ') || 'Sin sabor ni línea'}</small>
            <span className="fila">{vig ? <span className="estado ok">Versión {vig.version} vigente</span> : <span className="estado aviso">Sin versión aprobada</span>}
              {bor && <span className="estado">Borrador v{bor.version}</span>}</span>
            <small>{n} producto{n === 1 ? '' : 's'} usan esta receta</small>
          </button>
        })}
      </div> : <div className="tarjeta"><Vacio>{recetas.length ? 'Ninguna receta coincide.' : 'Aún no hay recetas. Crea la primera con "+ Nueva receta".'}</Vacio></div>}
      <p className="nota">Una versión aprobada no se modifica: para cambiar una receta se crea una versión nueva y la anterior queda en el historial.</p>
      <Modal titulo={sel === 'nueva' ? 'Nueva receta' : sel ? sel.nombre : ''} abierto={!!sel} cerrar={() => { setSel(null); cargar() }} ancho={980}>
        {sel === 'nueva' && <FormReceta r={null} sabores={sabores} lineas={lineas} listo={r => { cargar(); setSel(r) }} />}
        {sel && sel !== 'nueva' && <Detalle receta={sel} sabores={sabores} lineas={lineas} prods={prods} recargar={cargar} />}
      </Modal>
    </>
  )
}

function FormReceta({ r, sabores, lineas, listo }: { r: Receta | null; sabores: Ref[]; lineas: Ref[]; listo: (r: Receta) => void }) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = { nombre: String(d.get('nombre')).trim(), sabor_id: txt(d.get('sabor_id')), linea_id: txt(d.get('linea_id')), descripcion: txt(d.get('descripcion')), activo: d.get('activo') === 'on' }
    const res = r ? await supabase.from('recetas').update(fila).eq('id', r.id).select().single() : await supabase.from('recetas').insert(fila).select().single()
    if (res.error) { setMsg(errorTexto(res.error)); return }
    if (!r) await supabase.rpc('receta_nueva_version', { p_receta: res.data.id })
    listo(res.data as Receta)
  }
  return (
    <form className="form" onSubmit={guardar}>
      <div className="grid2">
        <Campo label="Nombre de la receta"><input name="nombre" required defaultValue={r?.nombre} placeholder="Ej.: Galleta de coco" /></Campo>
        <Campo label="Sabor"><select name="sabor_id" defaultValue={r?.sabor_id || ''}><option value="">—</option>{sabores.filter(s => s.activo || s.id === r?.sabor_id).map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></Campo>
        <Campo label="Línea"><select name="linea_id" defaultValue={r?.linea_id || ''}><option value="">—</option>{lineas.filter(s => s.activo || s.id === r?.linea_id).map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></Campo>
        <Campo label="Descripción"><input name="descripcion" defaultValue={r?.descripcion || ''} /></Campo>
        <label className="check"><input type="checkbox" name="activo" defaultChecked={r ? r.activo : true} /> Activa</label>
      </div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn">{r ? 'Guardar' : 'Crear y agregar ingredientes'}</button></div>
    </form>
  )
}

function Detalle({ receta, sabores, lineas, prods, recargar }: { receta: Receta; sabores: Ref[]; lineas: Ref[]; prods: Prod[]; recargar: () => void }) {
  const { puede } = useAuth()
  const editar = puede('recetas', true), verCostos = puede('costos'), editarCat = puede('catalogo', true), verStock = puede('inventario')
  const [tab, setTab] = useState<'ficha' | 'productos' | 'calculo' | 'datos'>('ficha')
  const [versiones, setVersiones] = useState<Version[]>([])
  const [vid, setVid] = useState<string>('')
  const [ingr, setIngr] = useState<Ingr[]>([])
  const [mats, setMats] = useState<Mat[]>([])
  const [costoMat, setCostoMat] = useState<Record<string, number>>({})
  const [costo, setCosto] = useState<Costo | null>(null)
  const [vinculados, setVinculados] = useState<Prod[]>(prods.filter(p => p.receta_id === receta.id))
  const [emps, setEmps] = useState<Emp[]>([])
  const [msg, setMsg] = useState('')

  const cargarVersiones = useCallback(async (elegir?: string) => {
    const { data } = await supabase.from('receta_versiones').select('*').eq('receta_id', receta.id).order('version', { ascending: false })
    const vs = (data || []) as Version[]
    setVersiones(vs)
    setVid(v => elegir || (vs.find(x => x.id === v) ? v : (vs.find(x => x.estado === 'borrador') || vs.find(x => x.estado === 'vigente') || vs[0])?.id || ''))
  }, [receta.id])
  useEffect(() => { cargarVersiones() }, [cargarVersiones])
  useEffect(() => {
    Promise.all([
      verStock ? supabase.from('v_materiales').select('id,tipo,nombre,unidad,activo,stock').order('nombre') : supabase.from('materiales').select('id,tipo,nombre,unidad,activo').order('nombre'),
      verCostos ? supabase.from('material_costos').select('material_id,costo_promedio') : Promise.resolve({ data: [] as { material_id: string; costo_promedio: number }[] })
    ]).then(([m, c]) => {
      setMats((m.data || []) as Mat[])
      setCostoMat(Object.fromEntries((c.data || []).map(r => [r.material_id, Number(r.costo_promedio)])))
    })
  }, [verStock, verCostos])
  const cargarVersion = useCallback(async () => {
    if (!vid) return
    const [i, c] = await Promise.all([
      supabase.from('receta_ingredientes').select('*').eq('version_id', vid),
      verCostos ? supabase.from('receta_version_costos').select('*').eq('version_id', vid).maybeSingle() : Promise.resolve({ data: null })
    ])
    setIngr((i.data || []) as Ingr[]); setCosto((c.data as Costo | null) || null)
  }, [vid, verCostos])
  useEffect(() => { cargarVersion() }, [cargarVersion])
  const cargarEmps = useCallback(async () => {
    const ids = vinculados.map(p => p.id)
    if (!ids.length) { setEmps([]); return }
    const { data } = await supabase.from('producto_empaques').select('*').in('producto_id', ids)
    setEmps((data || []) as Emp[])
  }, [vinculados])
  useEffect(() => { cargarEmps() }, [cargarEmps])

  const v = versiones.find(x => x.id === vid)
  const borrador = v?.estado === 'borrador' && editar
  const matDe = (id: string) => mats.find(m => m.id === id)
  const kgUtiles = v ? v.masa_kg_parada * (1 - v.merma_pct / 100) : 0
  const costoIngr = ingr.reduce((s, i) => s + i.cantidad * (costoMat[i.material_id] || 0), 0)
  const costoParada = costoIngr + (costo ? Number(costo.mano_obra_parada) + Number(costo.energia_parada) + Number(costo.indirectos_parada) : 0)

  async function accion(p: PromiseLike<{ error: unknown }>, despues?: () => void) {
    const { error } = await p
    if (error) setMsg(errorTexto(error)); else { setMsg(''); despues?.() }
  }
  async function nuevaVersion() {
    const { data, error } = await supabase.rpc('receta_nueva_version', { p_receta: receta.id })
    if (error) setMsg(errorTexto(error)); else { await cargarVersiones(data as string); recargar() }
  }

  return (
    <>
      <div className="pestanas">
        {([['ficha', 'Ficha técnica'], ['productos', 'Productos y empaques'], ['calculo', 'Calcular producción'], ['datos', 'Datos de la receta']] as const)
          .map(([k, t]) => <button key={k} className={tab === k ? 'sel' : ''} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}

      {tab === 'ficha' && <>
        <div className="fila" style={{ marginBottom: 12 }}>
          <select value={vid} onChange={e => setVid(e.target.value)} aria-label="Versión" style={{ width: 'auto' }}>
            {versiones.map(x => <option key={x.id} value={x.id}>Versión {x.version} · {ESTADO_V[x.estado]}{x.vigente_desde ? ` desde ${fecha(x.vigente_desde)}` : ''}</option>)}
          </select>
          {editar && !versiones.some(x => x.estado === 'borrador') && <button className="btn-claro" onClick={nuevaVersion}>Crear versión nueva</button>}
          {borrador && <Confirmar texto="Aprobar esta versión" clase="btn" pregunta="La versión vigente pasará al historial. ¿Aprobar?"
            accion={() => accion(supabase.rpc('receta_aprobar', { p_version: vid }), () => { cargarVersiones(); recargar() })} />}
          {borrador && versiones.length > 1 && <Confirmar texto="Descartar borrador" pregunta="¿Borrar este borrador?"
            accion={() => accion(supabase.from('receta_versiones').delete().eq('id', vid), () => { setVid(''); cargarVersiones(); recargar() })} />}
        </div>
        {!v ? <Vacio>Sin versiones.</Vacio> : <>
          {v.estado !== 'borrador' && <Aviso>{v.estado === 'vigente' ? 'Esta es la versión vigente y no se puede modificar.' : 'Versión histórica (sólo lectura).'} {editar && v.estado === 'vigente' && 'Para cambiarla crea una versión nueva.'}</Aviso>}
          <FormVersion key={v.id + (costo ? "-c" : "")} v={v} editar={borrador} verCostos={verCostos} costo={costo} guardar={(fila, c) => accion(
            (async () => {
              const r1 = await supabase.from('receta_versiones').update(fila).eq('id', v.id)
              if (r1.error || !c) return r1
              return await supabase.from('receta_version_costos').upsert({ version_id: v.id, ...c })
            })(), () => { cargarVersiones(); cargarVersion() })} />
          <div className="sub">
            <h3>Ingredientes por parada</h3>
            <div className="tabla-env"><table className="lineas-ped"><thead><tr><th>Ingrediente</th><th>Cantidad</th>{verCostos && <th>Costo</th>}<th>Nota</th>{borrador && <th></th>}</tr></thead><tbody>
              {ingr.map(i => { const m = matDe(i.material_id); return <tr key={i.id}>
                <td><b>{m?.nombre || '…'}</b></td>
                <td>{borrador ? <span className="fila"><input className="num" type="number" step="any" min="0" defaultValue={i.cantidad}
                  onBlur={e => Number(e.target.value) !== Number(i.cantidad) && accion(supabase.from('receta_ingredientes').update({ cantidad: Number(e.target.value) }).eq('id', i.id), cargarVersion)} /> {m?.unidad}</span>
                  : `${cant(i.cantidad)} ${m?.unidad || ''}`}</td>
                {verCostos && <td className="nw">{costoMat[i.material_id] ? dinero(Math.round(i.cantidad * costoMat[i.material_id] * 10000) / 10000) : <span className="estado aviso">sin costo</span>}</td>}
                <td>{borrador ? <input defaultValue={i.nota || ''} onBlur={e => e.target.value !== (i.nota || '') && accion(supabase.from('receta_ingredientes').update({ nota: e.target.value || null }).eq('id', i.id))} /> : i.nota}</td>
                {borrador && <td><button className="btn-claro chico" onClick={() => accion(supabase.from('receta_ingredientes').delete().eq('id', i.id), cargarVersion)}>Quitar</button></td>}
              </tr> })}
              {!ingr.length && <tr><td colSpan={5} className="nota">Sin ingredientes todavía.</td></tr>}
            </tbody></table></div>
            {borrador && <AgregarIngrediente mats={mats.filter(m => m.activo && m.tipo !== 'empaque' && !ingr.some(i => i.material_id === m.id))}
              agregar={(material_id, cantidad) => accion(supabase.from('receta_ingredientes').insert({ version_id: v.id, material_id, cantidad }), cargarVersion)} />}
            {verCostos && ingr.length > 0 && <div className="resumen" style={{ marginTop: 14 }}>
              <div><span>Ingredientes por parada</span><b>{dinero(Math.round(costoIngr * 100) / 100)}</b></div>
              <div><span>Costo total por parada</span><b>{dinero(Math.round(costoParada * 100) / 100)}</b></div>
              <div><span>Kg útiles por parada</span><b>{cant(kgUtiles)} kg</b></div>
              <div><span>Costo por kg</span><b>{kgUtiles ? dinero(Math.round(costoParada / kgUtiles * 10000) / 10000) : '—'}</b></div>
            </div>}
            {verCostos && mats.length > 0 && ingr.some(i => !costoMat[i.material_id]) && <p className="nota">Los ingredientes "sin costo" todavía no tienen compras registradas en Materias primas.</p>}
          </div>
        </>}
      </>}

      {tab === 'productos' && <Productos receta={receta} prods={prods} vinculados={vinculados} setVinculados={setVinculados} emps={emps} mats={mats}
        editarCat={editarCat} editar={editar} kgUtiles={kgUtiles} accion={accion} recargarEmps={cargarEmps} recargar={recargar} />}

      {tab === 'calculo' && <Calculo vinculados={vinculados} v={v} ingr={ingr} emps={emps} mats={mats} verStock={verStock}
        aviso={v?.estado !== 'vigente' ? 'Calculando con la versión que estás viendo, que no es la vigente.' : ''} />}

      {tab === 'datos' && <FormReceta r={receta} sabores={sabores} lineas={lineas} listo={() => recargar()} />}
    </>
  )
}

function FormVersion({ v, editar, verCostos, costo, guardar }: {
  v: Version; editar: boolean; verCostos: boolean; costo: Costo | null
  guardar: (fila: Partial<Version>, c: Costo | null) => void
}) {
  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    guardar({
      masa_kg_parada: num(d.get('masa_kg_parada')) ?? 1, merma_pct: num(d.get('merma_pct')) ?? 0, temperatura: txt(d.get('temperatura')),
      tiempo_min: num(d.get('tiempo_min')), procedimiento: txt(d.get('procedimiento')), notas: txt(d.get('notas'))
    }, verCostos ? { mano_obra_parada: num(d.get('mano_obra_parada')) ?? 0, energia_parada: num(d.get('energia_parada')) ?? 0, indirectos_parada: num(d.get('indirectos_parada')) ?? 0 } : null)
  }
  return (
    <form className="form" onSubmit={enviar}>
      <fieldset disabled={!editar} className="grid2">
        <Campo label="Masa por parada (kg)"><input name="masa_kg_parada" type="number" step="0.001" min="0.001" required defaultValue={v.masa_kg_parada} /></Campo>
        <Campo label="Merma esperada (%)"><input name="merma_pct" type="number" step="0.01" min="0" max="99" defaultValue={v.merma_pct} /></Campo>
        <Campo label="Temperatura de horneado"><input name="temperatura" defaultValue={v.temperatura || ''} placeholder="Ej.: 160 °C" /></Campo>
        <Campo label="Tiempo (minutos)"><input name="tiempo_min" type="number" min="0" defaultValue={v.tiempo_min ?? ''} /></Campo>
        {verCostos && <>
          <Campo label="Mano de obra por parada (USD)"><input name="mano_obra_parada" type="number" step="0.01" min="0" defaultValue={costo?.mano_obra_parada ?? 0} /></Campo>
          <Campo label="Energía por parada (USD)"><input name="energia_parada" type="number" step="0.01" min="0" defaultValue={costo?.energia_parada ?? 0} /></Campo>
          <Campo label="Otros costos indirectos por parada (USD)"><input name="indirectos_parada" type="number" step="0.01" min="0" defaultValue={costo?.indirectos_parada ?? 0} /></Campo>
        </>}
        <Campo label="Procedimiento"><textarea name="procedimiento" rows={5} defaultValue={v.procedimiento || ''} /></Campo>
        <Campo label="Notas (formulación sanitaria, observaciones)"><textarea name="notas" rows={5} defaultValue={v.notas || ''} /></Campo>
      </fieldset>
      {editar && <div className="acciones"><button className="btn-claro">Guardar ficha</button></div>}
    </form>
  )
}

function AgregarIngrediente({ mats, agregar }: { mats: Mat[]; agregar: (material: string, cantidad: number) => void }) {
  const [m, setM] = useState(''); const [c, setC] = useState('')
  const unidad = mats.find(x => x.id === m)?.unidad
  return (
    <div className="fila-form">
      <select value={m} onChange={e => setM(e.target.value)} aria-label="Ingrediente"><option value="">+ Agregar ingrediente…</option>{mats.map(x => <option key={x.id} value={x.id}>{x.nombre} ({x.unidad})</option>)}</select>
      <input type="number" step="any" min="0" placeholder={`Cantidad${unidad ? ` en ${unidad}` : ''}`} value={c} onChange={e => setC(e.target.value)} aria-label="Cantidad" />
      <button type="button" className="btn" disabled={!m || !(Number(c) > 0)} onClick={() => { agregar(m, Number(c)); setM(''); setC('') }}>Agregar</button>
      {!mats.length && <span className="nota">Primero registra los ingredientes en Inventarios › Materias primas.</span>}
    </div>
  )
}

function Productos({ receta, prods, vinculados, setVinculados, emps, mats, editarCat, editar, kgUtiles, accion, recargarEmps, recargar }: {
  receta: Receta; prods: Prod[]; vinculados: Prod[]; setVinculados: (p: Prod[]) => void; emps: Emp[]; mats: Mat[]; editarCat: boolean; editar: boolean; kgUtiles: number
  accion: (p: PromiseLike<{ error: unknown }>, despues?: () => void) => void; recargarEmps: () => void; recargar: () => void
}) {
  const [agregar, setAgregar] = useState('')
  const empaques = mats.filter(m => m.activo && m.tipo === 'empaque')
  const libres = prods.filter(p => p.estado !== 'inactivo' && !vinculados.some(v => v.id === p.id))
  return (
    <>
      <p className="nota">Los productos que se fabrican con esta receta (por ejemplo, distintos gramajes del mismo sabor) y los empaques que usa cada unidad.</p>
      {vinculados.map(p => {
        const unidades = p.gramaje_g ? Math.floor(kgUtiles * 1000 / p.gramaje_g) : null
        const es = emps.filter(e => e.producto_id === p.id)
        return <div key={p.id} className="tarjeta">
          <div className="encabezado" style={{ marginBottom: 8 }}><h3>{p.nombre_comercial} <small className="nota">{p.codigo_interno}{p.gramaje_g ? ` · ${cant(p.gramaje_g)} g` : ''}</small></h3>
            {editarCat && <Confirmar texto="Desvincular" pregunta="¿Quitar esta receta del producto?" clase="btn-claro chico"
              accion={() => accion(supabase.from('productos').update({ receta_id: null }).eq('id', p.id), () => { setVinculados(vinculados.filter(x => x.id !== p.id)); recargar() })} />}</div>
          <p className="nota">{unidades ? `Una parada rinde ≈ ${cant(unidades)} unidades.` : 'Falta el gramaje en el catálogo para calcular el rendimiento.'}</p>
          <ul className="lista">
            {es.map(e => { const m = mats.find(x => x.id === e.material_id); return <li key={e.material_id}>
              <span style={{ flex: 1 }}>{m?.nombre}</span>
              {editar ? <input className="num" style={{ maxWidth: 110 }} type="number" step="any" min="0" defaultValue={e.cantidad_por_unidad} aria-label="Cantidad por unidad"
                onBlur={ev => Number(ev.target.value) !== Number(e.cantidad_por_unidad) && accion(supabase.from('producto_empaques').update({ cantidad_por_unidad: Number(ev.target.value) }).eq('producto_id', p.id).eq('material_id', e.material_id), recargarEmps)} />
                : <span>{cant(e.cantidad_por_unidad)}</span>} <span className="nota">{m?.unidad} por unidad</span>
              {editar && <button className="btn-claro chico" onClick={() => accion(supabase.from('producto_empaques').delete().eq('producto_id', p.id).eq('material_id', e.material_id), recargarEmps)}>Quitar</button>}
            </li> })}
          </ul>
          {editar && <AgregarEmpaque mats={empaques.filter(m => !es.some(e => e.material_id === m.id))}
            agregar={(material_id, c) => accion(supabase.from('producto_empaques').insert({ producto_id: p.id, material_id, cantidad_por_unidad: c }), recargarEmps)} />}
        </div>
      })}
      {!vinculados.length && <Vacio>Ningún producto usa esta receta todavía.</Vacio>}
      {editarCat && <div className="fila-form">
        <select value={agregar} onChange={e => setAgregar(e.target.value)} aria-label="Producto"><option value="">+ Vincular un producto del catálogo…</option>
          {libres.map(p => <option key={p.id} value={p.id}>{p.nombre_comercial} · {p.codigo_interno}{p.receta_id ? ' (tiene otra receta)' : ''}</option>)}</select>
        <button className="btn" disabled={!agregar} onClick={() => accion(supabase.from('productos').update({ receta_id: receta.id }).eq('id', agregar), () => {
          const p = prods.find(x => x.id === agregar)!; setVinculados([...vinculados, { ...p, receta_id: receta.id }]); setAgregar(''); recargar()
        })}>Vincular</button>
      </div>}
    </>
  )
}

function AgregarEmpaque({ mats, agregar }: { mats: Mat[]; agregar: (m: string, c: number) => void }) {
  const [m, setM] = useState(''); const [c, setC] = useState('1')
  if (!mats.length) return <p className="nota">Registra los empaques en Inventarios › Empaques e insumos para poder asignarlos.</p>
  return (
    <div className="fila-form">
      <select value={m} onChange={e => setM(e.target.value)} aria-label="Empaque"><option value="">+ Empaque…</option>{mats.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
      <input type="number" step="any" min="0" value={c} onChange={e => setC(e.target.value)} aria-label="Cantidad por unidad" />
      <button type="button" className="btn-claro" disabled={!m || !(Number(c) > 0)} onClick={() => { agregar(m, Number(c)); setM('') }}>Agregar</button>
    </div>
  )
}

function Calculo({ vinculados, v, ingr, emps, mats, verStock, aviso }: { vinculados: Prod[]; v?: Version; ingr: Ingr[]; emps: Emp[]; mats: Mat[]; verStock: boolean; aviso: string }) {
  const [pid, setPid] = useState(vinculados[0]?.id || '')
  const [unidades, setUnidades] = useState('')
  const p = vinculados.find(x => x.id === pid)
  const r = useMemo(() => {
    if (!v || !p?.gramaje_g || !(Number(unidades) > 0)) return null
    const kg = v.masa_kg_parada * (1 - v.merma_pct / 100)
    const porParada = Math.floor(kg * 1000 / p.gramaje_g)
    if (!porParada) return null
    const paradas = Math.ceil(Number(unidades) / porParada)
    return { porParada, paradas, unidadesReales: paradas * porParada, kgMasa: paradas * v.masa_kg_parada, kgProducto: Number(unidades) * p.gramaje_g / 1000 }
  }, [v, p, unidades])
  if (!vinculados.length) return <Vacio>Vincula un producto a esta receta para calcular.</Vacio>
  return (
    <>
      {aviso && <Aviso>{aviso}</Aviso>}
      <div className="grid2">
        <Campo label="Producto"><select value={pid} onChange={e => setPid(e.target.value)}>{vinculados.map(x => <option key={x.id} value={x.id}>{x.nombre_comercial}</option>)}</select></Campo>
        <Campo label="Unidades que quieres fabricar"><input type="number" min="1" value={unidades} onChange={e => setUnidades(e.target.value)} autoFocus /></Campo>
      </div>
      {r ? <>
        <div className="resumen">
          <div><span>Paradas</span><b>{r.paradas}</b></div><div><span>Rinde por parada</span><b>{cant(r.porParada)} u.</b></div>
          <div><span>Unidades esperadas</span><b>{cant(r.unidadesReales)}</b></div><div><span>Masa total</span><b>{cant(r.kgMasa)} kg</b></div>
          <div><span>Producto terminado</span><b>{cant(r.kgProducto)} kg</b></div>
        </div>
        <table className="tabla"><thead><tr><th>Material</th><th className="n">Necesario</th>{verStock && <th className="n">En bodega</th>}{verStock && <th></th>}</tr></thead><tbody>
          {[...ingr.map(i => ({ id: i.material_id, n: i.cantidad * r.paradas })), ...emps.filter(e => e.producto_id === pid).map(e => ({ id: e.material_id, n: e.cantidad_por_unidad * r.unidadesReales }))].map(x => {
            const m = mats.find(y => y.id === x.id); const falta = verStock && m?.stock != null && m.stock < x.n
            return <tr key={x.id}><td>{m?.nombre}</td><td className="n">{cant(x.n)} {m?.unidad}</td>
              {verStock && <td className="n">{cant(m?.stock)} {m?.unidad}</td>}
              {verStock && <td>{falta ? <span className="estado falta">Faltan {cant((x.n) - (m?.stock || 0))}</span> : <span className="estado ok">Alcanza</span>}</td>}</tr>
          })}
        </tbody></table>
      </> : <p className="nota">{p && !p.gramaje_g ? 'Este producto no tiene gramaje en el catálogo.' : 'Escribe cuántas unidades quieres fabricar.'}</p>}
    </>
  )
}
