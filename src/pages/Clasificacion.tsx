import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, errorTexto } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso } from '../components/ui'

type Fila = { id: string; nombre: string; color?: string; activo: boolean }
const TABLAS = [
  { t: 'sabores', titulo: 'Sabores', ayuda: 'El color identifica al sabor en todo el sistema.' },
  { t: 'lineas', titulo: 'Líneas', ayuda: 'Ej. galletas de mantequilla, merengues clásicos.' },
  { t: 'categorias', titulo: 'Categorías', ayuda: 'Ej. galletas, merengues.' }
] as const

export default function Clasificacion() {
  return (
    <>
      <div className="encabezado"><h1>Sabores, líneas y categorías</h1></div>
      <p className="nota">Agregar nuevas líneas, sabores o categorías no cambia la estructura del sistema. Desactivar oculta la opción en productos nuevos sin borrar el historial.</p>
      <div className="grid3">{TABLAS.map(x => <Lista key={x.t} {...x} />)}</div>
    </>
  )
}

function Lista({ t, titulo, ayuda }: { t: string; titulo: string; ayuda: string }) {
  const { puede } = useAuth()
  const editar = puede('catalogo', true)
  const [filas, setFilas] = useState<Fila[]>([])
  const [msg, setMsg] = useState('')
  const cargar = useCallback(() => supabase.from(t).select('*').order('nombre').then(({ data, error }) => {
    if (error) setMsg(errorTexto(error)); else setFilas(data as Fila[])
  }), [t])
  useEffect(() => { cargar() }, [cargar])

  async function agregar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, d = new FormData(form)
    const fila: Record<string, unknown> = { nombre: String(d.get('nombre')).trim() }
    if (t === 'sabores') fila.color = String(d.get('color')).toUpperCase()
    const { error } = await supabase.from(t).insert(fila)
    if (error) setMsg(errorTexto(error)); else { setMsg(''); form.reset(); cargar() }
  }
  async function cambiar(id: string, cambio: Partial<Fila>) {
    const { error } = await supabase.from(t).update(cambio).eq('id', id)
    if (error) setMsg(errorTexto(error)); else cargar()
  }

  return (
    <section className="tarjeta">
      <h2>{titulo}</h2><p className="nota">{ayuda}</p>
      <ul className="lista">
        {filas.map(f => <li key={f.id} className={f.activo ? '' : 'apagado'}>
          {t === 'sabores' && <input type="color" value={f.color} disabled={!editar} aria-label={`Color de ${f.nombre}`}
            onChange={e => setFilas(fs => fs.map(x => x.id === f.id ? { ...x, color: e.target.value } : x))}
            onBlur={e => cambiar(f.id, { color: e.target.value.toUpperCase() })} />}
          <input defaultValue={f.nombre} disabled={!editar} aria-label="Nombre" onBlur={e => { const v = e.target.value.trim(); if (v && v !== f.nombre) cambiar(f.id, { nombre: v }) }} />
          {editar && <button className="btn-claro chico" onClick={() => cambiar(f.id, { activo: !f.activo })}>{f.activo ? 'Desactivar' : 'Activar'}</button>}
        </li>)}
        {!filas.length && <li className="nota">Sin registros.</li>}
      </ul>
      {editar && <form className="fila-form" onSubmit={agregar}>
        {t === 'sabores' && <input type="color" name="color" defaultValue="#E8D5C4" aria-label="Color" />}
        <input name="nombre" required placeholder={`Nuevo ${titulo.toLowerCase().replace(/s$/, '').replace(/e$/, '')}`} aria-label="Nombre" />
        <button className="btn">Agregar</button>
      </form>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
    </section>
  )
}
