import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, cant, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import { cargarParametros, pNum } from '../lib/produccion'
import { type RegMetrica, SEM_CLASE, SEM_TXT, cargarRegistros, desviacion, promedio, semaforo, semaforoPuntos } from '../lib/estabilidad'
import { r2 } from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null
export type Maquina = {
  id: string; nombre: string; tipo: string | null; marca_modelo: string | null; fecha_adquisicion: string | null; inversion: number; capacidad: string | null
  capacidad_kg_hora: number | null; vida_util_anios: number | null; frecuencia_mant_dias: number | null; estado: string; notas: string | null
}
type Mant = { id: string; maquina_id: string; tipo: string; fecha_programada: string | null; fecha_realizada: string | null; costo: number; horas_parada: number | null; descripcion: string; responsable: string | null; estado: string }

/** Costo de una hora de trabajo: de los roles de pago (costo total / horas) o, si no hay, del sueldo / horas de referencia */
export async function costoHoraLaboral(desde: string, hasta: string): Promise<{ valor: number | null; fuente: string }> {
  const r = await supabase.from('roles_pago').select('costo_total,horas_trabajadas').gte('mes', desde.slice(0, 8) + '01').lte('mes', hasta).neq('estado', 'borrador')
  const filas = (r.data || []).filter(x => Number(x.horas_trabajadas) > 0)
  if (filas.length) return { valor: filas.reduce((a, x) => a + Number(x.costo_total), 0) / filas.reduce((a, x) => a + Number(x.horas_trabajadas), 0), fuente: 'roles de pago (costo total ÷ horas trabajadas)' }
  const [t, s] = await Promise.all([supabase.from('trabajadores').select('id,horas_mes_ref').eq('activo', true), supabase.from('trabajador_sueldos').select('trabajador_id,sueldo_mensual,vigente_desde').order('vigente_desde')])
  const vals = (t.data || []).map(w => { const su = [...(s.data || [])].reverse().find(x => x.trabajador_id === w.id); return su ? Number(su.sueldo_mensual) / Number(w.horas_mes_ref) : null }).filter((x): x is number => x != null)
  return vals.length ? { valor: vals.reduce((a, b) => a + b, 0) / vals.length, fuente: 'sueldo ÷ horas de referencia (sin aportes ni beneficios)' } : { valor: null, fuente: 'sin datos de sueldos' }
}

/** Próximo mantenimiento: el programado pendiente o la última vez + frecuencia */
export function proximoMant(m: Maquina, mants: Mant[]) {
  const mias = mants.filter(x => x.maquina_id === m.id)
  const prog = mias.filter(x => x.estado === 'programado' && x.fecha_programada).sort((a, b) => a.fecha_programada!.localeCompare(b.fecha_programada!))[0]
  if (prog) return { fecha: prog.fecha_programada!, desc: prog.descripcion }
  const ult = mias.filter(x => x.estado === 'realizado' && x.fecha_realizada).sort((a, b) => b.fecha_realizada!.localeCompare(a.fecha_realizada!))[0]
  if (m.frecuencia_mant_dias) { const base = ult?.fecha_realizada || m.fecha_adquisicion; if (base) return { fecha: sumarDias(base, m.frecuencia_mant_dias), desc: 'Preventivo según frecuencia' } }
  return null
}

/** Compara la productividad antes y después de incorporar una máquina */
export function antesDespues(regs: RegMetrica[], m: Maquina, costoHora: number | null) {
  if (!m.fecha_adquisicion) return null
  const antes = regs.filter(r => r.fecha < m.fecha_adquisicion!), despues = regs.filter(r => r.fecha >= m.fecha_adquisicion!)
  const ind = (rs: RegMetrica[]) => ({ n: rs.length, uParada: promedio(rs.map(r => r.uParada)), uHP: promedio(rs.map(r => r.uHoraPersona)), kgHora: promedio(rs.map(r => r.kgHora)), merma: promedio(rs.map(r => r.mermaPct)),
    unidadesMes: rs.length ? rs.reduce((a, r) => a + r.unidades, 0) / Math.max(1, new Set(rs.map(r => r.fecha.slice(0, 7))).size) : 0 })
  const a = ind(antes), d = ind(despues)
  let ahorroMes: number | null = null, recuperacionMeses: number | null = null
  if (costoHora && a.uHP && d.uHP && d.uHP > a.uHP) {
    const cpuA = costoHora / a.uHP, cpuD = costoHora / d.uHP
    ahorroMes = (cpuA - cpuD) * d.unidadesMes
    if (ahorroMes > 0 && m.inversion > 0) recuperacionMeses = m.inversion / ahorroMes
  }
  return { a, d, ahorroMes, recuperacionMeses, suficiente: a.n >= 3 && d.n >= 3 }
}

/* ------------------------------------------------------------------ */
/* Maquinaria y mantenimiento                                          */
/* ------------------------------------------------------------------ */
export default function Maquinaria() {
  const { puede } = useAuth()
  const editar = puede('maquinaria', true)
  const H = hoy()
  const [maqs, setMaqs] = useState<Maquina[]>([])
  const [mants, setMants] = useState<Mant[]>([])
  const [regs, setRegs] = useState<RegMetrica[]>([])
  const [ch, setCh] = useState<{ valor: number | null; fuente: string }>({ valor: null, fuente: '' })
  const [modal, setModal] = useState<{ t: 'maq'; m: Maquina | null } | { t: 'mant'; m: Maquina; x?: Mant } | { t: 'ver'; m: Maquina } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [m, t] = await Promise.all([supabase.from('maquinas').select('*').order('nombre'), supabase.from('mantenimientos').select('*').order('creado', { ascending: false })])
    setMaqs((m.data || []) as Maquina[]); setMants((t.data || []) as Mant[])
    setRegs(await cargarRegistros(sumarDias(H, -730), H)); setCh(await costoHoraLaboral(sumarDias(H, -365), H))
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const activas = maqs.filter(m => m.estado !== 'baja')
  const proximos = activas.map(m => ({ m, p: proximoMant(m, mants) })).filter(x => x.p)
  const vencidos = proximos.filter(x => x.p!.fecha < H)
  const costoAnio = mants.filter(x => x.estado === 'realizado' && (x.fecha_realizada || '') >= sumarDias(H, -365)).reduce((a, x) => a + Number(x.costo), 0)

  return (
    <>
      <div className="encabezado"><h1>Maquinaria</h1>{editar && <button className="btn" onClick={() => setModal({ t: 'maq', m: null })}>+ Máquina</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{activas.length}</b><span>máquinas activas</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(activas.reduce((a, m) => a + Number(m.inversion), 0))}</b><span>invertido en maquinaria</span></div>
        <div className={`kpi ${vencidos.length ? 'alerta' : ''}`}><b>{vencidos.length}</b><span>mantenimientos atrasados</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(r2(costoAnio))}</b><span>gastado en mantenimiento (12 meses)</span></div>
      </div>
      {maqs.length ? <div className="grid3">
        {maqs.map(m => {
          const p = proximoMant(m, mants), imp = antesDespues(regs, m, ch.valor)
          const edadAnios = m.fecha_adquisicion ? (Date.parse(H) - Date.parse(m.fecha_adquisicion)) / 31557600000 : null
          return <div key={m.id} className="tarjeta" style={{ opacity: m.estado === 'baja' ? .55 : 1 }}>
            <header className="fila" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>{m.nombre}</h2>
              <span className={`estado ${m.estado === 'activa' ? 'ok' : m.estado === 'baja' ? 'cancelado' : 'aviso'}`}>{m.estado === 'activa' ? 'Activa' : m.estado === 'baja' ? 'De baja' : 'En mantenimiento'}</span></header>
            <p className="detalle">{[m.tipo, m.marca_modelo, m.capacidad].filter(Boolean).join(' · ')}</p>
            <div className="resumen">
              <div><span>Comprada</span>{fecha(m.fecha_adquisicion)}</div><div><span>Inversión</span>{dinero(m.inversion)}</div>
              {m.vida_util_anios && <div><span>Vida útil</span>{m.vida_util_anios} años{edadAnios != null ? ` (usada ${cant(edadAnios, 1)})` : ''}</div>}
              <div><span>Próximo mantenimiento</span><b className={p && p.fecha < H ? 'alerta' : ''}>{p ? fecha(p.fecha) : '—'}</b></div>
            </div>
            {imp && imp.suficiente && <p className="nota">Desde que llegó: {imp.a.uHP && imp.d.uHP ? `unidades por hora-persona ${cant(imp.a.uHP, 1)} → ${cant(imp.d.uHP, 1)} (${imp.d.uHP >= imp.a.uHP ? '+' : ''}${Math.round((imp.d.uHP / imp.a.uHP - 1) * 100)} %)` : 'faltan horas registradas'}
              {imp.recuperacionMeses != null && ` · recupera la inversión en unos ${cant(imp.recuperacionMeses, 1)} meses`}</p>}
            {imp && !imp.suficiente && m.fecha_adquisicion && <p className="nota">Para medir su impacto hacen falta al menos 3 producciones antes y 3 después del {fecha(m.fecha_adquisicion)}.</p>}
            <div className="fila"><button className="btn-claro chico" onClick={() => setModal({ t: 'ver', m })}>Ver detalle</button>
              {editar && <><button className="btn-claro chico" onClick={() => setModal({ t: 'mant', m })}>+ Mantenimiento</button><button className="btn-claro chico" onClick={() => setModal({ t: 'maq', m })}>Editar</button></>}</div>
          </div>
        })}
      </div> : <Vacio>Registra tus máquinas (horno, batidora, dosificadora…) con su fecha de compra e inversión.</Vacio>}
      <Modal titulo={modal?.t === 'maq' ? (modal.m ? `Editar ${modal.m.nombre}` : 'Nueva máquina') : modal?.t === 'mant' ? `Mantenimiento: ${modal.m.nombre}` : modal?.t === 'ver' ? modal.m.nombre : ''} abierto={!!modal} cerrar={() => setModal(null)} ancho={modal?.t === 'ver' ? 760 : 560}>
        {modal?.t === 'maq' && <FormMaquina m={modal.m} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'mant' && <FormMant m={modal.m} x={modal.x} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'ver' && <DetalleMaquina m={modal.m} mants={mants.filter(x => x.maquina_id === modal.m.id)} regs={regs} ch={ch} editar={editar} editarMant={x => setModal({ t: 'mant', m: modal.m, x })} />}
      </Modal>
    </>
  )
}

function FormMaquina({ m, listo }: { m: Maquina | null; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const fila = { nombre: txt(fd.get('nombre')), tipo: txt(fd.get('tipo')), marca_modelo: txt(fd.get('marca')), fecha_adquisicion: txt(fd.get('fecha')), inversion: num(fd.get('inversion')) || 0,
      capacidad: txt(fd.get('capacidad')), capacidad_kg_hora: num(fd.get('kgh')), vida_util_anios: num(fd.get('vida')), frecuencia_mant_dias: num(fd.get('frec')), estado: fd.get('estado'), notas: txt(fd.get('notas')) }
    const r = m ? await supabase.from('maquinas').update(fila).eq('id', m.id) : await supabase.from('maquinas').insert(fila)
    if (r.error) return setErr(errorTexto(r.error)); listo({ t: 'ok', m: 'Máquina guardada.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Nombre"><input name="nombre" required defaultValue={m?.nombre} placeholder="Ej.: Dosificadora" /></Campo>
        <Campo label="Tipo"><input name="tipo" defaultValue={m?.tipo || ''} placeholder="Horno, batidora…" /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Marca y modelo"><input name="marca" defaultValue={m?.marca_modelo || ''} /></Campo>
        <Campo label="Fecha de compra"><input name="fecha" type="date" defaultValue={m?.fecha_adquisicion || ''} /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Inversión (USD)"><input name="inversion" type="number" step="0.01" min="0" defaultValue={m?.inversion ?? ''} /></Campo>
        <Campo label="Vida útil (años)"><input name="vida" type="number" step="0.5" min="0.5" defaultValue={m?.vida_util_anios ?? ''} /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Capacidad"><input name="capacidad" defaultValue={m?.capacidad || ''} placeholder="Ej.: 12 kg por parada" /></Campo>
        <Campo label="Kg por hora (opcional)"><input name="kgh" type="number" step="0.01" min="0" defaultValue={m?.capacidad_kg_hora ?? ''} /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Mantenimiento preventivo cada (días)"><input name="frec" type="number" min="1" defaultValue={m?.frecuencia_mant_dias ?? ''} /></Campo>
        <Campo label="Estado"><select name="estado" defaultValue={m?.estado || 'activa'}><option value="activa">Activa</option><option value="en_mantenimiento">En mantenimiento</option><option value="baja">De baja</option></select></Campo>
      </div>
      <Campo label="Notas"><input name="notas" defaultValue={m?.notas || ''} /></Campo>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}

function FormMant({ m, x, listo }: { m: Maquina; x?: Mant; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [hecho, setHecho] = useState(x ? x.estado === 'realizado' : false)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const fila = { maquina_id: m.id, tipo: fd.get('tipo'), fecha_programada: txt(fd.get('prog')), fecha_realizada: hecho ? txt(fd.get('real')) : null, costo: num(fd.get('costo')) || 0,
      horas_parada: num(fd.get('horas')), descripcion: txt(fd.get('desc')), responsable: txt(fd.get('resp')), estado: hecho ? 'realizado' : 'programado' }
    const r = x ? await supabase.from('mantenimientos').update(fila).eq('id', x.id) : await supabase.from('mantenimientos').insert(fila)
    if (r.error) return setErr(errorTexto(r.error))
    listo({ t: 'ok', m: hecho && fila.costo ? 'Mantenimiento guardado. Recuerda registrar el pago en Finanzas → Ingresos y egresos (categoría Mantenimiento).' : 'Mantenimiento guardado.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Tipo"><select name="tipo" defaultValue={x?.tipo || 'preventivo'}><option value="preventivo">Preventivo</option><option value="correctivo">Correctivo (arreglo)</option></select></Campo>
        <Campo label="Programado para"><input name="prog" type="date" defaultValue={x?.fecha_programada || ''} /></Campo>
      </div>
      <Campo label="Qué se hace"><input name="desc" required defaultValue={x?.descripcion || ''} /></Campo>
      <label className="fila"><input type="checkbox" checked={hecho} onChange={e => setHecho(e.target.checked)} /> Ya se realizó</label>
      {hecho && <div className="grid2 compacto">
        <Campo label="Fecha realizado"><input name="real" type="date" defaultValue={x?.fecha_realizada || hoy()} required /></Campo>
        <Campo label="Costo (USD)"><input name="costo" type="number" step="0.01" min="0" defaultValue={x?.costo ?? ''} /></Campo>
      </div>}
      <div className="grid2 compacto">
        <Campo label="Horas sin producir"><input name="horas" type="number" step="0.5" min="0" defaultValue={x?.horas_parada ?? ''} /></Campo>
        <Campo label="Responsable"><input name="resp" defaultValue={x?.responsable || ''} /></Campo>
      </div>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}

function DetalleMaquina({ m, mants, regs, ch, editar, editarMant }: { m: Maquina; mants: Mant[]; regs: RegMetrica[]; ch: { valor: number | null; fuente: string }; editar: boolean; editarMant: (x: Mant) => void }) {
  const imp = antesDespues(regs, m, ch.valor)
  const conMaq = regs.filter(r => r.maquinas.includes(m.id))
  const fila = (t: string, a: number | null, d: number | null, dec = 1) => <tr><td>{t}</td><td className="n">{a != null ? cant(a, dec) : '—'}</td><td className="n">{d != null ? cant(d, dec) : '—'}</td>
    <td className="n">{a && d ? `${d >= a ? '+' : ''}${Math.round((d / a - 1) * 100)} %` : '—'}</td></tr>
  return (
    <>
      {imp ? <>
        <h3>Antes y después del {fecha(m.fecha_adquisicion)}</h3>
        <table className="tabla"><thead><tr><th>Indicador</th><th className="n">Antes ({imp.a.n})</th><th className="n">Después ({imp.d.n})</th><th className="n">Cambio</th></tr></thead><tbody>
          {fila('Unidades por parada', imp.a.uParada, imp.d.uParada)}{fila('Unidades por hora-persona', imp.a.uHP, imp.d.uHP)}{fila('Kg por hora', imp.a.kgHora, imp.d.kgHora, 2)}{fila('Merma %', imp.a.merma, imp.d.merma, 2)}
        </tbody></table>
        {!imp.suficiente && <Aviso>Datos insuficientes: hacen falta al menos 3 producciones aprobadas antes y 3 después (con horas de inicio y fin).</Aviso>}
        {imp.suficiente && <p className="nota">{imp.ahorroMes != null ? <>Ahorro estimado en mano de obra: <b>{dinero(r2(imp.ahorroMes))}</b> al mes{imp.recuperacionMeses != null ? <> · la inversión de {dinero(m.inversion)} se recupera en unos <b>{cant(imp.recuperacionMeses, 1)} meses</b></> : ''}.</> : 'No se nota un ahorro en mano de obra todavía.'} Costo de la hora: {ch.valor ? dinero(r2(ch.valor)) : '—'} ({ch.fuente}).</p>}
      </> : <p className="nota">Agrega la fecha de compra para comparar antes y después.</p>}
      <p className="nota">Producciones registradas con esta máquina: {conMaq.length}.</p>
      <h3>Mantenimientos</h3>
      {mants.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Tipo</th><th>Qué se hizo</th><th className="n">Costo</th><th></th></tr></thead><tbody>
        {mants.map(x => <tr key={x.id}><td data-l="Fecha" className="nw">{fecha(x.fecha_realizada || x.fecha_programada)}</td><td data-l="Tipo">{x.tipo === 'preventivo' ? 'Preventivo' : 'Correctivo'}
          <div><span className={`estado ${x.estado === 'realizado' ? 'ok' : x.estado === 'cancelado' ? 'cancelado' : 'aviso'}`}>{x.estado}</span></div></td>
          <td data-l="Qué">{x.descripcion}<div className="detalle">{[x.responsable, x.horas_parada && `${x.horas_parada} h parada`].filter(Boolean).join(' · ')}</div></td>
          <td data-l="Costo" className="n">{dinero(x.costo)}</td><td>{editar && x.estado === 'programado' && <button className="btn-claro chico" onClick={() => editarMant(x)}>Registrar</button>}</td></tr>)}
      </tbody></table> : <Vacio>Sin mantenimientos registrados.</Vacio>}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Estabilidad y productividad                                         */
/* ------------------------------------------------------------------ */
export function Estabilidad() {
  const { puede } = useAuth()
  const H = hoy()
  const [f, setF] = useState({ desde: sumarDias(H, -90), hasta: H, producto: '', maquina: '' })
  const [regs, setRegs] = useState<RegMetrica[]>([])
  const [maqs, setMaqs] = useState<Maquina[]>([])
  const [par, setPar] = useState({ verde: 5, amarillo: 10 })
  const [ch, setCh] = useState<{ valor: number | null; fuente: string }>({ valor: null, fuente: '' })
  const [desv, setDesv] = useState<RegMetrica | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [r, m, p] = await Promise.all([cargarRegistros(f.desde, f.hasta), supabase.from('maquinas').select('*').order('nombre'), cargarParametros()])
    setRegs(r); setMaqs((m.data || []) as Maquina[]); setPar({ verde: pNum(p, 'estab_verde_pct', 5), amarillo: pNum(p, 'estab_amarillo_pct', 10) })
    if (puede('finanzas') || puede('personal')) setCh(await costoHoraLaboral(f.desde, f.hasta))
  }, [f.desde, f.hasta, puede])
  useEffect(() => { cargar() }, [cargar])

  const lista = regs.filter(r => (!f.producto || r.producto_id === f.producto) && (!f.maquina || r.maquinas.includes(f.maquina)))
  const productos = useMemo(() => [...new Map(regs.map(r => [r.producto_id, r.producto])).entries()], [regs])
  // Referencia por producto: lo esperado por receta o el promedio histórico
  const ref = useMemo(() => {
    const m = new Map<string, { uParada: number | null; uHP: number | null; kgHora: number | null; merma: number | null }>()
    for (const [pid] of productos) { const rs = regs.filter(r => r.producto_id === pid)
      m.set(pid, { uParada: rs[0]?.esperadoParada ?? promedio(rs.map(r => r.uParada)), uHP: promedio(rs.map(r => r.uHoraPersona)), kgHora: promedio(rs.map(r => r.kgHora)), merma: promedio(rs.map(r => r.mermaPct)) }) }
    return m
  }, [regs, productos])
  const semFila = (r: RegMetrica) => {
    const x = ref.get(r.producto_id)!
    const s = [semaforo(r.uParada, x.uParada, par.verde, par.amarillo), semaforo(r.uHoraPersona, x.uHP, par.verde, par.amarillo), semaforoPuntos(r.mermaPct, x.merma ?? 0, par.verde / 2, par.amarillo / 2),
      r.consumoPct != null ? semaforoPuntos(r.consumoPct, 0, par.verde, par.amarillo) : 'sin' as const]
    return s.includes('rojo') ? 'rojo' : s.includes('amarillo') ? 'amarillo' : s.every(z => z === 'sin') ? 'sin' : 'verde'
  }
  const resumen = productos.map(([pid, nombre]) => {
    const rs = lista.filter(r => r.producto_id === pid); if (!rs.length) return null
    const u = promedio(rs.map(r => r.uParada)), sd = desviacion(rs.map(r => r.uParada))
    const plan = rs.filter(r => r.plan); const cumpl = plan.length ? plan.reduce((a, r) => a + r.unidades, 0) / plan.reduce((a, r) => a + (r.plan || 0), 0) * 100 : null
    return { pid, nombre, n: rs.length, u, cv: u && sd != null ? sd / u * 100 : null, esp: ref.get(pid)?.uParada ?? null, uHP: promedio(rs.map(r => r.uHoraPersona)), kgHora: promedio(rs.map(r => r.kgHora)),
      merma: promedio(rs.map(r => r.mermaPct)), consumo: promedio(rs.map(r => r.consumoPct)), cumpl, unidades: rs.reduce((a, r) => a + r.unidades, 0), paradas: rs.reduce((a, r) => a + r.paradas, 0),
      kg: rs.reduce((a, r) => a + (r.kg || 0), 0), horasP: rs.reduce((a, r) => a + (r.horas ? r.horas * r.personas : 0), 0) }
  }).filter((x): x is NonNullable<typeof x> => x != null)
  const tot = { u: lista.reduce((a, r) => a + r.unidades, 0), kg: lista.reduce((a, r) => a + (r.kg || 0), 0), p: lista.reduce((a, r) => a + r.paradas, 0), hp: lista.reduce((a, r) => a + (r.horas ? r.horas * r.personas : 0), 0) }
  const rojos = lista.filter(r => semFila(r) === 'rojo').length
  const maqSel = maqs.find(m => m.id === f.maquina) || maqs.find(m => /dosific/i.test(m.nombre))
  const imp = maqSel ? antesDespues(regs.filter(r => !f.producto || r.producto_id === f.producto), maqSel, ch.valor) : null

  return (
    <>
      <div className="encabezado"><h1>Estabilidad y productividad</h1></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="tarjeta filtros">
        <Campo label="Desde"><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></Campo>
        <Campo label="Hasta"><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></Campo>
        <select aria-label="Producto" value={f.producto} onChange={e => setF({ ...f, producto: e.target.value })}><option value="">Todos los productos</option>{productos.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        <select aria-label="Máquina" value={f.maquina} onChange={e => setF({ ...f, maquina: e.target.value })}><option value="">Todas las máquinas</option>{maqs.map(m => <option key={m.id} value={m.id}>Con {m.nombre}</option>)}</select>
      </div>
      <div className="kpis">
        <div className="kpi"><b>{cant(tot.u, 0)}</b><span>unidades buenas · {cant(tot.p, 2)} paradas</span></div>
        <div className="kpi"><b>{cant(tot.kg, 1)}</b><span>kg producidos</span></div>
        <div className="kpi"><b>{tot.hp ? cant(tot.u / tot.hp, 1) : '—'}</b><span>unidades por hora-persona</span></div>
        <div className={`kpi ${rojos ? 'alerta' : ''}`}><b>{rojos}</b><span>jornadas con desviación</span></div>
        {ch.valor != null && <div className="kpi"><b style={{ fontSize: 22 }}>{dinero(r2(ch.valor))}</b><span>costo de la hora de trabajo{tot.u && tot.hp ? ` · ${dinero(Math.round(ch.valor * tot.hp / tot.u * 10000) / 10000)} por unidad · ${dinero(r2(ch.valor * tot.hp / tot.p))} por parada${tot.kg ? ` · ${dinero(r2(ch.valor * tot.hp / tot.kg))} por kg` : ''}` : ''}</span></div>}
      </div>
      <section className="tarjeta tabla-env"><h2>Por producto</h2>
        {resumen.length ? <table className="tabla apilable"><thead><tr><th>Producto</th><th className="n">Jornadas</th><th className="n">Unid./parada</th><th className="n">Esperado</th><th className="n">Variación</th><th className="n">Unid./h-persona</th><th className="n">Kg/h</th><th className="n">Merma</th><th className="n">Consumo vs receta</th><th className="n">Cumplimiento plan</th><th>Estado</th></tr></thead><tbody>
          {resumen.map(s => { const sem = semaforo(s.u, s.esp, par.verde, par.amarillo)
            return <tr key={s.pid}><td data-l="Producto"><b>{s.nombre}</b></td><td data-l="Jornadas" className="n">{s.n}</td><td data-l="Unid./parada" className="n">{s.u != null ? cant(s.u, 1) : '—'}</td>
              <td data-l="Esperado" className="n">{s.esp != null ? cant(s.esp, 0) : '—'}</td><td data-l="Variación (CV)" className="n">{s.cv != null ? `${cant(s.cv, 1)} %` : '—'}</td>
              <td data-l="Unid./h-persona" className="n">{s.uHP != null ? cant(s.uHP, 1) : '—'}</td><td data-l="Kg/h" className="n">{s.kgHora != null ? cant(s.kgHora, 2) : '—'}</td>
              <td data-l="Merma" className="n">{s.merma != null ? `${cant(s.merma, 1)} %` : '—'}</td><td data-l="Consumo vs receta" className="n">{s.consumo != null ? `${s.consumo >= 0 ? '+' : ''}${cant(s.consumo, 1)} %` : '—'}</td>
              <td data-l="Cumplimiento" className="n">{s.cumpl != null ? `${cant(s.cumpl, 0)} %` : '—'}</td><td data-l="Estado"><span className={`estado ${SEM_CLASE[sem]}`}>{SEM_TXT[sem]}</span></td></tr> })}
        </tbody></table> : <Vacio>No hay producciones aprobadas en este período.</Vacio>}
        <p className="nota">Verde: dentro de ±{par.verde} % de lo esperado (receta o promedio histórico). Amarillo: hasta {par.amarillo} %. Rojo: más. «Variación» mide qué tan parejas son las jornadas (menos es más estable). Los rangos se cambian en Configuración → Parámetros.</p>
      </section>
      {imp && maqSel && <section className="tarjeta"><h2>Antes y después: {maqSel.nombre}</h2>
        {imp.suficiente ? <p>Unidades por hora-persona: <b>{cant(imp.a.uHP ?? 0, 1)} → {cant(imp.d.uHP ?? 0, 1)}</b>{imp.a.uHP && imp.d.uHP ? ` (${imp.d.uHP >= imp.a.uHP ? '+' : ''}${Math.round((imp.d.uHP / imp.a.uHP - 1) * 100)} %)` : ''} · unidades por parada {cant(imp.a.uParada ?? 0, 1)} → {cant(imp.d.uParada ?? 0, 1)} · merma {cant(imp.a.merma ?? 0, 1)} % → {cant(imp.d.merma ?? 0, 1)} %.
          {imp.recuperacionMeses != null && <> La inversión se recupera en unos <b>{cant(imp.recuperacionMeses, 1)} meses</b>.</>}</p>
          : <p className="nota">Datos insuficientes: {imp.a.n} producciones antes y {imp.d.n} después del {fecha(maqSel.fecha_adquisicion)} (hacen falta 3 y 3, con horas de inicio y fin).</p>}
      </section>}
      <section className="tarjeta tabla-env"><h2>Jornadas</h2>
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Producto</th><th className="n">Paradas</th><th className="n">Unid./parada</th><th className="n">Unid./h-persona</th><th className="n">Merma</th><th className="n">Consumo</th><th>Estado</th><th></th></tr></thead><tbody>
          {[...lista].reverse().map(r => { const s = semFila(r)
            return <tr key={r.id}><td data-l="Fecha" className="nw">{fecha(r.fecha)}</td><td data-l="Producto">{r.producto}<div className="detalle">{[r.lote && `Lote ${r.lote}`, r.horas && `${cant(r.horas, 1)} h × ${r.personas}`, r.maquinas.map(id => maqs.find(m => m.id === id)?.nombre).filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</div></td>
              <td data-l="Paradas" className="n">{cant(r.paradas, 2)}</td><td data-l="Unid./parada" className="n">{cant(r.uParada, 1)}</td><td data-l="Unid./h-persona" className="n">{r.uHoraPersona != null ? cant(r.uHoraPersona, 1) : '—'}</td>
              <td data-l="Merma" className="n">{cant(r.mermaPct, 1)} %</td><td data-l="Consumo" className="n">{r.consumoPct != null ? `${r.consumoPct >= 0 ? '+' : ''}${cant(r.consumoPct, 1)} %` : '—'}</td>
              <td data-l="Estado"><span className={`estado ${SEM_CLASE[s]}`}>{SEM_TXT[s]}</span></td>
              <td>{s !== 'verde' && s !== 'sin' && (puede('calidad', true) || puede('produccion', true)) && <button className="btn-claro chico" onClick={() => setDesv(r)}>Registrar causa</button>}</td></tr> })}
        </tbody></table> : <Vacio>Sin jornadas en el período.</Vacio>}
      </section>
      <Modal titulo="Causa de la desviación" abierto={!!desv} cerrar={() => setDesv(null)} ancho={520}>
        {desv && <FormDesviacion r={desv} listo={m => { setDesv(null); setMsg(m) }} />}
      </Modal>
    </>
  )
}

function FormDesviacion({ r, listo }: { r: RegMetrica; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.from('acciones_correctivas').insert({ origen: 'estabilidad', referencia: `Producción ${fecha(r.fecha)}`, producto_id: r.producto_id, lote: r.lote,
      descripcion: `Desviación: ${cant(r.uParada, 1)} unid./parada${r.esperadoParada ? ` (esperado ${r.esperadoParada})` : ''}, merma ${cant(r.mermaPct, 1)} %`, causa: txt(fd.get('causa')), accion: txt(fd.get('accion')),
      responsable: txt(fd.get('resp')), fecha_limite: txt(fd.get('limite')) })
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Causa y acción registradas en Calidad → Acciones correctivas.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p>{r.producto} · {fecha(r.fecha)}</p>
      <Campo label="¿Qué pasó? (causa)"><input name="causa" required /></Campo>
      <Campo label="Qué se va a hacer"><input name="accion" /></Campo>
      <div className="grid2 compacto"><Campo label="Responsable"><input name="resp" /></Campo><Campo label="Hasta"><input type="date" name="limite" /></Campo></div>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}
