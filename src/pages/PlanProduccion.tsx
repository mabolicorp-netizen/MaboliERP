import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Confirmar, Vacio, cant } from '../components/ui'
import { sumarDias } from './Materiales'
import { unidadesPorParada } from './RegistroProduccion'
import { ESTADO_ORDEN, cargarFormulas, cargarParametros, consumoTeorico, minutosEntre, pNum } from '../lib/produccion'
import { planificar, revisarMateriales, type Demanda, type DiaPlan, type Plan, type ProdPlan, type Problema } from '../lib/planificador'

type Orden = { id: string; fecha: string; producto_id: string; receta_version_id: string | null; unidades_plan: number; paradas: number; estado: string; motivo: string | null }
type Sabor = { id: string; nombre: string; color: string }
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const nomDia = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return DIAS[new Date(y, m - 1, d).getDay()] }

export default function PlanProduccion() {
  const { puede } = useAuth()
  const editar = puede('produccion', true) && puede('inventario')
  const aprobar = editar
  const [ordenes, setOrdenes] = useState<Orden[]>([])
  const [prods, setProds] = useState<ProdPlan[]>([])
  const [sabores, setSabores] = useState<Sabor[]>([])
  const [propuesta, setPropuesta] = useState<Plan | null>(null)
  const [diasInfo, setDiasInfo] = useState<DiaPlan[]>([])
  const [problemasMat, setProblemasMat] = useState<Problema[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const H = hoy()

  const cargarBase = useCallback(async () => {
    const [p, v, s, o] = await Promise.all([
      supabase.from('productos').select('id,nombre_comercial,gramaje_g,receta_id,sabor_id,codigo_interno').eq('estado', 'activo'),
      supabase.from('receta_versiones').select('id,receta_id,masa_kg_parada,merma_pct,estado').eq('estado', 'vigente'),
      supabase.from('sabores').select('id,nombre,color'),
      supabase.from('produccion_ordenes').select('*').gte('fecha', sumarDias(H, -14)).neq('estado', 'cancelada').order('fecha')
    ])
    if (o.error) setMsg({ t: 'error', m: errorTexto(o.error) })
    const sab = (s.data || []) as Sabor[]
    setSabores(sab)
    setProds((p.data || []).map(x => {
      const ver = (v.data || []).find(r => r.receta_id === x.receta_id)
      return { id: x.id, nombre: x.nombre_comercial, sabor_id: x.sabor_id, sabor: sab.find(z => z.id === x.sabor_id)?.nombre || '', upp: unidadesPorParada(x, ver), version_id: ver?.id || null }
    }))
    setOrdenes((o.data || []) as Orden[])
  }, [H])
  useEffect(() => { cargarBase() }, [cargarBase])

  const prod = (id: string) => prods.find(p => p.id === id)
  const sabor = (id?: string | null) => sabores.find(s => s.id === id)

  async function calcular() {
    setOcupado(true); setMsg(null)
    try {
      const par = await cargarParametros()
      const semanas = pNum(par, 'semanas_planificacion', 2), fin = sumarDias(H, semanas * 7)
      const diasProd = Array.isArray(par.dias_produccion) ? (par.dias_produccion as number[]).map(Number) : [1, 2, 3]
      const maxP = pNum(par, 'paradas_max_dia', 6), minP = pNum(par, 'minutos_por_parada', 60), horasDef = pNum(par, 'horas_produccion_dia', 8)
      const [fer, hor, falt, peds, stock, mats, res, formulas] = await Promise.all([
        supabase.from('feriados').select('fecha,nombre').gte('fecha', H).lte('fecha', fin),
        supabase.from('horarios').select('fecha,hora_inicio,hora_fin').gte('fecha', H).lte('fecha', fin),
        supabase.from('v_pedido_items_stock').select('pedido_id,producto_id,faltante').gt('faltante', 0),
        supabase.from('v_pedidos').select('id,numero,fecha_entrega,cadena_nombre').in('estado', ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho']),
        supabase.from('v_stock_productos').select('producto_id,a_fabricar,faltante_pedidos').eq('estado', 'activo'),
        supabase.from('v_materiales').select('id,nombre,unidad,stock'),
        supabase.from('v_material_reservas').select('material_id,reservado'),
        cargarFormulas()
      ])
      const err = [fer, hor, falt, peds, stock, mats, res].find(r => r.error)?.error
      if (err) throw err

      // Días de producción y su capacidad
      const dias: DiaPlan[] = []
      for (let f = H; f <= fin; f = sumarDias(f, 1)) {
        const [y, m, d] = f.split('-').map(Number), dow = new Date(y, m - 1, d).getDay() || 7
        if (!diasProd.includes(dow) || (fer.data || []).some(x => x.fecha === f)) continue
        const minHor = (hor.data || []).filter(h => h.fecha === f).reduce((a, h) => a + minutosEntre(h.hora_inicio, h.hora_fin), 0)
        const porHoras = Math.floor((minHor || horasDef * 60) / minP)
        dias.push({ fecha: f, capacidad: Math.min(maxP, porHoras), motivoCap: minHor ? `${Math.round(minHor / 60)} h de personal con horario` : `${horasDef} h por defecto (sin horarios cargados)` })
      }

      // Lo ya aprobado ocupa capacidad y cubre parte de lo que falta
      const vigentes = ordenes.filter(o => ['aprobada', 'en_proceso'].includes(o.estado))
      const cubierto: Record<string, number> = {}
      for (const o of vigentes) cubierto[o.producto_id] = (cubierto[o.producto_id] || 0) + o.unidades_plan

      // Qué hay que fabricar: faltantes de pedidos (hasta un día antes de la entrega) y reposición del mínimo
      const demandas: Demanda[] = []
      const pedMap = new Map((peds.data || []).map(p => [p.id, p]))
      for (const r of (falt.data || []).sort((a, b) => (pedMap.get(a.pedido_id)?.fecha_entrega || '').localeCompare(pedMap.get(b.pedido_id)?.fecha_entrega || ''))) {
        const pe = pedMap.get(r.pedido_id); if (!pe) continue
        let u = r.faltante
        const c = Math.min(u, cubierto[r.producto_id] || 0); u -= c; cubierto[r.producto_id] = (cubierto[r.producto_id] || 0) - c
        if (u > 0) demandas.push({ producto_id: r.producto_id, unidades: u, limite: sumarDias(pe.fecha_entrega, -1), motivo: `Pedido ${pe.numero} (${pe.cadena_nombre})` })
      }
      for (const s of stock.data || []) {
        let u = s.a_fabricar - s.faltante_pedidos
        const c = Math.min(u, cubierto[s.producto_id] || 0); u -= Math.max(0, c); cubierto[s.producto_id] = (cubierto[s.producto_id] || 0) - Math.max(0, c)
        if (u > 0) demandas.push({ producto_id: s.producto_id, unidades: u, limite: fin, motivo: 'Reponer stock mínimo' })
      }

      const plan = planificar({ demandas, productos: prods, dias, maxSabores: pNum(par, 'max_sabores_dia', 3), saboresPreferidos: pNum(par, 'sabores_dia_preferido', 2) })
      // Descontar la capacidad ya usada por órdenes aprobadas en esos días
      for (const d of plan.dias) for (const o of vigentes.filter(o => o.fecha === d.fecha)) {
        d.usadas += Number(o.paradas)
        const s = prod(o.producto_id)?.sabor_id || o.producto_id
        if (!d.sabores.includes(s)) d.sabores.push(s)
        if (d.usadas > d.capacidad) plan.problemas.push({ tipo: 'sin_capacidad', texto: `El ${fecha(d.fecha)} se pasa de la capacidad (${cant(d.usadas, 2)} de ${d.capacidad} paradas) sumando lo ya aprobado.` })
      }
      // Materiales: disponibles = stock − lo reservado por órdenes aprobadas
      const disp: Record<string, number> = {}
      for (const m of mats.data || []) disp[m.id] = Number(m.stock)
      for (const r of res.data || []) disp[r.material_id] = (disp[r.material_id] || 0) - Number(r.reservado)
      const nec = plan.asignaciones.map(a => ({ fecha: a.fecha, consumo: consumoTeorico(formulas, prod(a.producto_id)?.version_id || null, a.producto_id, a.paradas, a.unidades) }))
      const mm = new Map((mats.data || []).map(m => [m.id, m]))
      setProblemasMat(revisarMateriales(nec, disp, id => mm.get(id)?.nombre || '—', id => mm.get(id)?.unidad || ''))
      setDiasInfo(dias)
      setPropuesta(plan)
      if (!plan.asignaciones.length && !plan.problemas.length) setMsg({ t: 'ok', m: 'No hace falta producir nada: el stock cubre los pedidos y los mínimos.' })
    } catch (e) { setMsg({ t: 'error', m: errorTexto(e) }) }
    setOcupado(false)
  }

  async function guardar() {
    if (!propuesta) return
    setOcupado(true)
    const borrar = await supabase.from('produccion_ordenes').delete().eq('estado', 'planificada').gte('fecha', H)
    if (borrar.error) { setOcupado(false); setMsg({ t: 'error', m: errorTexto(borrar.error) }); return }
    const filas = propuesta.asignaciones.map(a => ({
      fecha: a.fecha, producto_id: a.producto_id, receta_version_id: prod(a.producto_id)?.version_id, unidades_plan: a.unidades, paradas: a.paradas,
      estado: 'planificada', motivo: a.motivo + (a.atrasado ? ' · ATRASADO' : '')
    }))
    const r = filas.length ? await supabase.from('produccion_ordenes').insert(filas) : { error: null }
    setOcupado(false)
    if (r.error) { setMsg({ t: 'error', m: errorTexto(r.error) }); return }
    setPropuesta(null); setMsg({ t: 'ok', m: `Plan guardado: ${filas.length} órdenes de producción. Apruébalas día por día para reservar los materiales.` }); cargarBase()
  }
  async function cambiarEstado(ids: string[], estado: string, texto: string) {
    const { error } = await supabase.from('produccion_ordenes').update({ estado }).in('id', ids)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setMsg({ t: 'ok', m: texto }); cargarBase() }
  }

  const porDia = useMemo(() => {
    const m = new Map<string, Orden[]>()
    for (const o of ordenes.filter(o => o.fecha >= H || ['aprobada', 'en_proceso', 'planificada'].includes(o.estado))) m.set(o.fecha, [...(m.get(o.fecha) || []), o])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [ordenes, H])

  const Chips = ({ ids }: { ids: string[] }) => <>{ids.map(id => { const s = sabor(id) || sabor(prod(id)?.sabor_id); return <span key={id} className="chip" style={{ background: s?.color }}>{s?.nombre || prod(id)?.nombre}</span> })}</>

  return (
    <>
      <div className="encabezado"><h1>Planificación inteligente</h1>
        {editar && <button className="btn" disabled={ocupado} onClick={calcular}>{ocupado ? 'Calculando…' : propuesta ? 'Volver a calcular' : 'Calcular plan'}</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}

      {propuesta && <>
        <section className="tarjeta"><h2>Plan propuesto</h2>
          <p className="nota">Se tomaron los faltantes de los pedidos (listos un día antes de la entrega), la reposición del stock mínimo, los días de producción, feriados, horarios del personal, máximo de sabores y paradas por día. Nada se guarda hasta que pulses "Guardar plan".</p>
          {[...propuesta.problemas, ...problemasMat].map((p, i) => <Aviso key={i} tipo={p.tipo === 'material' || p.tipo === 'atrasado' || p.tipo === 'sin_capacidad' ? 'error' : 'info'}>{p.texto}</Aviso>)}
          {propuesta.asignaciones.length ? <div className="dias-plan">{propuesta.dias.filter(d => propuesta.asignaciones.some(a => a.fecha === d.fecha)).map(d => {
            const asig = propuesta.asignaciones.filter(a => a.fecha === d.fecha)
            return <div key={d.fecha} className="dia-plan">
              <header><b>{nomDia(d.fecha)} {fecha(d.fecha)}</b><Chips ids={d.sabores} /></header>
              <div className="barra-avance"><i className={d.usadas > d.capacidad ? 'rojo' : ''} style={{ width: `${Math.min(100, d.usadas / Math.max(1, d.capacidad) * 100)}%` }} /></div>
              <small>{cant(d.usadas, 2)} de {d.capacidad} paradas · {diasInfo.find(x => x.fecha === d.fecha)?.motivoCap}</small>
              <ul>{asig.map(a => <li key={a.producto_id}><b>{prod(a.producto_id)?.nombre}</b>: {a.paradas} paradas → {a.unidades} u.
                {a.atrasado && <span className="estado falta">Atrasado</span>}<div className="detalle">{a.motivo} · listo antes del {fecha(a.limite)}</div></li>)}</ul>
            </div>
          })}</div> : <Vacio>No hay nada que asignar.</Vacio>}
          <div className="acciones">
            <button className="btn-claro" onClick={() => setPropuesta(null)}>Descartar</button>
            {propuesta.asignaciones.length > 0 && <Confirmar texto="Guardar plan" clase="btn" pregunta="¿Guardar? Reemplaza lo planificado (no lo aprobado)." accion={guardar} />}
          </div>
        </section>
      </>}

      <section className="tarjeta"><h2>Producción programada</h2>
        {porDia.length ? <div className="dias-plan">{porDia.map(([f, os]) => {
          const plan = os.filter(o => o.estado === 'planificada')
          return <div key={f} className={`dia-plan ${f < H ? 'pasado' : ''}`}>
            <header><b>{nomDia(f)} {fecha(f)}</b><Chips ids={[...new Set(os.map(o => prod(o.producto_id)?.sabor_id || o.producto_id))]} /></header>
            <small>{cant(os.reduce((a, o) => a + Number(o.paradas), 0), 2)} paradas</small>
            <ul>{os.map(o => <li key={o.id}><b>{prod(o.producto_id)?.nombre || '—'}</b>: {cant(o.paradas, 2)} paradas → {o.unidades_plan} u.
              <span className={`estado ${o.estado === 'terminada' ? 'ok' : o.estado === 'planificada' ? 'aviso' : 'recibido'}`}>{ESTADO_ORDEN[o.estado]}</span>
              {o.motivo && <div className="detalle">{o.motivo}</div>}
              {editar && o.estado !== 'terminada' && <Confirmar texto="Cancelar" clase="btn-claro chico" pregunta="¿Cancelar esta orden?" accion={() => cambiarEstado([o.id], 'cancelada', 'Orden cancelada.')} />}
            </li>)}</ul>
            {aprobar && plan.length > 0 && <Confirmar texto={`Aprobar ${nomDia(f)}`} clase="btn chico-b" pregunta="¿Aprobar? Se reservan los materiales."
              accion={() => cambiarEstado(plan.map(o => o.id), 'aprobada', `Producción del ${fecha(f)} aprobada; materiales reservados.`)} />}
          </div>
        })}</div> : <Vacio>No hay producción programada. {editar ? 'Pulsa "Calcular plan".' : ''}</Vacio>}
      </section>
      <p className="nota">Planificada = propuesta; Aprobada = confirmada (reserva los materiales). El personal registra lo producido en "Registro diario".</p>
    </>
  )
}
