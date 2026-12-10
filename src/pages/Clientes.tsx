import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, num, txt } from '../components/ui'

type Cadena = { id: string; nombre: string; tipo: string; ruc: string | null; plazo_pago_dias: number; condiciones: string | null; politica_devolucion: string | null; activo: boolean; es_prueba: boolean; vida_util_minima_dias: number }
type Sucursal = {
  id: string; cadena_id: string; cadena_nombre: string; nombre: string; ciudad: string | null; direccion: string | null; zona: string | null
  latitud: number | null; longitud: number | null; contacto_nombre: string | null; contacto_telefono: string | null; contacto_email: string | null
  horario_recepcion: string | null; frecuencia_visita_dias: number | null; ultimo_perchado: string | null; proximo_perchado: string | null
  plazo_pago_dias: number | null; plazo_pago_efectivo: number; condiciones: string | null; politica_devolucion: string | null; observaciones: string | null; activo: boolean; es_prueba: boolean
}
const TIPOS: Record<string, string> = { cadena: 'Cadena', cliente_directo: 'Cliente directo', independiente: 'Independiente' }

export default function Clientes() {
  const { puede } = useAuth()
  const editar = puede('clientes', true)
  const [cadenas, setCadenas] = useState<Cadena[]>([])
  const [sucs, setSucs] = useState<Sucursal[]>([])
  const [codificados, setCodificados] = useState<Record<string, number>>({})
  const [f, setF] = useState({ cadena: '', q: '', activos: true })
  const [selC, setSelC] = useState<Cadena | 'nueva' | null>(null)
  const [selS, setSelS] = useState<Sucursal | 'nueva' | null>(null)
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('cadenas').select('*').order('nombre'),
      supabase.from('v_sucursales').select('*').order('nombre')
    ])
    if (a.error || b.error) { setError(errorTexto(a.error || b.error)); return }
    setCadenas(a.data as Cadena[]); setSucs(b.data as Sucursal[])
    if (puede('precios')) {
      const { data } = await supabase.from('producto_cliente').select('cadena_id').eq('activo', true)
      const m: Record<string, number> = {}
      for (const r of data || []) m[r.cadena_id] = (m[r.cadena_id] || 0) + 1
      setCodificados(m)
    }
  }, [puede])
  useEffect(() => { cargar() }, [cargar])

  const lista = useMemo(() => sucs.filter(s => (!f.cadena || s.cadena_id === f.cadena) && (!f.activos || s.activo) &&
    (!f.q || `${s.nombre} ${s.ciudad || ''} ${s.zona || ''}`.toLowerCase().includes(f.q.toLowerCase()))), [sucs, f])
  const H = hoy()

  return (
    <>
      <div className="encabezado"><h1>Supermercados y sucursales</h1>
        {editar && <div className="fila"><button className="btn-claro" onClick={() => setSelC('nueva')}>+ Cliente o cadena</button><button className="btn" onClick={() => setSelS('nueva')}>+ Sucursal</button></div>}
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="cadenas">
        {cadenas.map(c => (
          <button key={c.id} className={`cadena ${f.cadena === c.id ? 'sel' : ''} ${c.activo ? '' : 'apagado'}`} onClick={() => setF({ ...f, cadena: f.cadena === c.id ? '' : c.id })}>
            <b>{c.nombre}</b>
            <small>{TIPOS[c.tipo]} · {sucs.filter(s => s.cadena_id === c.id && s.activo).length} sucursales · pago {c.plazo_pago_dias} días{codificados[c.id] ? ` · ${codificados[c.id]} productos` : ''}</small>
            {editar && <span className="editar" role="link" tabIndex={0} onClick={e => { e.stopPropagation(); setSelC(c) }} onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); setSelC(c) } }}>Editar</span>}
          </button>
        ))}
      </div>
      <div className="tarjeta filtros">
        <input placeholder="Buscar sucursal, ciudad o zona" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        <label className="check"><input type="checkbox" checked={f.activos} onChange={e => setF({ ...f, activos: e.target.checked })} /> Sólo activas</label>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Sucursal</th><th>Cliente</th><th>Ciudad / zona</th><th>Recepción</th><th>Último perchado</th><th>Próximo perchado</th><th>Pago</th><th></th></tr></thead><tbody>
          {lista.map(s => <tr key={s.id} className={s.activo ? '' : 'apagado'}>
            <td data-l="Sucursal"><b>{s.nombre}</b>{s.es_prueba && <em className="chip prueba">PRUEBA</em>}</td>
            <td data-l="Cliente">{s.cadena_nombre}</td>
            <td data-l="Ciudad / zona">{[s.ciudad, s.zona].filter(Boolean).join(' · ') || '—'}</td>
            <td data-l="Recepción">{s.horario_recepcion || '—'}</td>
            <td data-l="Último perchado" className="nw">{fecha(s.ultimo_perchado)}</td>
            <td data-l="Próximo perchado" className={`nw ${s.proximo_perchado && s.proximo_perchado <= H ? 'alerta' : ''}`}>{fecha(s.proximo_perchado)}</td>
            <td data-l="Pago" className="nw">{s.plazo_pago_efectivo} días</td>
            <td><button className="btn-claro chico" onClick={() => setSelS(s)}>{editar ? 'Editar' : 'Ver'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>{sucs.length ? 'Ninguna sucursal coincide.' : 'Aún no hay sucursales. Agrega la primera con "+ Sucursal".'}</Vacio>}
      </div>
      <p className="nota">Historial de pedidos, inventario de percha, rotación, rentabilidad, devoluciones y fotos de cada sucursal se agregan con sus módulos (fases 2, 4 y 6).</p>

      <Modal titulo={selC === 'nueva' ? 'Nuevo cliente o cadena' : selC ? selC.nombre : ''} abierto={!!selC} cerrar={() => setSelC(null)}>
        {selC && <FormCadena c={selC === 'nueva' ? null : selC} editar={editar} listo={() => { setSelC(null); cargar() }} />}
      </Modal>
      <Modal titulo={selS === 'nueva' ? 'Nueva sucursal' : selS ? selS.nombre : ''} abierto={!!selS} cerrar={() => setSelS(null)} ancho={760}>
        {selS && <FormSucursal s={selS === 'nueva' ? null : selS} cadenas={cadenas} editar={editar} listo={() => { setSelS(null); cargar() }} />}
      </Modal>
    </>
  )
}

function FormCadena({ c, editar, listo }: { c: Cadena | null; editar: boolean; listo: () => void }) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = { nombre: String(d.get('nombre')).trim(), tipo: d.get('tipo'), ruc: txt(d.get('ruc')), plazo_pago_dias: num(d.get('plazo_pago_dias')) ?? 30, vida_util_minima_dias: num(d.get('vida_util_minima_dias')) ?? 0,
      condiciones: txt(d.get('condiciones')), politica_devolucion: txt(d.get('politica_devolucion')), activo: d.get('activo') === 'on', es_prueba: d.get('es_prueba') === 'on' }
    const { error } = c ? await supabase.from('cadenas').update(fila).eq('id', c.id) : await supabase.from('cadenas').insert(fila)
    if (error) setMsg(errorTexto(error)); else listo()
  }
  return (
    <form className="form" onSubmit={guardar}><fieldset disabled={!editar} className="grid2">
      <Campo label="Nombre"><input name="nombre" required defaultValue={c?.nombre} /></Campo>
      <Campo label="Tipo"><select name="tipo" defaultValue={c?.tipo || 'cadena'}>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      <Campo label="RUC"><input name="ruc" inputMode="numeric" defaultValue={c?.ruc || ''} /></Campo>
      <Campo label="Plazo de pago (días)"><input name="plazo_pago_dias" type="number" min="0" defaultValue={c?.plazo_pago_dias ?? 30} /></Campo>
      <Campo label="Vida útil mínima al entregar (días)" ayuda="Al despachar no se usan lotes que venzan antes de esto."><input name="vida_util_minima_dias" type="number" min="0" defaultValue={c?.vida_util_minima_dias ?? 0} /></Campo>
      <Campo label="Condiciones comerciales"><textarea name="condiciones" rows={3} defaultValue={c?.condiciones || ''} /></Campo>
      <Campo label="Política de devoluciones"><textarea name="politica_devolucion" rows={3} defaultValue={c?.politica_devolucion || ''} /></Campo>
      <label className="check"><input type="checkbox" name="activo" defaultChecked={c ? c.activo : true} /> Activo</label>
      <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={c?.es_prueba} /> Dato de prueba</label>
    </fieldset>
    {msg && <Aviso tipo="error">{msg}</Aviso>}
    {editar && <div className="acciones"><button className="btn">Guardar</button></div>}</form>
  )
}

function FormSucursal({ s, cadenas, editar, listo }: { s: Sucursal | null; cadenas: Cadena[]; editar: boolean; listo: () => void }) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = {
      cadena_id: d.get('cadena_id'), nombre: String(d.get('nombre')).trim(), ciudad: txt(d.get('ciudad')), direccion: txt(d.get('direccion')), zona: txt(d.get('zona')),
      latitud: num(d.get('latitud')), longitud: num(d.get('longitud')), contacto_nombre: txt(d.get('contacto_nombre')), contacto_telefono: txt(d.get('contacto_telefono')),
      contacto_email: txt(d.get('contacto_email')), horario_recepcion: txt(d.get('horario_recepcion')), frecuencia_visita_dias: num(d.get('frecuencia_visita_dias')),
      ultimo_perchado: txt(d.get('ultimo_perchado')), plazo_pago_dias: num(d.get('plazo_pago_dias')), condiciones: txt(d.get('condiciones')),
      politica_devolucion: txt(d.get('politica_devolucion')), observaciones: txt(d.get('observaciones')), activo: d.get('activo') === 'on', es_prueba: d.get('es_prueba') === 'on'
    }
    const { error } = s ? await supabase.from('sucursales').update(fila).eq('id', s.id) : await supabase.from('sucursales').insert(fila)
    if (error) setMsg(errorTexto(error)); else listo()
  }
  return (
    <form className="form" onSubmit={guardar}><fieldset disabled={!editar} className="grid2">
      <Campo label="Cliente o cadena"><select name="cadena_id" required defaultValue={s?.cadena_id || ''}><option value="">Elige…</option>{cadenas.filter(c => c.activo || c.id === s?.cadena_id).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
      <Campo label="Nombre de la sucursal"><input name="nombre" required defaultValue={s?.nombre} /></Campo>
      <Campo label="Ciudad"><input name="ciudad" defaultValue={s?.ciudad || ''} /></Campo>
      <Campo label="Zona (para rutas)"><input name="zona" defaultValue={s?.zona || ''} /></Campo>
      <Campo label="Dirección"><input name="direccion" defaultValue={s?.direccion || ''} /></Campo>
      <div className="grid2 compacto">
        <Campo label="Latitud"><input name="latitud" type="number" step="0.000001" defaultValue={s?.latitud ?? ''} /></Campo>
        <Campo label="Longitud"><input name="longitud" type="number" step="0.000001" defaultValue={s?.longitud ?? ''} /></Campo>
      </div>
      <Campo label="Contacto"><input name="contacto_nombre" defaultValue={s?.contacto_nombre || ''} /></Campo>
      <Campo label="Teléfono"><input name="contacto_telefono" type="tel" defaultValue={s?.contacto_telefono || ''} /></Campo>
      <Campo label="Correo"><input name="contacto_email" type="email" defaultValue={s?.contacto_email || ''} /></Campo>
      <Campo label="Horario de recepción"><input name="horario_recepcion" placeholder="Ej. lun–vie 7:00–11:00" defaultValue={s?.horario_recepcion || ''} /></Campo>
      <Campo label="Frecuencia de visita (días)"><input name="frecuencia_visita_dias" type="number" min="1" defaultValue={s?.frecuencia_visita_dias ?? ''} /></Campo>
      <Campo label="Último perchado"><input name="ultimo_perchado" type="date" defaultValue={s?.ultimo_perchado || ''} /></Campo>
      <Campo label="Plazo de pago (días)" ayuda="Vacío = el del cliente."><input name="plazo_pago_dias" type="number" min="0" defaultValue={s?.plazo_pago_dias ?? ''} /></Campo>
      <Campo label="Condiciones comerciales"><textarea name="condiciones" rows={2} defaultValue={s?.condiciones || ''} /></Campo>
      <Campo label="Política de devoluciones"><textarea name="politica_devolucion" rows={2} defaultValue={s?.politica_devolucion || ''} /></Campo>
      <Campo label="Observaciones"><textarea name="observaciones" rows={2} defaultValue={s?.observaciones || ''} /></Campo>
      <label className="check"><input type="checkbox" name="activo" defaultChecked={s ? s.activo : true} /> Activa (desmarca para desactivarla sin perder su historial)</label>
      <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={s?.es_prueba} /> Dato de prueba</label>
    </fieldset>
    {s?.proximo_perchado && <p className="nota">Próximo perchado según la frecuencia: {fecha(s.proximo_perchado)}.</p>}
    {msg && <Aviso tipo="error">{msg}</Aviso>}
    {editar && <div className="acciones"><button className="btn">Guardar</button></div>}</form>
  )
}
