import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, num, txt } from '../components/ui'

export type Proveedor = {
  id: string; nombre: string; ruc: string | null; contacto: string | null; telefono: string | null; email: string | null; direccion: string | null
  credito_dias: number; entrega_dias: number | null; calificacion: number | null; notas: string | null; activo: boolean; es_prueba: boolean
}
type PM = { proveedor_id: string; material_id: string; precio: number | null; actualizado: string }
type Mat = { id: string; nombre: string; unidad: string; unidad_compra: string | null }

export default function Proveedores() {
  const { puede } = useAuth()
  const editar = puede('compras', true)
  const [lista, setLista] = useState<Proveedor[]>([])
  const [pm, setPm] = useState<PM[]>([])
  const [mats, setMats] = useState<Mat[]>([])
  const [sel, setSel] = useState<Proveedor | 'nuevo' | null>(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.from('proveedores').select('*').order('nombre'),
      supabase.from('proveedor_materiales').select('*'),
      supabase.from('materiales').select('id,nombre,unidad,unidad_compra').eq('activo', true).order('nombre')
    ])
    if (a.error) { setError(errorTexto(a.error)); return }
    setLista(a.data as Proveedor[]); setPm((b.data || []) as PM[]); setMats((c.data || []) as Mat[])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const vista = lista.filter(p => !q || `${p.nombre} ${p.ruc || ''} ${p.contacto || ''}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <div className="encabezado"><h1>Proveedores</h1>{editar && <button className="btn" onClick={() => setSel('nuevo')}>+ Nuevo proveedor</button>}</div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="tarjeta filtros"><input placeholder="Buscar nombre, RUC o contacto" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar" /></div>
      <div className="tarjeta tabla-env">
        {vista.length ? <table className="tabla apilable"><thead><tr><th>Proveedor</th><th>Contacto</th><th className="n">Crédito</th><th className="n">Entrega</th><th>Calificación</th><th className="n">Materiales</th><th></th></tr></thead><tbody>
          {vista.map(p => <tr key={p.id} className={p.activo ? '' : 'apagado'}>
            <td data-l="Proveedor"><b>{p.nombre}</b>{p.es_prueba && <em className="chip prueba">PRUEBA</em>}<div className="detalle">{p.ruc}</div></td>
            <td data-l="Contacto">{p.contacto || '—'}<div className="detalle">{[p.telefono, p.email].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Crédito" className="n">{p.credito_dias} días</td>
            <td data-l="Entrega" className="n">{p.entrega_dias != null ? `${p.entrega_dias} días` : '—'}</td>
            <td data-l="Calificación">{p.calificacion ? '★'.repeat(p.calificacion) + '☆'.repeat(5 - p.calificacion) : '—'}</td>
            <td data-l="Materiales" className="n">{pm.filter(x => x.proveedor_id === p.id).length}</td>
            <td><button className="btn-claro chico" onClick={() => setSel(p)}>{editar ? 'Editar' : 'Ver'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>{lista.length ? 'Nada coincide.' : 'Aún no hay proveedores. Agrega el primero.'}</Vacio>}
      </div>
      <Modal titulo={sel === 'nuevo' ? 'Nuevo proveedor' : sel ? sel.nombre : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={780}>
        {sel && <FormProveedor p={sel === 'nuevo' ? null : sel} editar={editar} mats={mats} precios={sel === 'nuevo' ? [] : pm.filter(x => x.proveedor_id === sel.id)}
          listo={(nuevo) => { if (nuevo) setSel(nuevo); else setSel(null); cargar() }} recargar={cargar} />}
      </Modal>
    </>
  )
}

function FormProveedor({ p, editar, mats, precios, listo, recargar }: {
  p: Proveedor | null; editar: boolean; mats: Mat[]; precios: PM[]; listo: (nuevo?: Proveedor) => void; recargar: () => void
}) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = {
      nombre: String(d.get('nombre')).trim(), ruc: txt(d.get('ruc')), contacto: txt(d.get('contacto')), telefono: txt(d.get('telefono')), email: txt(d.get('email')),
      direccion: txt(d.get('direccion')), credito_dias: num(d.get('credito_dias')) ?? 0, entrega_dias: num(d.get('entrega_dias')),
      calificacion: num(d.get('calificacion')), notas: txt(d.get('notas')), activo: d.get('activo') === 'on', es_prueba: d.get('es_prueba') === 'on'
    }
    const r = p ? await supabase.from('proveedores').update(fila).eq('id', p.id).select().single() : await supabase.from('proveedores').insert(fila).select().single()
    if (r.error) setMsg(errorTexto(r.error)); else listo(p ? undefined : r.data as Proveedor)
  }
  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, d = new FormData(form)
    const { error } = await supabase.from('proveedor_materiales').upsert({ proveedor_id: p!.id, material_id: d.get('material_id'), precio: num(d.get('precio')) })
    if (error) setMsg(errorTexto(error)); else { form.reset(); recargar() }
  }
  async function quitar(m: string) {
    const { error } = await supabase.from('proveedor_materiales').delete().eq('proveedor_id', p!.id).eq('material_id', m)
    if (error) setMsg(errorTexto(error)); else recargar()
  }
  const mat = (id: string) => mats.find(m => m.id === id)
  return (
    <>
      <form className="form" onSubmit={guardar}>
        <fieldset disabled={!editar} className="grid2">
          <Campo label="Nombre"><input name="nombre" required defaultValue={p?.nombre} /></Campo>
          <Campo label="RUC"><input name="ruc" defaultValue={p?.ruc || ''} inputMode="numeric" /></Campo>
          <Campo label="Persona de contacto"><input name="contacto" defaultValue={p?.contacto || ''} /></Campo>
          <Campo label="Teléfono / WhatsApp"><input name="telefono" defaultValue={p?.telefono || ''} inputMode="tel" /></Campo>
          <Campo label="Correo"><input name="email" type="email" defaultValue={p?.email || ''} /></Campo>
          <Campo label="Dirección"><input name="direccion" defaultValue={p?.direccion || ''} /></Campo>
          <Campo label="Días de crédito"><input name="credito_dias" type="number" min="0" defaultValue={p?.credito_dias ?? 0} /></Campo>
          <Campo label="Días de entrega"><input name="entrega_dias" type="number" min="0" defaultValue={p?.entrega_dias ?? ''} /></Campo>
          <Campo label="Calificación"><select name="calificacion" defaultValue={p?.calificacion ?? ''}><option value="">—</option>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{'★'.repeat(n)}</option>)}</select></Campo>
          <Campo label="Notas"><input name="notas" defaultValue={p?.notas || ''} /></Campo>
          <div>
            <label className="check"><input type="checkbox" name="activo" defaultChecked={p ? p.activo : true} /> Activo</label>
            <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={p?.es_prueba} /> Dato de prueba</label>
          </div>
        </fieldset>
        {msg && <Aviso tipo="error">{msg}</Aviso>}
        {editar && <div className="acciones"><button className="btn">{p ? 'Guardar' : 'Crear y agregar materiales'}</button></div>}
      </form>
      {p && <div className="sub"><h3>Materiales que vende</h3>
        {precios.length ? <table className="tabla"><thead><tr><th>Material</th><th className="n">Precio</th><th>Actualizado</th><th></th></tr></thead><tbody>
          {precios.map(x => { const m = mat(x.material_id); return <tr key={x.material_id}><td>{m?.nombre || '—'}</td>
            <td className="n">{x.precio != null ? `${dinero(x.precio)} / ${m?.unidad_compra || m?.unidad || ''}` : '—'}</td><td className="nw">{fecha(x.actualizado)}</td>
            <td>{editar && <Confirmar texto="Quitar" clase="btn-claro chico" pregunta="¿Quitar?" accion={() => quitar(x.material_id)} />}</td></tr> })}
        </tbody></table> : <p className="nota">Aún no hay materiales.</p>}
        {editar && <form className="fila-form" onSubmit={agregar}>
          <select name="material_id" required aria-label="Material"><option value="">— Material —</option>{mats.map(m => <option key={m.id} value={m.id}>{m.nombre}{m.unidad_compra ? ` (${m.unidad_compra})` : ''}</option>)}</select>
          <input name="precio" type="number" step="0.0001" min="0" placeholder="Precio por unidad de compra" aria-label="Precio" />
          <button className="btn">Agregar o actualizar</button>
        </form>}
        <p className="nota">El precio se actualiza solo cada vez que recibes una compra de este proveedor.</p></div>}
    </>
  )
}
