import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Vacio } from '../components/ui'

type Param = { clave: string; valor: unknown; descripcion: string | null }
type Feriado = { id: string; fecha: string; nombre: string; ambito: 'nacional' | 'local' }

export default function Parametros() {
  const { puede } = useAuth()
  const editar = puede('configuracion', true)
  const [params, setParams] = useState<Param[]>([])
  const [feriados, setFeriados] = useState<Feriado[]>([])
  const [anio, setAnio] = useState(new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0))
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)

  const cargar = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('parametros').select('clave,valor,descripcion').order('clave'),
      supabase.from('feriados').select('*').gte('fecha', `${anio}-01-01`).lte('fecha', `${anio}-12-31`).order('fecha')
    ])
    if (a.error || b.error) { setMsg({ t: 'error', m: errorTexto(a.error || b.error) }); return }
    setParams(a.data as Param[]); setFeriados(b.data as Feriado[])
  }, [anio])
  useEffect(() => { cargar() }, [cargar])

  async function guardarParam(clave: string, texto: string) {
    let valor: unknown
    try { valor = JSON.parse(texto) } catch { valor = texto }
    const { error } = await supabase.from('parametros').update({ valor }).eq('clave', clave)
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: 'Parámetro guardado.' })
  }
  async function agregarFeriado(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, d = new FormData(form)
    const { error } = await supabase.from('feriados').insert({ fecha: d.get('fecha'), nombre: String(d.get('nombre')).trim(), ambito: d.get('ambito') })
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { form.reset(); cargar() }
  }
  async function quitar(id: string) {
    const { error } = await supabase.from('feriados').delete().eq('id', id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else cargar()
  }
  const mostrar = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

  return (
    <>
      <div className="encabezado"><h1>Parámetros y feriados</h1></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="grid2 ancho">
        <section className="tarjeta">
          <h2>Parámetros de la empresa</h2>
          <p className="nota">Listas entre corchetes, por ejemplo días de producción [1,2,3] = lunes a miércoles.</p>
          {params.map(p => (
            <label key={p.clave} className="campo">
              <span>{p.descripcion || p.clave}</span>
              <input defaultValue={mostrar(p.valor)} disabled={!editar} onBlur={e => { if (e.target.value !== mostrar(p.valor)) guardarParam(p.clave, e.target.value) }} />
            </label>
          ))}
        </section>
        <section className="tarjeta">
          <div className="encabezado"><h2>Feriados {anio}</h2>
            <div className="fila"><button className="btn-claro chico" onClick={() => setAnio(anio - 1)} aria-label="Año anterior">‹</button><button className="btn-claro chico" onClick={() => setAnio(anio + 1)} aria-label="Año siguiente">›</button></div>
          </div>
          <p className="nota">Carga los feriados nacionales del decreto oficial de cada año y los locales de Azogues. La planificación de producción los salta.</p>
          {feriados.length ? <ul className="lista">{feriados.map(f => <li key={f.id}>
            <span className="nw">{fecha(f.fecha)}</span><span>{f.nombre}</span><em className="chip">{f.ambito === 'local' ? 'Azogues' : 'Nacional'}</em>
            {editar && <button className="btn-claro chico" onClick={() => quitar(f.id)}>Quitar</button>}
          </li>)}</ul> : <Vacio>Sin feriados cargados para {anio}.</Vacio>}
          {editar && <form className="fila-form" onSubmit={agregarFeriado}>
            <input type="date" name="fecha" required aria-label="Fecha" />
            <input name="nombre" required placeholder="Nombre del feriado" aria-label="Nombre" />
            <select name="ambito" aria-label="Ámbito"><option value="nacional">Nacional</option><option value="local">Azogues</option></select>
            <button className="btn">Agregar</button>
          </form>}
        </section>
      </div>
    </>
  )
}
