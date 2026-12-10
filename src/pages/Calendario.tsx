import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, hoy, fecha, dinero } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { sumarDias } from './Materiales'
import { finMes } from '../lib/finanzas'
import { cargarParametros, pNum } from '../lib/produccion'
import { proximoMant, type Maquina } from './Maquinaria'
import { Vacio } from '../components/ui'

/* Calendario operativo (punto 15): reúne en un solo lugar las fechas de todos los módulos */

type Tipo = 'produccion' | 'horario' | 'entrega' | 'visita' | 'cobro' | 'pago' | 'sueldo' | 'iess' | 'feriado' | 'caducidad' | 'mantenimiento' | 'documento' | 'propietaria'
type Evento = { fecha: string; tipo: Tipo; texto: string; detalle?: string; valor?: number; ruta: string; alerta?: boolean }

const TIPOS: Record<Tipo, { nombre: string; color: string; modulo: string }> = {
  produccion: { nombre: 'Producción', color: '#E9C46A', modulo: 'produccion' },
  horario: { nombre: 'Horarios', color: '#C8A2C8', modulo: 'personal' },
  entrega: { nombre: 'Entregas', color: '#8FC1A9', modulo: 'pedidos' },
  visita: { nombre: 'Visitas y perchado', color: '#9DB4D9', modulo: 'visitas' },
  cobro: { nombre: 'Cobros', color: '#5FA97F', modulo: 'finanzas' },
  pago: { nombre: 'Pagos', color: '#E8A598', modulo: 'finanzas' },
  sueldo: { nombre: 'Sueldos', color: '#B5838D', modulo: 'personal' },
  iess: { nombre: 'IESS', color: '#7E9CC0', modulo: 'personal' },
  feriado: { nombre: 'Feriados', color: '#999999', modulo: 'dashboard' },
  caducidad: { nombre: 'Caducidades', color: '#D1495B', modulo: 'inventario' },
  mantenimiento: { nombre: 'Mantenimiento', color: '#6B4A3A', modulo: 'maquinaria' },
  documento: { nombre: 'Renovaciones', color: '#F4A261', modulo: 'calidad' },
  propietaria: { nombre: 'Remuneración propietaria', color: '#A26769', modulo: 'finanzas' }
}
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

const isoDe = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dia = (s: string) => new Date(`${s}T12:00:00`)
const lunes = (s: string) => { const d = dia(s); const w = (d.getDay() + 6) % 7; return sumarDias(s, -w) }
const ajustarDia = (mes: string, d: number) => { const f = finMes(mes); return Number(f.slice(8)) < d ? f : `${mes}-${String(d).padStart(2, '0')}` }

export default function Calendario() {
  const { puede } = useAuth()
  const H = hoy()
  const [vista, setVista] = useState<'mes' | 'semana' | 'dia'>('mes')
  const [ancla, setAncla] = useState(H)
  const [eventos, setEventos] = useState<Evento[]>([])
  const [ocultos, setOcultos] = useState<Set<Tipo>>(new Set())
  const [cargando, setCargando] = useState(true)
  const verValores = puede('finanzas')

  const rango = useMemo(() => {
    if (vista === 'dia') return { desde: ancla, hasta: ancla }
    if (vista === 'semana') { const l = lunes(ancla); return { desde: l, hasta: sumarDias(l, 6) } }
    const ini = ancla.slice(0, 8) + '01'; const l = lunes(ini); const f = finMes(ancla.slice(0, 7))
    return { desde: l, hasta: sumarDias(lunes(f), 6) }
  }, [vista, ancla])

  const cargar = useCallback(async () => {
    setCargando(true)
    const { desde, hasta } = rango
    const ev: Evento[] = []
    const q = async <T,>(p: PromiseLike<{ data: T[] | null }>) => { try { return (await p).data || [] } catch { return [] as T[] } }
    const ver = (t: Tipo) => puede(TIPOS[t].modulo)
    const [ords, hors, peds, sucs, facs, cxps, fers, lotes, maqs, mants, docs, trabs, par] = await Promise.all([
      ver('produccion') ? q(supabase.from('produccion_ordenes').select('fecha,unidades_plan,paradas,estado,productos(nombre_comercial)').gte('fecha', desde).lte('fecha', hasta).neq('estado', 'cancelada')) : [],
      ver('horario') ? q(supabase.from('horarios').select('fecha,hora_inicio,hora_fin,actividad,trabajadores(nombre)').gte('fecha', desde).lte('fecha', hasta)) : [],
      ver('entrega') ? q(supabase.from('v_pedidos').select('numero,fecha_entrega,estado,sucursal_nombre,cadena_nombre,unidades').gte('fecha_entrega', desde).lte('fecha_entrega', hasta).neq('estado', 'cancelado')) : [],
      ver('visita') ? q(supabase.from('v_sucursales').select('nombre,cadena_nombre,proximo_perchado,activo').not('proximo_perchado', 'is', null).lte('proximo_perchado', hasta)) : [],
      ver('cobro') ? q(supabase.from('v_facturas').select('numero,fecha_vencimiento,saldo,estado,cadena_nombre').in('estado', ['por_cobrar', 'parcial', 'vencida']).lte('fecha_vencimiento', hasta)) : [],
      ver('pago') ? q(supabase.from('v_cuentas_pagar').select('concepto,acreedor_nombre,fecha_vencimiento,saldo,estado').in('estado', ['por_pagar', 'parcial', 'vencida']).lte('fecha_vencimiento', hasta)) : [],
      q(supabase.from('feriados').select('fecha,nombre').gte('fecha', desde).lte('fecha', hasta)),
      ver('caducidad') ? q(supabase.from('producto_lotes').select('lote,vencimiento,saldo,productos(nombre_comercial)').gt('saldo', 0).not('vencimiento', 'is', null).gte('vencimiento', desde).lte('vencimiento', hasta)) : [],
      ver('mantenimiento') ? q(supabase.from('maquinas').select('*').neq('estado', 'baja')) : [],
      ver('mantenimiento') ? q(supabase.from('mantenimientos').select('*')) : [],
      ver('documento') ? q(supabase.from('documentos_sanitarios').select('tipo,nombre,numero,vencimiento').eq('activo', true).not('vencimiento', 'is', null).lte('vencimiento', hasta)) : [],
      ver('sueldo') ? q(supabase.from('trabajadores').select('id').eq('activo', true)) : [],
      cargarParametros().catch(() => ({} as Record<string, unknown>))
    ])
    const nom = (x: unknown, campo = 'nombre') => { const o = Array.isArray(x) ? x[0] : x; return (o as Record<string, string> | null)?.[campo] || '' }

    for (const o of ords as { fecha: string; unidades_plan: number; paradas: number; estado: string; productos: unknown }[])
      ev.push({ fecha: o.fecha, tipo: 'produccion', texto: `${nom(o.productos, 'nombre_comercial')}`, detalle: `${o.unidades_plan} u · ${o.paradas} paradas · ${o.estado}`, ruta: '/produccion/plan' })
    for (const h of hors as { fecha: string; hora_inicio: string; hora_fin: string; actividad: string | null; trabajadores: unknown }[])
      ev.push({ fecha: h.fecha, tipo: 'horario', texto: `${nom(h.trabajadores)} ${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}`, detalle: h.actividad || '', ruta: '/personal/asistencia' })
    for (const p of peds as { numero: string; fecha_entrega: string; estado: string; sucursal_nombre: string | null; cadena_nombre: string; unidades: number }[])
      if (p.fecha_entrega) ev.push({ fecha: p.fecha_entrega, tipo: 'entrega', texto: `Pedido ${p.numero} · ${p.sucursal_nombre || p.cadena_nombre}`, detalle: `${p.unidades} u · ${p.estado.replace(/_/g, ' ')}`, ruta: '/pedidos', alerta: p.fecha_entrega < H && !['entregado', 'facturado', 'cobrado'].includes(p.estado) })
    for (const s of sucs as { nombre: string; cadena_nombre: string; proximo_perchado: string; activo: boolean }[]) {
      if (s.activo === false) continue
      const atrasada = s.proximo_perchado < H
      const f = atrasada ? (H >= desde && H <= hasta ? H : null) : s.proximo_perchado
      if (f && f >= desde) ev.push({ fecha: f, tipo: 'visita', texto: `Perchar ${s.cadena_nombre} ${s.nombre}`, detalle: atrasada ? `Atrasada desde ${fecha(s.proximo_perchado)}` : '', ruta: '/visitas', alerta: atrasada })
    }
    for (const f of facs as { numero: string; fecha_vencimiento: string; saldo: number; estado: string; cadena_nombre: string }[]) {
      const venc = f.fecha_vencimiento < H; const d = venc ? (H >= desde && H <= hasta ? H : null) : f.fecha_vencimiento
      if (d && d >= desde) ev.push({ fecha: d, tipo: 'cobro', texto: `Cobrar factura ${f.numero} · ${f.cadena_nombre}`, detalle: venc ? `Vencida el ${fecha(f.fecha_vencimiento)}` : '', valor: Number(f.saldo), ruta: '/finanzas/cobrar', alerta: venc })
    }
    for (const c of cxps as { concepto: string; acreedor_nombre: string | null; fecha_vencimiento: string; saldo: number }[]) {
      const venc = c.fecha_vencimiento < H; const d = venc ? (H >= desde && H <= hasta ? H : null) : c.fecha_vencimiento
      if (d && d >= desde) ev.push({ fecha: d, tipo: 'pago', texto: `Pagar ${c.concepto}${c.acreedor_nombre ? ' · ' + c.acreedor_nombre : ''}`, detalle: venc ? `Vencido el ${fecha(c.fecha_vencimiento)}` : '', valor: Number(c.saldo), ruta: '/finanzas/pagar', alerta: venc })
    }
    for (const f of fers as { fecha: string; nombre: string }[]) ev.push({ fecha: f.fecha, tipo: 'feriado', texto: f.nombre, ruta: '/config/parametros' })
    for (const l of lotes as { lote: string; vencimiento: string; saldo: number; productos: unknown }[])
      ev.push({ fecha: l.vencimiento, tipo: 'caducidad', texto: `Vence lote ${l.lote} · ${nom(l.productos, 'nombre_comercial')}`, detalle: `${l.saldo} u en bodega`, ruta: '/inventario/terminados', alerta: true })
    for (const m of maqs as Maquina[]) {
      const p = proximoMant(m, mants as Parameters<typeof proximoMant>[1]); if (!p) continue
      const venc = p.fecha < H; const d = venc ? (H >= desde && H <= hasta ? H : null) : p.fecha
      if (d && d >= desde && d <= hasta) ev.push({ fecha: d, tipo: 'mantenimiento', texto: `Mantenimiento ${m.nombre}`, detalle: venc ? `Atrasado desde ${fecha(p.fecha)}` : p.desc, ruta: '/produccion/maquinaria', alerta: venc })
    }
    for (const d of docs as { tipo: string; nombre: string; numero: string | null; vencimiento: string }[]) {
      const venc = d.vencimiento < H; const f = venc ? (H >= desde && H <= hasta ? H : null) : d.vencimiento
      if (f && f >= desde) ev.push({ fecha: f, tipo: 'documento', texto: `Renovar ${d.nombre}`, detalle: venc ? `Venció el ${fecha(d.vencimiento)}` : (d.numero || ''), ruta: '/calidad/documentos', alerta: venc })
    }
    // Fechas fijas de cada mes del rango
    const meses = new Set<string>(); for (let d = desde; d <= hasta; d = sumarDias(d, 1)) meses.add(d.slice(0, 7))
    const diaProp = pNum(par, 'dia_pago_propietaria', 30), remProp = pNum(par, 'remuneracion_propietaria', 0)
    for (const m of meses) {
      if ((trabs as unknown[]).length) ev.push({ fecha: finMes(m), tipo: 'sueldo', texto: `Pago de sueldos (${(trabs as unknown[]).length} trabajador(es))`, ruta: '/personal/roles' })
      if (ver('iess')) ev.push({ fecha: `${m}-15`, tipo: 'iess', texto: 'Límite planilla IESS del mes anterior', detalle: 'Aportes personal y patronal', ruta: '/personal/obligaciones' })
      if (ver('propietaria') && remProp > 0) ev.push({ fecha: ajustarDia(m, diaProp), tipo: 'propietaria', texto: 'Remuneración de la propietaria', valor: remProp, ruta: '/personal/propietaria' })
    }
    setEventos(ev.filter(e => e.fecha >= desde && e.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.tipo.localeCompare(b.tipo)))
    setCargando(false)
  }, [rango, puede, H])
  useEffect(() => { cargar() }, [cargar])

  const visibles = eventos.filter(e => !ocultos.has(e.tipo))
  const porDia = useMemo(() => { const m = new Map<string, Evento[]>(); for (const e of visibles) { if (!m.has(e.fecha)) m.set(e.fecha, []); m.get(e.fecha)!.push(e) } return m }, [visibles])
  const tiposPresentes = (Object.keys(TIPOS) as Tipo[]).filter(t => puede(TIPOS[t].modulo))
  const mover = (n: number) => {
    if (vista === 'dia') setAncla(sumarDias(ancla, n))
    else if (vista === 'semana') setAncla(sumarDias(ancla, 7 * n))
    else { const d = dia(ancla.slice(0, 8) + '15'); d.setMonth(d.getMonth() + n); setAncla(isoDe(d)) }
  }
  const titulo = vista === 'mes' ? dia(ancla).toLocaleDateString('es-EC', { month: 'long', year: 'numeric' })
    : vista === 'semana' ? `Semana del ${fecha(rango.desde)} al ${fecha(rango.hasta)}`
    : dia(ancla).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const alertas = visibles.filter(e => e.alerta).length

  const Chip = ({ e, corto }: { e: Evento; corto?: boolean }) => (
    <Link to={e.ruta} className={`cal-ev${e.alerta ? ' alerta' : ''}`} style={{ borderLeftColor: TIPOS[e.tipo].color }} title={`${TIPOS[e.tipo].nombre}: ${e.texto}${e.detalle ? ' · ' + e.detalle : ''}`}>
      {e.texto}{!corto && e.detalle ? <small> · {e.detalle}</small> : null}{!corto && verValores && e.valor != null ? <small> · {dinero(e.valor)}</small> : null}
    </Link>
  )

  const dias: string[] = []; for (let d = rango.desde; d <= rango.hasta; d = sumarDias(d, 1)) dias.push(d)

  return (
    <>
      <h1>Calendario operativo</h1>
      <div className="tarjeta">
        <div className="filtros" style={{ gridTemplateColumns: 'auto auto 1fr auto' }}>
          <div className="pestanas" style={{ margin: 0 }}>
            {(['mes', 'semana', 'dia'] as const).map(v => <button key={v} className={vista === v ? 'sel' : ''} onClick={() => setVista(v)}>{v === 'mes' ? 'Mes' : v === 'semana' ? 'Semana' : 'Día'}</button>)}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn-claro" onClick={() => mover(-1)} aria-label="Anterior">‹</button>
            <button className="btn-claro" onClick={() => setAncla(H)}>Hoy</button>
            <button className="btn-claro" onClick={() => mover(1)} aria-label="Siguiente">›</button>
          </div>
          <b style={{ fontSize: 18 }}>{titulo.charAt(0).toUpperCase() + titulo.slice(1)}</b>
          <input type="date" value={ancla} onChange={e => e.target.value && setAncla(e.target.value)} aria-label="Ir a fecha" />
        </div>
        <div className="cal-leyenda">
          {tiposPresentes.map(t => (
            <button key={t} className={ocultos.has(t) ? 'apagado' : ''} onClick={() => setOcultos(o => { const n = new Set(o); if (n.has(t)) n.delete(t); else n.add(t); return n })}>
              <i style={{ background: TIPOS[t].color }} />{TIPOS[t].nombre}
            </button>
          ))}
        </div>
        {alertas > 0 && <p className="cal-alerta">{alertas} fecha(s) atrasada(s) o por vencer marcadas en rojo.</p>}
      </div>

      {cargando ? <p>Cargando…</p> : vista === 'mes' ? (
        <div className="cal-mes">
          {DIAS.map(d => <div key={d} className="cal-cab">{d}</div>)}
          {dias.map(d => {
            const lista = porDia.get(d) || []; const fuera = d.slice(0, 7) !== ancla.slice(0, 7)
            return (
              <div key={d} className={`cal-dia${fuera ? ' fuera' : ''}${d === H ? ' hoy' : ''}`} onClick={() => { setAncla(d); setVista('dia') }}>
                <span className="cal-num">{Number(d.slice(8))}</span>
                {lista.slice(0, 4).map((e, i) => <Chip key={i} e={e} corto />)}
                {lista.length > 4 && <small className="cal-mas">+{lista.length - 4} más</small>}
              </div>
            )
          })}
        </div>
      ) : vista === 'semana' ? (
        <div className="cal-semana">
          {dias.map((d, i) => (
            <div key={d} className={`tarjeta cal-col${d === H ? ' hoy' : ''}`}>
              <b>{DIAS[i]} {Number(d.slice(8))}</b>
              {(porDia.get(d) || []).map((e, j) => <Chip key={j} e={e} />)}
              {!(porDia.get(d) || []).length && <small className="suave">Sin eventos</small>}
            </div>
          ))}
        </div>
      ) : (
        <div className="tarjeta">
          {!(porDia.get(ancla) || []).length ? <Vacio>No hay nada programado para este día.</Vacio> : (
            <table className="tabla"><thead><tr><th>Tipo</th><th>Qué</th><th>Detalle</th>{verValores && <th className="n">Valor</th>}</tr></thead>
              <tbody>{(porDia.get(ancla) || []).map((e, i) => (
                <tr key={i}><td><span className="chip" style={{ background: TIPOS[e.tipo].color, color: '#fff' }}>{TIPOS[e.tipo].nombre}</span></td>
                  <td><Link to={e.ruta}>{e.texto}</Link>{e.alerta && <span className="estado falta" style={{ marginLeft: 6 }}>Atención</span>}</td>
                  <td>{e.detalle}</td>{verValores && <td className="n">{e.valor != null ? dinero(e.valor) : ''}</td>}</tr>
              ))}</tbody></table>
          )}
        </div>
      )}
      <p className="suave" style={{ fontSize: 13 }}>Las fechas salen de cada módulo: pedidos, plan de producción, visitas, facturas, cuentas por pagar, lotes, maquinaria, documentos y parámetros. Lo vencido aparece en el día de hoy.</p>
    </>
  )
}
