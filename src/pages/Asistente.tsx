import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { errorTexto } from '../lib/supabase'
import { PREGUNTAS, entender, type Pregunta, type Respuesta } from '../lib/asistente'
import { Aviso } from '../components/ui'

type Turno = { pregunta: string; r?: Respuesta; error?: string; noEntendi?: boolean }

export default function Asistente() {
  const { puede } = useAuth()
  const disponibles = PREGUNTAS.filter(p => puede(p.modulo))
  const [turnos, setTurnos] = useState<Turno[]>([])
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)

  async function responder(p: Pregunta | null, escrito: string) {
    if (!p) { setTurnos(t => [{ pregunta: escrito, noEntendi: true }, ...t]); return }
    setOcupado(true)
    try { const r = await p.fn(); setTurnos(t => [{ pregunta: escrito || p.texto, r }, ...t]) }
    catch (e) { setTurnos(t => [{ pregunta: escrito || p.texto, error: errorTexto(e) }, ...t]) }
    finally { setOcupado(false) }
  }
  const enviar = (e: FormEvent) => { e.preventDefault(); const q = texto.trim(); if (!q) return; setTexto(''); responder(entender(q, disponibles), q) }

  return (
    <>
      <h1>Asistente inteligente</h1>
      <div className="tarjeta">
        <p style={{ marginTop: 0 }}>Respondo sólo con la información registrada en Maboli ERP, te muestro los cálculos y te digo cuando faltan datos. No hago pagos, pedidos ni cambios: eso lo decides tú.</p>
        <div className="preguntas">{disponibles.map(p => <button key={p.id} className="btn-claro" disabled={ocupado} onClick={() => responder(p, '')}>{p.texto}</button>)}</div>
        <form onSubmit={enviar} className="filtros" style={{ gridTemplateColumns: '1fr auto', marginTop: 12 }}>
          <input value={texto} onChange={e => setTexto(e.target.value)} placeholder="O escribe tu pregunta, por ejemplo: ¿me alcanza para los sueldos?" aria-label="Pregunta" />
          <button className="btn" disabled={ocupado}>{ocupado ? 'Calculando…' : 'Preguntar'}</button>
        </form>
      </div>
      {turnos.map((t, i) => (
        <div className="tarjeta respuesta" key={turnos.length - i}>
          <p className="pregunta-usuario">{t.pregunta}</p>
          {t.noEntendi && <Aviso>No encontré esa pregunta entre las que puedo calcular con tus datos. Elige una de las preguntas de arriba.</Aviso>}
          {t.error && <Aviso tipo="error">{t.error}</Aviso>}
          {t.r && <>
            <h2>{t.r.titulo}</h2>
            <p className="resumen">{t.r.resumen}</p>
            <p className="suave" style={{ fontSize: 13 }}>Período: {t.r.periodo}</p>
            {t.r.tabla && <div className="tabla-env"><table className="tabla"><thead><tr>{t.r.tabla.cab.map(c => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{t.r.tabla.filas.map((f, j) => <tr key={j}>{f.map((v, k) => <td key={k} className={typeof v === 'number' ? 'n' : ''}>{v}</td>)}</tr>)}</tbody></table></div>}
            {t.r.faltantes.length > 0 && <div className="aviso error"><b>Información insuficiente:</b><ul>{t.r.faltantes.map(f => <li key={f}>{f}</li>)}</ul></div>}
            <details><summary>Cómo lo calculé</summary><ul>{t.r.pasos.map(p => <li key={p}>{p}</li>)}</ul><p className="suave">Datos usados: {t.r.fuentes.join(', ')}.</p></details>
            {t.r.ir && <p><Link to={t.r.ir.ruta}>{t.r.ir.texto} →</Link></p>}
          </>}
        </div>
      ))}
    </>
  )
}
