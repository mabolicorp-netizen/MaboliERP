import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Vacio, txt } from '../components/ui'
import MiJornada from '../components/MiJornada'
import { sumarDias } from './Materiales'
import { cargarParametros, hora, horas, minutosEntre } from '../lib/produccion'
import type { Trabajador } from './Trabajadores'

type Jornada = { trabajador_id: string; fecha: string; entrada: string | null; salida: string | null; minutos: number; abierta: boolean }
type Horario = { id: string; trabajador_id: string; fecha: string; hora_inicio: string; hora_fin: string; actividad: string | null }
type Marca = { id: number; trabajador_id: string; tipo: string; momento: string; origen: string; nota: string | null }
const TIPO: Record<string, string> = { entrada: 'Entrada', inicio_descanso: 'Inicio descanso', fin_descanso: 'Fin descanso', salida: 'Salida' }
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

const lunesDe = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7
  return sumarDias(iso, -dow)
}

export default function Asistencia() {
  const { puede } = useAuth()
  const editar = puede('personal', true)
  const [tab, setTab] = useState<'mes' | 'horarios' | 'marcas'>('mes')
  const [trab, setTrab] = useState<Trabajador[]>([])
  const [alertas, setAlertas] = useState<number[]>([75, 90, 100])

  useEffect(() => {
    supabase.from('trabajadores').select('*').eq('activo', true).order('nombre').then(({ data }) => setTrab((data || []) as Trabajador[]))
    cargarParametros().then(p => { if (Array.isArray(p.alertas_horas)) setAlertas((p.alertas_horas as number[]).map(Number)) })
  }, [])

  return (
    <>
      <div className="encabezado"><h1>Horarios y asistencia</h1></div>
      <MiJornada />
      {(editar || puede('personal')) && <>
        <div className="pestanas">
          <button className={tab === 'mes' ? 'sel' : ''} onClick={() => setTab('mes')}>Horas del mes</button>
          <button className={tab === 'horarios' ? 'sel' : ''} onClick={() => setTab('horarios')}>Horarios</button>
          <button className={tab === 'marcas' ? 'sel' : ''} onClick={() => setTab('marcas')}>Marcaciones</button>
        </div>
        {tab === 'mes' && <Mes trab={trab} alertas={alertas} />}
        {tab === 'horarios' && <Horarios trab={trab} editar={editar} />}
        {tab === 'marcas' && <Marcas trab={trab} editar={editar} />}
      </>}
    </>
  )
}

function Mes({ trab, alertas }: { trab: Trabajador[]; alertas: number[] }) {
  const [mes, setMes] = useState(hoy().slice(0, 7))
  const [jor, setJor] = useState<Jornada[]>([])
  const [hor, setHor] = useState<Horario[]>([])
  const [ver, setVer] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const [y, m] = mes.split('-').map(Number)
    const fin = `${mes}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
    Promise.all([
      supabase.from('v_jornadas').select('*').gte('fecha', `${mes}-01`).lte('fecha', fin).order('fecha'),
      supabase.from('horarios').select('*').gte('fecha', `${mes}-01`).lte('fecha', fin)
    ]).then(([a, b]) => {
      if (a.error) setError(errorTexto(a.error))
      setJor((a.data || []) as Jornada[]); setHor((b.data || []) as Horario[])
    })
  }, [mes])
  const filas = trab.map(t => {
    const min = jor.filter(j => j.trabajador_id === t.id).reduce((a, j) => a + Number(j.minutos), 0)
    const prog = hor.filter(h => h.trabajador_id === t.id).reduce((a, h) => a + minutosEntre(h.hora_inicio, h.hora_fin), 0)
    const pct = min / 60 / Number(t.horas_mes_ref) * 100
    const nivel = [...alertas].sort((a, b) => b - a).find(a => pct >= a)
    return { t, min, prog, pct, nivel }
  })
  return (
    <>
      <div className="tarjeta filtros"><Campo label="Mes"><input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} /></Campo></div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="tarjeta tabla-env">
        {filas.length ? <table className="tabla apilable"><thead><tr><th>Trabajador</th><th className="n">Programadas</th><th className="n">Trabajadas</th><th className="n">Referencia</th><th>Avance</th><th></th></tr></thead><tbody>
          {filas.map(f => <tr key={f.t.id}>
            <td data-l="Trabajador"><b>{f.t.nombre}</b><div className="detalle">{f.t.cargo}</div></td>
            <td data-l="Programadas" className="n">{horas(f.prog)}</td>
            <td data-l="Trabajadas" className="n">{horas(f.min)}</td>
            <td data-l="Referencia" className="n">{Number(f.t.horas_mes_ref)} h</td>
            <td data-l="Avance"><div className="barra-avance"><i style={{ width: `${Math.min(100, f.pct)}%` }} className={f.nivel && f.nivel >= 100 ? 'rojo' : f.nivel ? 'ambar' : ''} /></div>
              <small>{Math.round(f.pct)} %{f.nivel ? ` · pasó el ${f.nivel} %` : ''}</small></td>
            <td><button className="btn-claro chico" onClick={() => setVer(ver === f.t.id ? null : f.t.id)}>{ver === f.t.id ? 'Ocultar' : 'Días'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>No hay trabajadores activos. Agrégalos en Personal → Trabajadores.</Vacio>}
      </div>
      {ver && <div className="tarjeta tabla-env"><h2>{trab.find(t => t.id === ver)?.nombre}: días trabajados</h2>
        {jor.filter(j => j.trabajador_id === ver).length ? <table className="tabla"><thead><tr><th>Día</th><th>Entrada</th><th>Salida</th><th className="n">Tiempo</th></tr></thead><tbody>
          {jor.filter(j => j.trabajador_id === ver).map(j => <tr key={j.fecha}><td className="nw">{fecha(j.fecha)}</td><td>{hora(j.entrada)}</td>
            <td>{j.abierta ? <span className="estado aviso">Sin salida</span> : hora(j.salida)}</td><td className="n">{horas(j.minutos)}</td></tr>)}
        </tbody></table> : <p className="nota">Sin marcaciones este mes.</p>}</div>}
      <p className="nota">Las horas trabajadas salen de las marcaciones (sin contar descansos). Avisos al {alertas.join(' %, ')} % de las horas de referencia.</p>
    </>
  )
}

function Horarios({ trab, editar }: { trab: Trabajador[]; editar: boolean }) {
  const [lunes, setLunes] = useState(lunesDe(hoy()))
  const [hor, setHor] = useState<Horario[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)), [lunes])
  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('horarios').select('*').gte('fecha', dias[0]).lte('fecha', dias[6]).order('hora_inicio')
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); setHor((data || []) as Horario[])
  }, [dias])
  useEffect(() => { cargar() }, [cargar])

  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, d = new FormData(form)
    const fechas = d.getAll('dias').map(String)
    if (!fechas.length) { setMsg({ t: 'error', m: 'Marca al menos un día.' }); return }
    const filas = fechas.map(f => ({ trabajador_id: d.get('trabajador_id'), fecha: f, hora_inicio: d.get('hora_inicio'), hora_fin: d.get('hora_fin'), actividad: txt(d.get('actividad')) }))
    const { error } = await supabase.from('horarios').insert(filas)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setMsg({ t: 'ok', m: `Horario agregado en ${filas.length} día(s).` }); cargar() }
  }
  async function copiarAnterior() {
    const { data, error } = await supabase.from('horarios').select('trabajador_id,fecha,hora_inicio,hora_fin,actividad').gte('fecha', sumarDias(lunes, -7)).lte('fecha', sumarDias(lunes, -1))
    if (error || !data?.length) { setMsg({ t: 'error', m: error ? errorTexto(error) : 'La semana anterior no tiene horarios.' }); return }
    const r = await supabase.from('horarios').insert(data.map(h => ({ ...h, fecha: sumarDias(h.fecha, 7) })))
    if (r.error) setMsg({ t: 'error', m: errorTexto(r.error) }); else { setMsg({ t: 'ok', m: `Se copiaron ${data.length} horarios.` }); cargar() }
  }
  async function quitar(id: string) {
    const { error } = await supabase.from('horarios').delete().eq('id', id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else cargar()
  }
  return (
    <>
      <div className="tarjeta filtros">
        <button className="btn-claro" onClick={() => setLunes(sumarDias(lunes, -7))}>← Semana anterior</button>
        <b>{fecha(dias[0])} al {fecha(dias[6])}</b>
        <button className="btn-claro" onClick={() => setLunes(sumarDias(lunes, 7))}>Semana siguiente →</button>
        {editar && <Confirmar texto="Copiar semana anterior" pregunta="¿Copiar los horarios de la semana pasada a esta?" accion={copiarAnterior} />}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tarjeta tabla-env">
        <table className="tabla semana"><thead><tr><th>Trabajador</th>{dias.map((d, i) => <th key={d}>{DIAS[i]} {Number(d.slice(8))}</th>)}<th className="n">Total</th></tr></thead><tbody>
          {trab.map(t => <tr key={t.id}><td><b>{t.nombre}</b></td>
            {dias.map(d => <td key={d}>{hor.filter(h => h.trabajador_id === t.id && h.fecha === d).map(h => <div key={h.id} className="turno">
              {h.hora_inicio.slice(0, 5)}–{h.hora_fin.slice(0, 5)}{h.actividad && <small>{h.actividad}</small>}
              {editar && <button className="x" aria-label="Quitar" onClick={() => quitar(h.id)}>×</button>}</div>)}</td>)}
            <td className="n">{horas(hor.filter(h => h.trabajador_id === t.id).reduce((a, h) => a + minutosEntre(h.hora_inicio, h.hora_fin), 0))}</td>
          </tr>)}
        </tbody></table>
        {!trab.length && <Vacio>No hay trabajadores activos.</Vacio>}
      </div>
      {editar && trab.length > 0 && <form className="tarjeta form" onSubmit={agregar}><h2>Agregar horario</h2>
        <div className="grid3">
          <Campo label="Trabajador"><select name="trabajador_id" required>{trab.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></Campo>
          <Campo label="Desde"><input name="hora_inicio" type="time" defaultValue="07:00" required /></Campo>
          <Campo label="Hasta"><input name="hora_fin" type="time" defaultValue="15:00" required /></Campo>
          <Campo label="Actividad (opcional)"><input name="actividad" placeholder="Producción, empaque…" /></Campo>
        </div>
        <div className="fila">{dias.map((d, i) => <label key={d} className="check"><input type="checkbox" name="dias" value={d} defaultChecked={i < 3} /> {DIAS[i]} {Number(d.slice(8))}</label>)}</div>
        <div className="acciones"><button className="btn">Agregar</button></div>
      </form>}
      <p className="nota">El plan de producción usa estas horas para calcular cuántas paradas caben cada día.</p>
    </>
  )
}

function Marcas({ trab, editar }: { trab: Trabajador[]; editar: boolean }) {
  const [dia, setDia] = useState(hoy())
  const [marcas, setMarcas] = useState<Marca[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('marcaciones').select('*').gte('momento', `${dia}T00:00:00-05:00`).lt('momento', `${sumarDias(dia, 1)}T00:00:00-05:00`).order('momento')
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); setMarcas((data || []) as Marca[])
  }, [dia])
  useEffect(() => { cargar() }, [cargar])
  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const { error } = await supabase.from('marcaciones').insert({
      trabajador_id: d.get('trabajador_id'), tipo: d.get('tipo'), momento: `${dia}T${d.get('hora')}:00-05:00`, origen: 'manual', nota: txt(d.get('nota'))
    })
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setMsg({ t: 'ok', m: 'Marcación manual agregada.' }); cargar() }
  }
  async function quitar(id: number) {
    const { error } = await supabase.from('marcaciones').delete().eq('id', id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else cargar()
  }
  const nombre = (id: string) => trab.find(t => t.id === id)?.nombre || '—'
  return (
    <>
      <div className="tarjeta filtros"><Campo label="Día"><input type="date" value={dia} onChange={e => e.target.value && setDia(e.target.value)} /></Campo></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tarjeta tabla-env">
        {marcas.length ? <table className="tabla apilable"><thead><tr><th>Trabajador</th><th>Tipo</th><th>Hora</th><th>Origen</th><th></th></tr></thead><tbody>
          {marcas.map(m => <tr key={m.id}><td data-l="Trabajador"><b>{nombre(m.trabajador_id)}</b></td><td data-l="Tipo">{TIPO[m.tipo]}</td>
            <td data-l="Hora">{hora(m.momento)}</td><td data-l="Origen">{m.origen === 'manual' ? <span className="estado aviso">Manual</span> : 'Celular'}{m.nota && <div className="detalle">{m.nota}</div>}</td>
            <td>{editar && <Confirmar texto="Quitar" clase="btn-claro chico" pregunta="¿Quitar esta marcación?" accion={() => quitar(m.id)} />}</td></tr>)}
        </tbody></table> : <Vacio>Nadie marcó este día.</Vacio>}
      </div>
      {editar && trab.length > 0 && <form className="tarjeta form" onSubmit={agregar}><h2>Agregar marcación olvidada</h2>
        <div className="grid3">
          <Campo label="Trabajador"><select name="trabajador_id" required>{trab.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></Campo>
          <Campo label="Tipo"><select name="tipo">{Object.entries(TIPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          <Campo label="Hora"><input name="hora" type="time" required /></Campo>
          <Campo label="Motivo"><input name="nota" required placeholder="Ej.: se olvidó de marcar" /></Campo>
        </div>
        <div className="acciones"><button className="btn">Agregar</button></div>
      </form>}
      <p className="nota">Las marcaciones manuales quedan señaladas y registradas en la auditoría.</p>
    </>
  )
}
