import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, num, txt } from '../components/ui'

export type Trabajador = {
  id: string; perfil_id: string | null; nombre: string; cedula: string | null; cargo: string | null; telefono: string | null
  fecha_ingreso: string | null; horas_mes_ref: number; tipo_contrato: string | null; notas: string | null; activo: boolean; es_prueba: boolean
}
type Sueldo = { id: string; trabajador_id: string; sueldo_mensual: number; vigente_desde: string; nota: string | null }
type PerfilMin = { id: string; nombre: string; email: string | null; rol: string }

export default function Trabajadores() {
  const { puede } = useAuth()
  const editar = puede('personal', true), verSueldos = editar || puede('finanzas')
  const [lista, setLista] = useState<Trabajador[]>([])
  const [sueldos, setSueldos] = useState<Sueldo[]>([])
  const [perfiles, setPerfiles] = useState<PerfilMin[]>([])
  const [sel, setSel] = useState<Trabajador | 'nuevo' | null>(null)
  const [q, setQ] = useState('')
  const [activos, setActivos] = useState(true)
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const [t, s, p] = await Promise.all([
      supabase.from('trabajadores').select('*').order('nombre'),
      verSueldos ? supabase.from('trabajador_sueldos').select('*').order('vigente_desde', { ascending: false }) : Promise.resolve({ data: [], error: null }),
      supabase.from('perfiles').select('id,nombre,email,rol').order('nombre')
    ])
    if (t.error) { setError(errorTexto(t.error)); return }
    setLista(t.data as Trabajador[]); setSueldos((s.data || []) as Sueldo[]); setPerfiles((p.data || []) as PerfilMin[])
  }, [verSueldos])
  useEffect(() => { cargar() }, [cargar])

  const H = hoy()
  const sueldoActual = useMemo(() => {
    const m: Record<string, Sueldo> = {}
    for (const s of sueldos) if (s.vigente_desde <= H && !m[s.trabajador_id]) m[s.trabajador_id] = s
    return m
  }, [sueldos, H])
  const vista = lista.filter(t => (!activos || t.activo) && (!q || `${t.nombre} ${t.cargo || ''} ${t.cedula || ''}`.toLowerCase().includes(q.toLowerCase())))
  const nomina = verSueldos ? lista.filter(t => t.activo).reduce((a, t) => a + Number(sueldoActual[t.id]?.sueldo_mensual || 0), 0) : 0

  return (
    <>
      <div className="encabezado"><h1>Trabajadores</h1>
        {editar && <button className="btn" onClick={() => setSel('nuevo')}>+ Nuevo trabajador</button>}</div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{lista.filter(t => t.activo).length}</b><span>trabajadores activos</span></div>
        <div className={`kpi ${lista.some(t => t.activo && !t.perfil_id) ? 'alerta' : ''}`}><b>{lista.filter(t => t.activo && !t.perfil_id).length}</b><span>sin usuario para marcar</span></div>
        {verSueldos && <div className="kpi"><b style={{ fontSize: 26 }}>{dinero(nomina)}</b><span>sueldos del mes (vigentes)</span></div>}
      </div>
      <div className="tarjeta filtros">
        <input placeholder="Buscar nombre, cargo o cédula" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar" />
        <label className="check"><input type="checkbox" checked={activos} onChange={e => setActivos(e.target.checked)} /> Sólo activos</label>
      </div>
      <div className="tarjeta tabla-env">
        {vista.length ? <table className="tabla apilable"><thead><tr><th>Nombre</th><th>Cargo</th><th>Ingreso</th><th className="n">Horas/mes</th>
          {verSueldos && <th className="n">Sueldo</th>}<th>Usuario</th><th></th></tr></thead><tbody>
          {vista.map(t => <tr key={t.id} className={t.activo ? '' : 'apagado'}>
            <td data-l="Nombre"><b>{t.nombre}</b>{t.es_prueba && <em className="chip prueba">PRUEBA</em>}<div className="detalle">{[t.cedula, t.telefono].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Cargo">{t.cargo || '—'}<div className="detalle">{t.tipo_contrato}</div></td>
            <td data-l="Ingreso" className="nw">{fecha(t.fecha_ingreso)}</td>
            <td data-l="Horas/mes" className="n">{Number(t.horas_mes_ref)}</td>
            {verSueldos && <td data-l="Sueldo" className="n">{sueldoActual[t.id] ? dinero(sueldoActual[t.id].sueldo_mensual) : '—'}</td>}
            <td data-l="Usuario">{t.perfil_id ? (perfiles.find(p => p.id === t.perfil_id)?.email || 'Vinculado') : <span className="estado aviso">Sin usuario</span>}</td>
            <td><button className="btn-claro chico" onClick={() => setSel(t)}>{editar ? 'Editar' : 'Ver'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>{lista.length ? 'Nada coincide con la búsqueda.' : 'Aún no hay trabajadores. Agrega el primero con el botón de arriba.'}</Vacio>}
      </div>
      <p className="nota">Para que alguien marque su entrada y salida desde el celular, créale una cuenta (que se registre en el sistema), dale un rol en Usuarios y permisos, y vincúlala aquí en "Usuario para marcar".</p>
      <Modal titulo={sel === 'nuevo' ? 'Nuevo trabajador' : sel ? sel.nombre : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={760}>
        {sel && <FormTrabajador t={sel === 'nuevo' ? null : sel} editar={editar} verSueldos={verSueldos} perfiles={perfiles}
          ocupados={lista.filter(x => x.perfil_id && (sel === 'nuevo' || x.id !== sel.id)).map(x => x.perfil_id!)}
          sueldos={sel === 'nuevo' ? [] : sueldos.filter(s => s.trabajador_id === sel.id)} listo={(cerrar) => { if (cerrar) setSel(null); cargar() }} />}
      </Modal>
    </>
  )
}

function FormTrabajador({ t, editar, verSueldos, perfiles, ocupados, sueldos, listo }: {
  t: Trabajador | null; editar: boolean; verSueldos: boolean; perfiles: PerfilMin[]; ocupados: string[]; sueldos: Sueldo[]; listo: (cerrar: boolean) => void
}) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = {
      nombre: String(d.get('nombre')).trim(), cedula: txt(d.get('cedula')), cargo: txt(d.get('cargo')), telefono: txt(d.get('telefono')),
      fecha_ingreso: txt(d.get('fecha_ingreso')), horas_mes_ref: num(d.get('horas_mes_ref')) ?? 80, tipo_contrato: txt(d.get('tipo_contrato')),
      notas: txt(d.get('notas')), perfil_id: txt(d.get('perfil_id')), activo: d.get('activo') === 'on', es_prueba: d.get('es_prueba') === 'on'
    }
    const r = t ? await supabase.from('trabajadores').update(fila).eq('id', t.id).select('id').single()
      : await supabase.from('trabajadores').insert(fila).select('id').single()
    if (r.error) { setMsg(errorTexto(r.error)); return }
    const sueldo = num(d.get('sueldo'))
    if (!t && sueldo != null) {
      const s = await supabase.from('trabajador_sueldos').insert({ trabajador_id: r.data.id, sueldo_mensual: sueldo, vigente_desde: fila.fecha_ingreso || hoy() })
      if (s.error) { setMsg(errorTexto(s.error)); return }
    }
    listo(true)
  }
  async function nuevoSueldo(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const { error } = await supabase.from('trabajador_sueldos').insert({ trabajador_id: t!.id, sueldo_mensual: num(d.get('sueldo_mensual')), vigente_desde: d.get('vigente_desde'), nota: txt(d.get('nota')) })
    if (error) setMsg(errorTexto(error)); else { e.currentTarget.reset(); listo(false) }
  }
  const libres = perfiles.filter(p => !ocupados.includes(p.id))
  return (
    <>
      <form className="form" onSubmit={guardar}>
        <fieldset disabled={!editar} className="grid2">
          <Campo label="Nombre completo"><input name="nombre" required defaultValue={t?.nombre} /></Campo>
          <Campo label="Cédula"><input name="cedula" defaultValue={t?.cedula || ''} inputMode="numeric" /></Campo>
          <Campo label="Cargo" ayuda="Ej.: Operaria de producción"><input name="cargo" defaultValue={t?.cargo || ''} /></Campo>
          <Campo label="Teléfono"><input name="telefono" defaultValue={t?.telefono || ''} inputMode="tel" /></Campo>
          <Campo label="Fecha de ingreso"><input name="fecha_ingreso" type="date" defaultValue={t?.fecha_ingreso || ''} /></Campo>
          <Campo label="Horas al mes de referencia" ayuda="Se avisa al llegar al 75 %, 90 % y 100 %."><input name="horas_mes_ref" type="number" step="0.5" min="1" defaultValue={t?.horas_mes_ref ?? 80} /></Campo>
          <Campo label="Tipo de contrato"><input name="tipo_contrato" list="contratos" defaultValue={t?.tipo_contrato || ''} />
            <datalist id="contratos"><option value="Tiempo parcial" /><option value="Tiempo completo" /><option value="Por horas" /><option value="Eventual" /></datalist></Campo>
          <Campo label="Usuario para marcar" ayuda="La cuenta con la que esta persona entra al sistema.">
            <select name="perfil_id" defaultValue={t?.perfil_id || ''}><option value="">— Sin usuario —</option>
              {libres.map(p => <option key={p.id} value={p.id}>{p.nombre || p.email} {p.email ? `(${p.email})` : ''}</option>)}</select></Campo>
          {!t && verSueldos && <Campo label="Sueldo mensual (USD)" ayuda="Queda con historial; los cambios se agregan después."><input name="sueldo" type="number" step="0.01" min="0" /></Campo>}
          <Campo label="Notas"><input name="notas" defaultValue={t?.notas || ''} /></Campo>
          <div>
            <label className="check"><input type="checkbox" name="activo" defaultChecked={t ? t.activo : true} /> Activo</label>
            <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={t?.es_prueba} /> Dato de prueba</label>
          </div>
        </fieldset>
        {msg && <Aviso tipo="error">{msg}</Aviso>}
        {editar && <div className="acciones"><button className="btn">Guardar</button></div>}
      </form>
      {t && verSueldos && <div className="sub"><h3>Historial de sueldo</h3>
        {sueldos.length ? <table className="tabla"><thead><tr><th>Desde</th><th className="n">Sueldo mensual</th><th>Nota</th></tr></thead><tbody>
          {sueldos.map(s => <tr key={s.id}><td className="nw">{fecha(s.vigente_desde)}</td><td className="n">{dinero(s.sueldo_mensual)}</td><td>{s.nota || ''}</td></tr>)}
        </tbody></table> : <p className="nota">Sin sueldo registrado.</p>}
        {editar && <form className="fila-form" onSubmit={nuevoSueldo}>
          <input name="sueldo_mensual" type="number" step="0.01" min="0" placeholder="Nuevo sueldo" required aria-label="Nuevo sueldo" />
          <input name="vigente_desde" type="date" defaultValue={hoy()} required aria-label="Vigente desde" />
          <input name="nota" placeholder="Motivo (opcional)" aria-label="Motivo" />
          <button className="btn">Agregar</button>
        </form>}
        <p className="nota">El sueldo anterior no se borra: queda en el historial con su fecha.</p></div>}
    </>
  )
}
