import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { comprimir, useFotos } from '../lib/fotos'
import { Aviso, Campo, Modal, Vacio, num, txt } from '../components/ui'

type Ref = { id: string; nombre: string; color?: string; activo: boolean }
type Producto = {
  id: string; codigo_interno: string; codigo_barras: string | null; nombre_comercial: string
  categoria_id: string | null; linea_id: string | null; sabor_id: string | null
  gramaje_g: number | null; unidades_caja: number | null; vida_util_dias: number | null
  stock_minimo: number; stock_maximo: number | null; stock_seguridad: number
  estado: 'activo' | 'inactivo' | 'en_desarrollo'; foto_path: string | null; es_prueba: boolean
}
type PC = { id: string; producto_id: string; cadena_id: string; sucursal_id: string | null; codigo_comercial: string | null; precio: number | null; vigente_desde: string; activo: boolean }
type Suc = { id: string; nombre: string; cadena_id: string }

const ESTADOS = { activo: 'Activo', inactivo: 'Inactivo', en_desarrollo: 'En desarrollo' }

export default function Catalogo() {
  const { puede } = useAuth()
  const editar = puede('catalogo', true), verCostos = puede('costos'), verPrecios = puede('precios')
  const [prods, setProds] = useState<Producto[]>([])
  const [costos, setCostos] = useState<Record<string, number>>({})
  const [sabores, setSabores] = useState<Ref[]>([])
  const [lineas, setLineas] = useState<Ref[]>([])
  const [cats, setCats] = useState<Ref[]>([])
  const [error, setError] = useState('')
  const [f, setF] = useState({ q: '', cat: '', sabor: '', estado: 'activo' })
  const [sel, setSel] = useState<Producto | 'nuevo' | null>(null)

  const cargar = useCallback(async () => {
    const [p, s, l, c] = await Promise.all([
      supabase.from('productos').select('*').order('nombre_comercial'),
      supabase.from('sabores').select('*').order('nombre'),
      supabase.from('lineas').select('*').order('nombre'),
      supabase.from('categorias').select('*').order('nombre')
    ])
    const e = p.error || s.error || l.error || c.error
    if (e) { setError(errorTexto(e)); return }
    setProds(p.data as Producto[]); setSabores(s.data as Ref[]); setLineas(l.data as Ref[]); setCats(c.data as Ref[])
    if (verCostos) {
      const { data } = await supabase.from('producto_costos').select('producto_id,costo_fabricacion')
      setCostos(Object.fromEntries((data || []).map(r => [r.producto_id, Number(r.costo_fabricacion)])))
    }
  }, [verCostos])
  useEffect(() => { cargar() }, [cargar])

  const fotos = useFotos(prods.map(p => p.foto_path))
  const saborDe = (id: string | null) => sabores.find(s => s.id === id)
  const lista = useMemo(() => prods.filter(p =>
    (!f.q || `${p.nombre_comercial} ${p.codigo_interno} ${p.codigo_barras || ''}`.toLowerCase().includes(f.q.toLowerCase())) &&
    (!f.cat || p.categoria_id === f.cat) && (!f.sabor || p.sabor_id === f.sabor) && (!f.estado || p.estado === f.estado)), [prods, f])

  return (
    <>
      <div className="encabezado">
        <h1>Catálogo visual</h1>
        {editar && <button className="btn" onClick={() => setSel('nuevo')}>+ Nuevo producto</button>}
      </div>
      <div className="tarjeta filtros">
        <input placeholder="Buscar por nombre o código" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        <select value={f.cat} onChange={e => setF({ ...f, cat: e.target.value })} aria-label="Categoría"><option value="">Todas las categorías</option>{cats.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <select value={f.sabor} onChange={e => setF({ ...f, sabor: e.target.value })} aria-label="Sabor"><option value="">Todos los sabores</option>{sabores.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
        <select value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })} aria-label="Estado"><option value="">Todos los estados</option>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {lista.length ? (
        <div className="grid-productos">
          {lista.map(p => {
            const s = saborDe(p.sabor_id)
            return (
              <button key={p.id} className="producto" onClick={() => setSel(p)} style={{ ['--sabor' as string]: s?.color || '#E8D5C4' }}>
                <div className="foto">{p.foto_path && fotos[p.foto_path] ? <img src={fotos[p.foto_path]} alt={p.nombre_comercial} loading="lazy" /> : <span>{p.nombre_comercial.slice(0, 1)}</span>}</div>
                <div className="info">
                  <b>{p.nombre_comercial}</b>
                  <small>{[s?.nombre, p.gramaje_g && `${p.gramaje_g} g`, p.unidades_caja && `${p.unidades_caja} u/caja`].filter(Boolean).join(' · ')}</small>
                  <small className="cod">{p.codigo_interno}{verCostos && costos[p.id] != null && ` · costo ${dinero(costos[p.id])}`}</small>
                  <span className="chips">{p.estado !== 'activo' && <em className="chip">{ESTADOS[p.estado]}</em>}{p.es_prueba && <em className="chip prueba">PRUEBA</em>}</span>
                </div>
              </button>
            )
          })}
        </div>
      ) : <Vacio>{prods.length ? 'Ningún producto coincide con el filtro.' : 'Aún no hay productos. Primero crea sabores y líneas, luego agrega el primer producto.'}</Vacio>}

      <Modal titulo={sel === 'nuevo' ? 'Nuevo producto' : sel ? sel.nombre_comercial : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={760}>
        {sel && <FormProducto p={sel === 'nuevo' ? null : sel} costo={sel !== 'nuevo' ? costos[sel.id] : undefined}
          sabores={sabores} lineas={lineas} cats={cats} editar={editar} verCostos={verCostos} editarCostos={puede('costos', true)}
          verPrecios={verPrecios} editarPrecios={puede('precios', true)} fotoUrl={sel !== 'nuevo' && sel.foto_path ? fotos[sel.foto_path] : undefined}
          listo={async (cerrar) => { await cargar(); if (cerrar) setSel(null) }} />}
      </Modal>
    </>
  )
}

function FormProducto(props: {
  p: Producto | null; costo?: number; sabores: Ref[]; lineas: Ref[]; cats: Ref[]; fotoUrl?: string
  editar: boolean; verCostos: boolean; editarCostos: boolean; verPrecios: boolean; editarPrecios: boolean
  listo: (cerrar: boolean) => Promise<void>
}) {
  const { p, editar } = props
  const [msg, setMsg] = useState<{ t: 'error' | 'ok'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [preview, setPreview] = useState<string | undefined>(props.fotoUrl)
  const [archivo, setArchivo] = useState<File | null>(null)

  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = {
      codigo_interno: String(d.get('codigo_interno')).trim(), codigo_barras: txt(d.get('codigo_barras')),
      nombre_comercial: String(d.get('nombre_comercial')).trim(),
      categoria_id: txt(d.get('categoria_id')), linea_id: txt(d.get('linea_id')), sabor_id: txt(d.get('sabor_id')),
      gramaje_g: num(d.get('gramaje_g')), unidades_caja: num(d.get('unidades_caja')), vida_util_dias: num(d.get('vida_util_dias')),
      stock_minimo: num(d.get('stock_minimo')) ?? 0, stock_maximo: num(d.get('stock_maximo')), stock_seguridad: num(d.get('stock_seguridad')) ?? 0,
      estado: String(d.get('estado')), es_prueba: d.get('es_prueba') === 'on'
    }
    setOcupado(true); setMsg(null)
    try {
      let id = p?.id
      if (id) { const { error } = await supabase.from('productos').update(fila).eq('id', id); if (error) throw error }
      else { const { data, error } = await supabase.from('productos').insert(fila).select('id').single(); if (error) throw error; id = data.id }
      if (archivo && id) {
        const blob = await comprimir(archivo)
        const ruta = `productos/${id}-${Date.now()}.webp`
        const up = await supabase.storage.from('catalogo').upload(ruta, blob, { contentType: 'image/webp' })
        if (up.error) throw up.error
        const { error } = await supabase.from('productos').update({ foto_path: ruta }).eq('id', id)
        if (error) throw error
        if (p?.foto_path) await supabase.storage.from('catalogo').remove([p.foto_path])
      }
      if (props.editarCostos && id && d.get('costo') !== null && d.get('costo') !== '') {
        const { error } = await supabase.from('producto_costos').upsert({ producto_id: id, costo_fabricacion: Number(d.get('costo')) })
        if (error) throw error
      }
      await props.listo(!p)
      if (p) setMsg({ t: 'ok', m: 'Cambios guardados.' })
    } catch (err) { setMsg({ t: 'error', m: errorTexto(err) }) }
    setOcupado(false)
  }

  const ro = !editar
  return (
    <>
      <form onSubmit={guardar} className="form">
        <div className="form-foto">
          <div className="foto grande">{preview ? <img src={preview} alt="" /> : <span>Sin foto</span>}</div>
          {editar && <label className="btn-claro subir">Elegir foto<input type="file" accept="image/*" hidden onChange={e => {
            const file = e.target.files?.[0]; if (!file) return
            setArchivo(file); setPreview(URL.createObjectURL(file))
          }} /></label>}
        </div>
        <fieldset disabled={ro} className="grid2">
          <Campo label="Nombre comercial"><input name="nombre_comercial" required defaultValue={p?.nombre_comercial} /></Campo>
          <Campo label="Código interno"><input name="codigo_interno" required defaultValue={p?.codigo_interno} /></Campo>
          <Campo label="Código de barras"><input name="codigo_barras" inputMode="numeric" defaultValue={p?.codigo_barras || ''} /></Campo>
          <Campo label="Categoría"><select name="categoria_id" defaultValue={p?.categoria_id || ''}><option value="">—</option>{props.cats.filter(c => c.activo || c.id === p?.categoria_id).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          <Campo label="Línea"><select name="linea_id" defaultValue={p?.linea_id || ''}><option value="">—</option>{props.lineas.filter(c => c.activo || c.id === p?.linea_id).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          <Campo label="Sabor"><select name="sabor_id" defaultValue={p?.sabor_id || ''}><option value="">—</option>{props.sabores.filter(c => c.activo || c.id === p?.sabor_id).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          <Campo label="Gramaje (g)"><input name="gramaje_g" type="number" min="0.01" step="0.01" defaultValue={p?.gramaje_g ?? ''} /></Campo>
          <Campo label="Unidades por caja"><input name="unidades_caja" type="number" min="1" step="1" defaultValue={p?.unidades_caja ?? ''} /></Campo>
          <Campo label="Vida útil (días)"><input name="vida_util_dias" type="number" min="1" step="1" defaultValue={p?.vida_util_dias ?? ''} /></Campo>
          <Campo label="Estado"><select name="estado" defaultValue={p?.estado || 'activo'}>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          <Campo label="Stock mínimo (u)"><input name="stock_minimo" type="number" min="0" step="1" defaultValue={p?.stock_minimo ?? 0} /></Campo>
          <Campo label="Stock máximo (u)"><input name="stock_maximo" type="number" min="0" step="1" defaultValue={p?.stock_maximo ?? ''} /></Campo>
          <Campo label="Stock de seguridad (u)"><input name="stock_seguridad" type="number" min="0" step="1" defaultValue={p?.stock_seguridad ?? 0} /></Campo>
          {props.verCostos && <Campo label="Costo de fabricación (USD/u)" ayuda="Se calculará con la receta en la Fase 2."><input name="costo" type="number" min="0" step="0.0001" disabled={!props.editarCostos} defaultValue={props.costo ?? ''} /></Campo>}
          <Campo label="Receta asociada" ayuda="Disponible en la Fase 2."><input disabled value="—" readOnly /></Campo>
          <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={p?.es_prueba} /> Dato de prueba (se borrará antes de operar)</label>
        </fieldset>
        {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
        {editar && <div className="acciones"><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button></div>}
      </form>
      {p && props.verPrecios && <PreciosCliente productoId={p.id} editar={props.editarPrecios} />}
    </>
  )
}

function PreciosCliente({ productoId, editar }: { productoId: string; editar: boolean }) {
  const [filas, setFilas] = useState<PC[]>([])
  const [cadenas, setCadenas] = useState<Ref[]>([])
  const [sucs, setSucs] = useState<Suc[]>([])
  const [cad, setCad] = useState('')
  const [msg, setMsg] = useState('')

  const cargar = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.from('producto_cliente').select('*').eq('producto_id', productoId).order('vigente_desde', { ascending: false }),
      supabase.from('cadenas').select('id,nombre,activo').order('nombre'),
      supabase.from('sucursales').select('id,nombre,cadena_id').eq('activo', true).order('nombre')
    ])
    setFilas((a.data || []) as PC[]); setCadenas((b.data || []) as Ref[]); setSucs((c.data || []) as Suc[])
  }, [productoId])
  useEffect(() => { cargar() }, [cargar])

  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget), form = e.currentTarget
    const { error } = await supabase.from('producto_cliente').insert({
      producto_id: productoId, cadena_id: d.get('cadena_id'), sucursal_id: txt(d.get('sucursal_id')),
      codigo_comercial: txt(d.get('codigo_comercial')), precio: num(d.get('precio')), vigente_desde: d.get('vigente_desde') || hoy()
    })
    if (error) setMsg(errorTexto(error)); else { setMsg(''); form.reset(); setCad(''); cargar() }
  }
  async function alternar(r: PC) {
    const { error } = await supabase.from('producto_cliente').update({ activo: !r.activo }).eq('id', r.id)
    if (error) setMsg(errorTexto(error)); else cargar()
  }
  const nom = (id: string | null, l: { id: string; nombre: string }[]) => l.find(x => x.id === id)?.nombre || 'Todas'

  return (
    <section className="sub">
      <h3>Códigos y precios por cliente</h3>
      <p className="nota">Precio al que vende Maboli (no el PVP del supermercado). Para cambiar un precio, agrega uno nuevo con su fecha de vigencia: el anterior queda en el historial.</p>
      {filas.length ? <div className="tabla-env"><table className="tabla"><thead><tr><th>Cliente</th><th>Sucursal</th><th>Código</th><th className="n">Precio</th><th>Vigente desde</th><th>Estado</th></tr></thead><tbody>
        {filas.map(r => <tr key={r.id} className={r.activo ? '' : 'apagado'}>
          <td>{nom(r.cadena_id, cadenas)}</td><td>{nom(r.sucursal_id, sucs)}</td><td>{r.codigo_comercial || '—'}</td>
          <td className="n">{dinero(r.precio)}</td><td className="nw">{fecha(r.vigente_desde)}</td>
          <td>{editar ? <button className="btn-claro chico" onClick={() => alternar(r)}>{r.activo ? 'Activo' : 'Inactivo'}</button> : r.activo ? 'Activo' : 'Inactivo'}</td>
        </tr>)}
      </tbody></table></div> : <p className="nota">Todavía no está codificado en ningún cliente.</p>}
      {editar && <form className="fila-form" onSubmit={agregar}>
        <select name="cadena_id" required value={cad} onChange={e => setCad(e.target.value)} aria-label="Cliente"><option value="">Cliente…</option>{cadenas.filter(c => c.activo).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <select name="sucursal_id" aria-label="Sucursal"><option value="">Todas las sucursales</option>{sucs.filter(s => s.cadena_id === cad).map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
        <input name="codigo_comercial" placeholder="Código del cliente" aria-label="Código comercial" />
        <input name="precio" type="number" min="0" step="0.0001" placeholder="Precio USD" aria-label="Precio" />
        <input name="vigente_desde" type="date" defaultValue={hoy()} aria-label="Vigente desde" />
        <button className="btn">Agregar</button>
      </form>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
    </section>
  )
}
