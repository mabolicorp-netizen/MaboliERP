import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'

type Entrega = { id: string; numero: string; cadena_nombre: string; sucursal_nombre: string | null; fecha_entrega: string; estado: string }
type Perchado = { id: string; nombre: string; cadena_nombre: string; proximo_perchado: string }

export default function Inicio() {
  const { perfil, puede, esAdmin } = useAuth()
  const [n, setN] = useState({ productos: 0, sucursales: 0, pendientesUsuarios: 0, prueba: 0 })
  const [perchados, setPerchados] = useState<Perchado[]>([])
  const [f2, setF2] = useState({ pedidos: 0, faltantes: 0, entregas: [] as Entrega[], fabricar: 0, porVencer: 0, criticos: 0 })
  const [f3, setF3] = useState({ porAprobar: 0, hoyParadas: 0, ocPorRecibir: 0, ocAtrasadas: 0 })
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
    const RES = ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho']
    Promise.all([
      puede('pedidos') ? supabase.from('v_pedidos').select('id,numero,cadena_nombre,sucursal_nombre,fecha_entrega,estado').in('estado', RES).order('fecha_entrega') : Promise.resolve({ data: [] }),
      puede('pedidos') ? supabase.from('v_pedido_items_stock').select('pedido_id,faltante').gt('faltante', 0) : Promise.resolve({ data: [] }),
      puede('inventario') || puede('pedidos') ? supabase.from('v_stock_productos').select('a_fabricar,por_vencer').eq('estado', 'activo') : Promise.resolve({ data: [] }),
      puede('inventario') ? supabase.from('v_materiales').select('id', { count: 'exact', head: true }).eq('activo', true).eq('bajo_minimo', true) : Promise.resolve({ count: 0 })
    ]).then(([p, fa, st, cr]) => {
      const peds = (p.data || []) as Entrega[]
      const stock = (st.data || []) as { a_fabricar: number; por_vencer: number }[]
      setF2({
        pedidos: peds.length, faltantes: new Set((fa.data || []).map((r: { pedido_id: string }) => r.pedido_id)).size, entregas: peds.slice(0, 8),
        fabricar: stock.reduce((a, r) => a + r.a_fabricar, 0), porVencer: stock.reduce((a, r) => a + r.por_vencer, 0), criticos: ('count' in cr ? cr.count : 0) || 0
      })
    })
    Promise.all([
      puede('produccion') || puede('inventario') ? supabase.from('produccion_registros').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente') : Promise.resolve({ count: 0 }),
      puede('produccion') || puede('inventario') ? supabase.from('produccion_ordenes').select('paradas').eq('fecha', H).in('estado', ['planificada', 'aprobada', 'en_proceso']) : Promise.resolve({ data: [] }),
      puede('compras') ? supabase.from('ordenes_compra').select('fecha_esperada').in('estado', ['enviada', 'parcial']) : Promise.resolve({ data: [] })
    ]).then(([a, b, c]) => {
      const oc = ('data' in c ? c.data || [] : []) as { fecha_esperada: string | null }[]
      setF3({ porAprobar: ('count' in a ? a.count : 0) || 0, hoyParadas: (('data' in b ? b.data : []) as { paradas: number }[] || []).reduce((s, o) => s + Number(o.paradas), 0),
        ocPorRecibir: oc.length, ocAtrasadas: oc.filter(o => o.fecha_esperada && o.fecha_esperada < H).length })
    })
  }, [puede, esAdmin, H])

  return (
    <>
      <div className="encabezado"><h1>Hola, {perfil?.nombre}</h1><span className="nota">{fecha(H)}</span></div>
      <div className="kpis">
        {puede('catalogo') && <Link to="/catalogo" className="kpi"><b>{n.productos}</b><span>productos activos</span></Link>}
        {puede('clientes') && <Link to="/clientes" className="kpi"><b>{n.sucursales}</b><span>sucursales activas</span></Link>}
        {puede('clientes') && <Link to="/clientes" className={`kpi ${perchados.length ? 'alerta' : ''}`}><b>{perchados.length}</b><span>perchados pendientes</span></Link>}
        {puede('pedidos') && <Link to="/pedidos" className="kpi"><b>{f2.pedidos}</b><span>pedidos por despachar</span></Link>}
        {puede('pedidos') && <Link to="/pedidos" className={`kpi ${f2.faltantes ? 'alerta' : ''}`}><b>{f2.faltantes}</b><span>pedidos sin stock suficiente</span></Link>}
        {(puede('inventario') || puede('pedidos')) && <Link to="/inventario/terminados" className={`kpi ${f2.fabricar ? 'alerta' : ''}`}><b>{f2.fabricar}</b><span>unidades por fabricar</span></Link>}
        {(puede('inventario') || puede('pedidos')) && <Link to="/inventario/terminados" className={`kpi ${f2.porVencer ? 'alerta' : ''}`}><b>{f2.porVencer}</b><span>unidades próximas a vencer</span></Link>}
        {puede('inventario') && <Link to="/inventario/materias" className={`kpi ${f2.criticos ? 'alerta' : ''}`}><b>{f2.criticos}</b><span>materiales bajo el mínimo</span></Link>}
        {(puede('produccion') || puede('inventario')) && <Link to="/produccion/registro" className="kpi"><b>{f3.hoyParadas}</b><span>paradas programadas hoy</span></Link>}
        {(puede('produccion') || puede('inventario')) && <Link to="/produccion/registro" className={`kpi ${f3.porAprobar ? 'alerta' : ''}`}><b>{f3.porAprobar}</b><span>registros de producción por aprobar</span></Link>}
        {puede('compras') && <Link to="/compras/recepcion" className={`kpi ${f3.ocAtrasadas ? 'alerta' : ''}`}><b>{f3.ocPorRecibir}</b><span>compras por recibir{f3.ocAtrasadas ? ` (${f3.ocAtrasadas} atrasadas)` : ''}</span></Link>}
        {esAdmin && <Link to="/config/usuarios" className={`kpi ${n.pendientesUsuarios ? 'alerta' : ''}`}><b>{n.pendientesUsuarios}</b><span>usuarios por aprobar</span></Link>}
      </div>
      {n.prueba > 0 && <p className="nota">Hay {n.prueba} productos marcados como PRUEBA.</p>}
      {f2.entregas.length > 0 && <section className="tarjeta"><h2>Próximas entregas</h2><ul className="lista">
        {f2.entregas.map(e => <li key={e.id}><span className={`nw ${e.fecha_entrega < H ? 'alerta' : ''}`}>{fecha(e.fecha_entrega)}</span><span><b>{e.numero}</b> · {e.cadena_nombre}{e.sucursal_nombre ? ` · ${e.sucursal_nombre}` : ''}</span></li>)}
      </ul><Link to="/pedidos">Ver todos los pedidos</Link></section>}
      {perchados.length > 0 && <section className="tarjeta"><h2>Perchados pendientes</h2><ul className="lista">
        {perchados.map(p => <li key={p.id}><span className="nw">{fecha(p.proximo_perchado)}</span><span><b>{p.nombre}</b> · {p.cadena_nombre}</span></li>)}
      </ul></section>}
      <section className="tarjeta texto">
        <h2>Lo que viene</h2>
        <p>Las ventas, cobros, utilidad y devoluciones aparecen aquí a medida que se activan sus módulos (fases 4 a 7). Cada indicador llevará a su módulo.</p>
      </section>
    </>
  )
}
