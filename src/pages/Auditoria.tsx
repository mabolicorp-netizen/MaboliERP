import { useEffect, useState } from 'react'
import { supabase, errorTexto } from '../lib/supabase'
import { Aviso, Vacio } from '../components/ui'

type Fila = { id: number; tabla: string; registro_id: string | null; accion: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> | null; usuario: string | null; fecha: string }

const ACC: Record<string, string> = { INSERT: 'Creó', UPDATE: 'Cambió', DELETE: 'Eliminó' }

export default function Auditoria() {
  const [filas, setFilas] = useState<Fila[]>([])
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const [tabla, setTabla] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let q = supabase.from('auditoria').select('*').order('fecha', { ascending: false }).limit(200)
    if (tabla) q = q.eq('tabla', tabla)
    q.then(({ data, error }) => { if (error) setError(errorTexto(error)); else setFilas(data as Fila[]) })
  }, [tabla])
  useEffect(() => {
    supabase.from('perfiles').select('id,nombre').then(({ data }) => setNombres(Object.fromEntries((data || []).map(p => [p.id, p.nombre]))))
  }, [])

  const cambios = (f: Fila) => {
    if (f.accion !== 'UPDATE' || !f.antes || !f.despues) return ''
    return Object.keys(f.despues).filter(k => k !== 'actualizado' && JSON.stringify(f.antes![k]) !== JSON.stringify(f.despues![k]))
      .map(k => `${k}: ${JSON.stringify(f.antes![k])} → ${JSON.stringify(f.despues![k])}`).join(' · ')
  }

  return (
    <>
      <div className="encabezado"><h1>Auditoría</h1>
        <select value={tabla} onChange={e => setTabla(e.target.value)} aria-label="Filtrar por tabla">
          <option value="">Todas las tablas</option>
          {['productos', 'producto_costos', 'producto_cliente', 'sabores', 'lineas', 'categorias', 'cadenas', 'sucursales', 'perfiles', 'rol_permisos', 'usuario_permisos', 'parametros', 'feriados'].map(t => <option key={t}>{t}</option>)}
        </select>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="tarjeta tabla-env">
        {filas.length ? <table className="tabla"><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Tabla</th><th>Detalle</th></tr></thead><tbody>
          {filas.map(f => <tr key={f.id}>
            <td className="nw">{new Date(f.fecha).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}</td>
            <td>{f.usuario ? nombres[f.usuario] || '—' : 'Sistema'}</td>
            <td>{ACC[f.accion] || f.accion}</td><td>{f.tabla}</td>
            <td className="detalle">{cambios(f) || String((f.despues || f.antes)?.nombre_comercial || (f.despues || f.antes)?.nombre || f.registro_id || '')}</td>
          </tr>)}
        </tbody></table> : <Vacio>Sin movimientos registrados.</Vacio>}
      </div>
    </>
  )
}
