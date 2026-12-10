import { useCallback, useEffect, useState } from 'react'
import { supabase, errorTexto, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso } from './ui'
import { hora, horas } from '../lib/produccion'
import { ejecutar } from '../lib/offline'

type Marca = { id: number; tipo: string; momento: string }
const NOMBRE: Record<string, string> = { entrada: 'Entrada', inicio_descanso: 'Inicio de descanso', fin_descanso: 'Fin de descanso', salida: 'Salida' }

/** Tarjeta para marcar entrada, descanso y salida desde el celular (con la hora del servidor) */
export default function MiJornada() {
  const { perfil } = useAuth()
  const [trab, setTrab] = useState<{ id: string; nombre: string; horas_mes_ref: number } | null | undefined>(undefined)
  const [marcas, setMarcas] = useState<Marca[]>([])
  const [mes, setMes] = useState(0)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    if (!perfil) return
    const CL = `maboli-trabajador-${perfil.id}`
    const { data: t0, error } = await supabase.from('trabajadores').select('id,nombre,horas_mes_ref').eq('perfil_id', perfil.id).eq('activo', true).maybeSingle()
    const t = error ? JSON.parse(localStorage.getItem(CL) || 'null') as typeof t0 : t0
    if (!error) { if (t0) localStorage.setItem(CL, JSON.stringify(t0)); else localStorage.removeItem(CL) }
    setTrab(t || null)
    if (!t || error) return
    const H = hoy()
    const [m, j] = await Promise.all([
      supabase.from('marcaciones').select('id,tipo,momento').eq('trabajador_id', t.id).gte('momento', `${H}T00:00:00-05:00`).order('momento'),
      supabase.from('v_jornadas').select('minutos').eq('trabajador_id', t.id).gte('fecha', H.slice(0, 8) + '01').lte('fecha', H)
    ])
    setMarcas((m.data || []) as Marca[])
    setMes((j.data || []).reduce((a, r) => a + Number(r.minutos), 0))
  }, [perfil])
  useEffect(() => { cargar() }, [cargar])

  if (trab === undefined || trab === null) return null
  const ult = marcas.at(-1)?.tipo
  const opciones = !ult || ult === 'salida' ? ['entrada'] : ult === 'inicio_descanso' ? ['fin_descanso'] : ['inicio_descanso', 'salida']

  async function marcar(tipo: string) {
    setOcupado(true); setMsg(null)
    const momento = new Date().toISOString(), id = crypto.randomUUID()
    try {
      const r = await ejecutar(`${NOMBRE[tipo]} ${hora(momento)}`, [{ t: 'rpc', fn: 'marcar', args: { p_tipo: tipo, p_momento: momento, p_id: id } }])
      if (r === 'en_cola') { setMarcas(m => [...m, { id: id as unknown as Marca['id'], tipo, momento } as Marca]); setMsg({ t: 'ok', m: `${NOMBRE[tipo]} guardada sin conexión (${hora(momento)}). Se enviará sola al volver el internet.` }) }
      else { setMsg({ t: 'ok', m: `${NOMBRE[tipo]} registrada.` }); cargar() }
    } catch (e) { setMsg({ t: 'error', m: errorTexto(e) }) }
    setOcupado(false)
  }
  const pct = Math.round(mes / 60 / Number(trab.horas_mes_ref) * 100)
  return (
    <section className="tarjeta jornada">
      <h2>Mi jornada de hoy</h2>
      <div className="fila marcas">
        {marcas.length ? marcas.map(m => <span key={m.id} className="chip">{NOMBRE[m.tipo]} {hora(m.momento)}</span>) : <span className="nota">Aún no marcas hoy.</span>}
      </div>
      <div className="fila">
        {opciones.map(o => <button key={o} className={o === 'entrada' || o === 'fin_descanso' ? 'btn grande' : 'btn-claro grande'} disabled={ocupado} onClick={() => marcar(o)}>Marcar {NOMBRE[o].toLowerCase()}</button>)}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <p className="nota">Este mes llevas <b>{horas(mes)}</b> de {Number(trab.horas_mes_ref)} h ({pct} %). La hora la pone el sistema (sin internet se guarda la hora del celular y se revisa).</p>
    </section>
  )
}
