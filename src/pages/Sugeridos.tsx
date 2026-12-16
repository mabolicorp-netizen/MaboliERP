import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { Aviso, Vacio } from '../components/ui'
import { sumarDias } from './Materiales'

type Fila = { id: string; fecha: string; sucursal_id: string; pedido_id: string | null; visita_items: { sugerido: number | null; aprobado: number | null }[] }
type Suc = { id: string; nombre: string; cadena_nombre: string; proximo_perchado: string | null }

export default function Sugeridos() {
  const [filas, setFilas] = useState<Fila[]>([])
  const [sucs, setSucs] = useState<Suc[]>([])
  const [ver, setVer] = useState<'pendientes' | 'todos'>('pendientes')
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      supabase.from('visitas').select('id,fecha,sucursal_id,pedido_id,visita_items(sugerido,aprobado)').eq('estado', 'finalizada').gte('fecha', sumarDias(hoy(), -60)).order('fecha', { ascending: false }),
      supabase.from('v_sucursales').select('id,nombre,cadena_nombre,proximo_perchado').eq('activo', true)
    ]).then(([a, b]) => { if (a.error) setError(errorTexto(a.error)); setFilas((a.data || []) as Fila[]); setSucs((b.data || []) as Suc[]) })
  }, [])
  const total = (f: Fila) => f.visita_items.reduce((a, i) => a + (i.aprobado ?? i.sugerido ?? 0), 0)
  const lista = filas.filter(f => ver === 'todos' || (!f.pedido_id && total(f) > 0))
  const suc = (id: string) => sucs.find(s => s.id === id)
  const H = hoy()
  const porVisitar = sucs.filter(s => !s.proximo_perchado || s.proximo_perchado <= H)
  return (
    <>
      <div className="encabezado"><h1>Sugeridos de reposición</h1><div className="fila"><Link className="btn-claro" to="/visitas">Ir a visitas</Link><Link className="btn" to="/sugeridos/formulario">Llenar sugerido</Link></div></div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {porVisitar.length > 0 && <Aviso>Hay {porVisitar.length} sucursal(es) que necesitan visita para calcular su sugerido: {porVisitar.slice(0, 6).map(s => s.nombre).join(', ')}{porVisitar.length > 6 ? '…' : ''}.</Aviso>}
      <div className="pestanas">
        <button className={ver === 'pendientes' ? 'sel' : ''} onClick={() => setVer('pendientes')}>Sin pedido</button>
        <button className={ver === 'todos' ? 'sel' : ''} onClick={() => setVer('todos')}>Últimos 60 días</button>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Visita</th><th>Sucursal</th><th className="n">Unidades</th><th>Pedido</th><th></th></tr></thead><tbody>
          {lista.map(f => <tr key={f.id}><td data-l="Visita" className="nw">{fecha(f.fecha)}</td>
            <td data-l="Sucursal"><b>{suc(f.sucursal_id)?.nombre || '—'}</b><div className="detalle">{suc(f.sucursal_id)?.cadena_nombre}</div></td>
            <td data-l="Unidades" className="n">{total(f)}</td>
            <td data-l="Pedido">{f.pedido_id ? <span className="estado ok">Creado</span> : <span className="estado aviso">Pendiente</span>}</td>
            <td><Link className="btn-claro chico" to={`/visitas?v=${f.id}`}>{f.pedido_id ? 'Ver' : 'Revisar y aprobar'}</Link></td></tr>)}
        </tbody></table> : <Vacio>{ver === 'pendientes' ? 'No hay sugeridos esperando. Se crean al finalizar una visita.' : 'No hay visitas finalizadas en 60 días.'}</Vacio>}
      </div>
      <p className="nota">Un sugerido no reserva inventario. Al convertirlo en pedido, entra a la planificación de producción.</p>
    </>
  )
}
