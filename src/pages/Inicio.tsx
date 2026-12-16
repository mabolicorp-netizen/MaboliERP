import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, fecha, hoy, dinero } from '../lib/supabase'
import { suma } from '../lib/finanzas'
import { sumarDias } from './Materiales'
import { useAuth } from '../lib/auth'
import { cargarAlertas, NIVEL_CLASE, NIVEL_TXT, type Alerta } from '../lib/alertas'
import Icono from '../components/Icono'

type Entrega = { id: string; numero: string; cadena_nombre: string; sucursal_nombre: string | null; fecha_pedido: string; fecha_entrega: string; estado: string }
const ESTADOS: Record<string, string> = { recibido: 'Recibido', pendiente_produccion: 'Pendiente de producción', en_preparacion: 'En preparación', listo_despacho: 'Por despachar' }
type Dato = { texto: string; valor: string | number; ruta: string; rojo?: boolean }

// Inicio simple: tres áreas (administrativo, financiero, bodega) y los pedidos por entregar
export default function Inicio() {
  const { perfil, puede, esAdmin } = useAuth()
  const nav = useNavigate()
  const H = hoy()
  const [adm, setAdm] = useState<Dato[]>([])
  const [fin, setFin] = useState<Dato[]>([])
  const [bod, setBod] = useState<Dato[]>([])
  const [entregas, setEntregas] = useState<Entrega[]>([])
  const [alertas, setAlertas] = useState<Alerta[]>([])

  useEffect(() => {
    const vacio = Promise.resolve({ data: [] as never[], count: 0 })
    const RES = ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho']
    // Administrativo
    Promise.all([
      puede('pedidos') ? supabase.from('v_pedidos').select('id,numero,cadena_nombre,sucursal_nombre,fecha_pedido,fecha_entrega,estado').in('estado', RES).order('fecha_entrega') : vacio,
      puede('clientes') ? supabase.from('v_sucursales').select('id', { count: 'exact', head: true }).eq('activo', true).lte('proximo_perchado', H) : vacio,
      puede('clientes') ? supabase.from('v_sucursales').select('proximo_inventario').eq('activo', true) : vacio,
      esAdmin ? supabase.from('perfiles').select('id', { count: 'exact', head: true }).eq('rol', 'sin_rol') : vacio
    ]).then(([p, pe, inv, us]) => {
      const peds = (p.data || []) as Entrega[]
      setEntregas(peds.slice(0, 10))
      const invPend = ((inv.data || []) as { proximo_inventario: string | null }[]).filter(s => !s.proximo_inventario || s.proximo_inventario <= H).length
      const atrasados = peds.filter(x => x.fecha_entrega < H).length
      const d: Dato[] = []
      if (puede('pedidos')) d.push({ texto: 'Pedidos por despachar', valor: peds.length, ruta: '/pedidos' }, { texto: 'Entregas atrasadas', valor: atrasados, ruta: '/pedidos', rojo: atrasados > 0 })
      if (puede('clientes')) d.push({ texto: 'Perchados pendientes', valor: pe.count || 0, ruta: '/visitas', rojo: (pe.count || 0) > 0 }, { texto: 'Inventarios de percha por hacer', valor: invPend, ruta: '/visitas', rojo: invPend > 0 })
      if (esAdmin && us.count) d.push({ texto: 'Usuarios por aprobar', valor: us.count, ruta: '/config/usuarios', rojo: true })
      setAdm(d)
    })
    // Financiero
    if (puede('finanzas')) {
      const mes = H.slice(0, 8) + '01'
      Promise.all([
        supabase.from('ventas_facturador').select('subtotal').gte('fecha', mes),
        supabase.from('v_facturas').select('saldo,estado').in('estado', ['por_cobrar', 'parcial', 'vencida']),
        supabase.from('cheques').select('valor').in('estado', ['recibido', 'depositado']),
        supabase.from('v_cuentas_pagar').select('saldo').in('estado', ['por_pagar', 'parcial', 'vencida']).lte('fecha_vencimiento', sumarDias(H, 7)),
        supabase.from('v_saldos').select('saldo').eq('activo', true)
      ]).then(([v, fa, ch, cp, s]) => {
        const facs = (fa.data || []) as { saldo: number; estado: string }[]
        const pagar = suma(cp.data || [], x => x.saldo)
        setFin([
          { texto: 'Ventas de este mes (sin IVA)', valor: dinero(suma(v.data || [], x => x.subtotal)), ruta: '/finanzas/ventas' },
          { texto: 'Dinero disponible', valor: dinero(suma(s.data || [], x => x.saldo)), ruta: '/finanzas/tesoreria' },
          { texto: 'Por cobrar', valor: dinero(suma(facs, x => x.saldo)), ruta: '/finanzas/cobrar', rojo: facs.some(x => x.estado === 'vencida') },
          { texto: 'Cheques sin acreditar', valor: dinero(suma(ch.data || [], x => x.valor)), ruta: '/finanzas/cheques' },
          { texto: 'Por pagar en 7 días', valor: dinero(pagar), ruta: '/finanzas/pagar', rojo: pagar > 0 }
        ])
      })
    }
    // Bodega
    if (puede('inventario') || puede('pedidos')) {
      Promise.all([
        supabase.from('v_stock_productos').select('a_fabricar,por_vencer').eq('estado', 'activo'),
        puede('inventario') ? supabase.from('v_materiales').select('id', { count: 'exact', head: true }).eq('activo', true).eq('bajo_minimo', true) : vacio,
        puede('compras') ? supabase.from('ordenes_compra').select('id', { count: 'exact', head: true }).in('estado', ['enviada', 'parcial']) : vacio
      ]).then(([st, cr, oc]) => {
        const stock = (st.data || []) as { a_fabricar: number; por_vencer: number }[]
        const fab = stock.reduce((a, r) => a + Number(r.a_fabricar), 0), venc = stock.reduce((a, r) => a + Number(r.por_vencer), 0)
        const d: Dato[] = [
          { texto: 'Unidades por fabricar', valor: fab, ruta: '/produccion/plan', rojo: fab > 0 },
          { texto: 'Unidades próximas a vencer', valor: venc, ruta: '/inventario/terminados', rojo: venc > 0 }
        ]
        if (puede('inventario')) d.push({ texto: 'Materiales bajo el mínimo', valor: cr.count || 0, ruta: '/inventario/materias', rojo: (cr.count || 0) > 0 })
        if (puede('compras')) d.push({ texto: 'Compras por recibir', valor: oc.count || 0, ruta: '/compras/ordenes' })
        setBod(d)
      })
    }
    cargarAlertas(puede, esAdmin).then(a => setAlertas(a.filter(x => x.nivel !== 'info')))
  }, [puede, esAdmin, H])

  const Area = ({ titulo, icono, datos }: { titulo: string; icono: string; datos: Dato[] }) => datos.length ? (
    <section className="tarjeta area"><h2><Icono n={icono} />{titulo}</h2>
      <ul>{datos.map(d => <li key={d.texto}><Link to={d.ruta}><span>{d.texto}</span><b className={d.rojo ? 'rojo' : ''}>{d.valor}</b></Link></li>)}</ul>
    </section>) : null

  return (
    <>
      <p className="migas">Inicio <span>/ {fecha(H)}</span></p>
      <div className="encabezado"><h1>Hola, {perfil?.nombre?.split(' ')[0]}</h1></div>
      <div className="areas">
        <Area titulo="Administrativo" icono="carrito" datos={adm} />
        <Area titulo="Financiero" icono="dinero" datos={fin} />
        <Area titulo="Bodega" icono="caja" datos={bod} />
      </div>
      {puede('pedidos') && <section className="tarjeta tabla-env">
        <h2>Pedidos por entregar</h2>
        {entregas.length ? <table className="tabla apilable"><thead><tr><th>N° Orden</th><th>Sucursal</th><th>Estado</th><th>Fecha orden</th><th>Fecha entrega</th><th>Acciones</th></tr></thead><tbody>
          {entregas.map(e => <tr key={e.id}>
            <td data-l="N° Orden"><b>{e.numero}</b></td>
            <td data-l="Sucursal">{e.sucursal_nombre || e.cadena_nombre}</td>
            <td data-l="Estado"><span className={`estado ${e.estado}`}>{ESTADOS[e.estado]}</span></td>
            <td data-l="Fecha orden" className="nw">{fecha(e.fecha_pedido)}</td>
            <td data-l="Fecha entrega" className={`nw ${e.fecha_entrega < H ? 'alerta' : ''}`}>{fecha(e.fecha_entrega)}</td>
            <td><button className="ver" onClick={() => nav('/pedidos')} title="Ver pedidos" aria-label="Ver pedidos"><Icono n="ojo" /></button></td>
          </tr>)}
        </tbody></table> : <p className="nota">No hay pedidos por entregar.</p>}
      </section>}
      {alertas.length > 0 && <section className="tarjeta"><h2>Para hoy</h2>
        <ul className="alertas">{alertas.slice(0, 5).map(a => <li key={a.id}><span className={`estado ${NIVEL_CLASE[a.nivel]}`}>{NIVEL_TXT[a.nivel]}</span><div><Link to={a.ruta}><b>{a.texto}</b></Link>{a.detalle && <p>{a.detalle}</p>}</div></li>)}</ul>
        {alertas.length > 5 && <Link to="/alertas">Ver todas ({alertas.length})</Link>}</section>}
    </>
  )
}
