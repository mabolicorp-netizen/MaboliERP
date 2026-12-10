import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'

type Perchado = { id: string; nombre: string; cadena_nombre: string; proximo_perchado: string }

export default function Inicio() {
  const { perfil, puede, esAdmin } = useAuth()
  const [n, setN] = useState({ productos: 0, sucursales: 0, pendientesUsuarios: 0, prueba: 0 })
  const [perchados, setPerchados] = useState<Perchado[]>([])
  const H = hoy()

  useEffect(() => {
    const cuenta = (t: string, f?: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      let q = supabase.from(t).select('*', { count: 'exact', head: true }); if (f) q = f(q); return q.then(r => r.count || 0)
    }
    Promise.all([
      puede('catalogo') ? cuenta('productos', q => q.eq('estado', 'activo')) : 0,
      puede('clientes') ? cuenta('sucursales', q => q.eq('activo', true)) : 0,
      esAdmin ? cuenta('perfiles', q => q.eq('rol', 'sin_rol')) : 0,
      puede('catalogo') ? cuenta('productos', q => q.eq('es_prueba', true)) : 0
    ]).then(([productos, sucursales, pendientesUsuarios, prueba]) => setN({ productos, sucursales, pendientesUsuarios, prueba }))
    if (puede('clientes')) supabase.from('v_sucursales').select('id,nombre,cadena_nombre,proximo_perchado').eq('activo', true)
      .not('proximo_perchado', 'is', null).lte('proximo_perchado', H).order('proximo_perchado').limit(10)
      .then(({ data }) => setPerchados((data || []) as Perchado[]))
  }, [puede, esAdmin, H])

  return (
    <>
      <div className="encabezado"><h1>Hola, {perfil?.nombre}</h1><span className="nota">{fecha(H)}</span></div>
      <div className="kpis">
        {puede('catalogo') && <Link to="/catalogo" className="kpi"><b>{n.productos}</b><span>productos activos</span></Link>}
        {puede('clientes') && <Link to="/clientes" className="kpi"><b>{n.sucursales}</b><span>sucursales activas</span></Link>}
        {puede('clientes') && <Link to="/clientes" className={`kpi ${perchados.length ? 'alerta' : ''}`}><b>{perchados.length}</b><span>perchados pendientes</span></Link>}
        {esAdmin && <Link to="/config/usuarios" className={`kpi ${n.pendientesUsuarios ? 'alerta' : ''}`}><b>{n.pendientesUsuarios}</b><span>usuarios por aprobar</span></Link>}
      </div>
      {n.prueba > 0 && <p className="nota">Hay {n.prueba} productos marcados como PRUEBA.</p>}
      {perchados.length > 0 && <section className="tarjeta"><h2>Perchados pendientes</h2><ul className="lista">
        {perchados.map(p => <li key={p.id}><span className="nw">{fecha(p.proximo_perchado)}</span><span><b>{p.nombre}</b> · {p.cadena_nombre}</span></li>)}
      </ul></section>}
      <section className="tarjeta texto">
        <h2>Lo que viene</h2>
        <p>Las ventas, cobros, utilidad, producción, inventarios, entregas, devoluciones y horas del personal aparecen aquí a medida que se activan sus módulos (fases 2 a 7). Cada indicador llevará a su módulo.</p>
      </section>
    </>
  )
}
