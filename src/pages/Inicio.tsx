import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, fecha, hoy, dinero } from '../lib/supabase'
import { suma } from '../lib/finanzas'
import { sumarDias } from './Materiales'
import { useAuth } from '../lib/auth'
import { cargarAlertas, NIVEL_CLASE, NIVEL_TXT, type Alerta } from '../lib/alertas'

type Entrega = { id: string; numero: string; cadena_nombre: string; sucursal_nombre: string | null; fecha_entrega: string; estado: string }
type Perchado = { id: string; nombre: string; cadena_nombre: string; proximo_perchado: string }

export default function Inicio() {
  const { perfil, puede, esAdmin } = useAuth()
  const [n, setN] = useState({ productos: 0, sucursales: 0, pendientesUsuarios: 0, prueba: 0 })
  const [perchados, setPerchados] = useState<Perchado[]>([])
  const [f2, setF2] = useState({ pedidos: 0, faltantes: 0, entregas: [] as Entrega[], fabricar: 0, porVencer: 0, criticos: 0 })
  const [f3, setF3] = useState({ porAprobar: 0, hoyParadas: 0, ocPorRecibir: 0, ocAtrasadas: 0 })
  const [f5, setF5] = useState<{ ventas: number; cobrado: number; disponible: number; libre: number; porCobrar: number; vencido: number; porPagar: number; aprobar: number; cheques: number } | null>(null)
  const [f6, setF6] = useState({ docs: 0, mant: 0, acciones: 0, bloqueados: 0 })
  const [alertas, setAlertas] = useState<Alerta[] | null>(null)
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
    cargarAlertas(puede, esAdmin).then(setAlertas)
    Promise.all([
      puede('calidad') ? supabase.from('documentos_sanitarios').select('id', { count: 'exact', head: true }).eq('activo', true).lte('vencimiento', sumarDias(H, 60)) : Promise.resolve({ count: 0 }),
      puede('maquinaria') ? supabase.from('mantenimientos').select('id', { count: 'exact', head: true }).eq('estado', 'programado').lte('fecha_programada', sumarDias(H, 7)) : Promise.resolve({ count: 0 }),
      puede('calidad') ? supabase.from('acciones_correctivas').select('id', { count: 'exact', head: true }).neq('estado', 'cerrada') : Promise.resolve({ count: 0 }),
      puede('calidad') || puede('inventario') ? supabase.from('producto_lotes').select('id', { count: 'exact', head: true }).neq('estado', 'disponible').gt('saldo', 0) : Promise.resolve({ count: 0 })
    ]).then(([d, m, a, b]) => setF6({ docs: d.count || 0, mant: m.count || 0, acciones: a.count || 0, bloqueados: b.count || 0 }))
    if (puede('finanzas')) {
      const mes = H.slice(0, 8) + '01'
      Promise.all([
        supabase.from('facturas').select('subtotal').eq('anulada', false).gte('fecha_emision', mes),
        supabase.from('cobros').select('valor').eq('estado', 'acreditado').gte('fecha_acreditado', mes),
        supabase.from('v_saldos').select('saldo').eq('activo', true),
        supabase.from('v_fondos').select('reservado'),
        supabase.from('v_facturas').select('saldo,estado').in('estado', ['por_cobrar', 'parcial', 'vencida']),
        supabase.from('v_cuentas_pagar').select('saldo').in('estado', ['por_pagar', 'parcial', 'vencida']).lte('fecha_vencimiento', sumarDias(H, 7)),
        supabase.from('pagos').select('id', { count: 'exact', head: true }).eq('estado', 'por_aprobar'),
        supabase.from('cheques').select('valor').in('estado', ['recibido', 'depositado'])
      ]).then(([v, c, s, f, fa, cp, pg, ch]) => {
        const disponible = suma(s.data || [], x => x.saldo)
        const facs = (fa.data || []) as { saldo: number; estado: string }[]
        setF5({ ventas: suma(v.data || [], x => x.subtotal), cobrado: suma(c.data || [], x => x.valor), disponible, libre: disponible - suma(f.data || [], x => x.reservado),
          porCobrar: suma(facs, x => x.saldo), vencido: suma(facs.filter(x => x.estado === 'vencida'), x => x.saldo), porPagar: suma(cp.data || [], x => x.saldo),
          aprobar: pg.count || 0, cheques: suma(ch.data || [], x => x.valor) })
      })
    }
  }, [puede, esAdmin, H])

  return (
    <>
      <div className="encabezado"><h1>Hola, {perfil?.nombre}</h1><span className="nota">{fecha(H)}</span></div>
      {f5 && <div className="kpis">
        <Link to="/finanzas/cobrar" className="kpi"><b style={{ fontSize: 24 }}>{dinero(f5.ventas)}</b><span>ventas facturadas este mes (sin IVA)</span></Link>
        <Link to="/finanzas/cobrar" className="kpi"><b style={{ fontSize: 24 }}>{dinero(f5.cobrado)}</b><span>cobrado este mes</span></Link>
        <Link to="/finanzas/tesoreria" className={`kpi ${f5.libre < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(f5.disponible)}</b><span>dinero disponible · {dinero(Math.round(f5.libre * 100) / 100)} sin reservar</span></Link>
        <Link to="/finanzas/cheques" className="kpi"><b style={{ fontSize: 24 }}>{dinero(f5.cheques)}</b><span>en cheques sin acreditar</span></Link>
        <Link to="/finanzas/cobrar" className={`kpi ${f5.vencido ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(f5.porCobrar)}</b><span>por cobrar{f5.vencido ? ` · ${dinero(f5.vencido)} vencido` : ''}</span></Link>
        <Link to="/finanzas/pagar" className={`kpi ${f5.porPagar || f5.aprobar ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(f5.porPagar)}</b><span>por pagar en 7 días{f5.aprobar ? ` · ${f5.aprobar} pagos por aprobar` : ''}</span></Link>
      </div>}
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
        {puede('calidad') && <Link to="/calidad/documentos" className={`kpi ${f6.docs ? 'alerta' : ''}`}><b>{f6.docs}</b><span>documentos sanitarios por renovar (60 días)</span></Link>}
        {puede('maquinaria') && <Link to="/produccion/maquinaria" className={`kpi ${f6.mant ? 'alerta' : ''}`}><b>{f6.mant}</b><span>mantenimientos en los próximos 7 días</span></Link>}
        {puede('calidad') && <Link to="/calidad/acciones" className={`kpi ${f6.acciones ? 'alerta' : ''}`}><b>{f6.acciones}</b><span>acciones correctivas abiertas</span></Link>}
        {(puede('calidad') || puede('inventario')) && f6.bloqueados > 0 && <Link to="/calidad/trazabilidad" className="kpi alerta"><b>{f6.bloqueados}</b><span>lotes bloqueados con saldo</span></Link>}
        {esAdmin && <Link to="/config/usuarios" className={`kpi ${n.pendientesUsuarios ? 'alerta' : ''}`}><b>{n.pendientesUsuarios}</b><span>usuarios por aprobar</span></Link>}
      </div>
      {alertas && alertas.length > 0 && <section className="tarjeta"><h2>Alertas y recomendaciones</h2>
        <ul className="alertas">{alertas.slice(0, 6).map(a => <li key={a.id}><span className={`estado ${NIVEL_CLASE[a.nivel]}`}>{NIVEL_TXT[a.nivel]}</span><div><Link to={a.ruta}><b>{a.texto}</b></Link>{a.detalle && <p>{a.detalle}</p>}</div></li>)}</ul>
        <Link to="/alertas">Ver las {alertas.length} alertas</Link></section>}
      {n.prueba > 0 && <p className="nota">Hay {n.prueba} productos marcados como PRUEBA.</p>}
      {f2.entregas.length > 0 && <section className="tarjeta"><h2>Próximas entregas</h2><ul className="lista">
        {f2.entregas.map(e => <li key={e.id}><span className={`nw ${e.fecha_entrega < H ? 'alerta' : ''}`}>{fecha(e.fecha_entrega)}</span><span><b>{e.numero}</b> · {e.cadena_nombre}{e.sucursal_nombre ? ` · ${e.sucursal_nombre}` : ''}</span></li>)}
      </ul><Link to="/pedidos">Ver todos los pedidos</Link></section>}
      {perchados.length > 0 && <section className="tarjeta"><h2>Perchados pendientes</h2><ul className="lista">
        {perchados.map(p => <li key={p.id}><span className="nw">{fecha(p.proximo_perchado)}</span><span><b>{p.nombre}</b> · {p.cadena_nombre}</span></li>)}
      </ul></section>}
      <section className="tarjeta texto">
        <h2>¿Tienes una pregunta?</h2>
        <p>Pregúntale al <Link to="/asistente">asistente</Link>: qué producir esta semana, si están cubiertos los sueldos, cuánto puedes usar sin afectar la operación y más.</p>
      </section>
    </>
  )
}
