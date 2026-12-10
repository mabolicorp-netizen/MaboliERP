import { supabase } from './supabase'
import { minutosEntre } from './produccion'

export type RegMetrica = {
  id: string; fecha: string; producto_id: string; producto: string; sabor_id: string | null; gramaje: number | null; paradas: number; unidades: number; merma: number; kg: number | null
  horas: number | null; personas: number; maquinas: string[]; esperadoParada: number | null; plan: number | null
  uParada: number; mermaPct: number; kgHora: number | null; uHoraPersona: number | null; consumoPct: number | null; costoUnit: number | null; lote: string | null
}
export type Semaforo = 'verde' | 'amarillo' | 'rojo' | 'sin'

/** Cuenta personas en el texto "Lorena, Elena y Ana" */
export const contarPersonas = (t: string | null) => !t ? 1 : Math.max(1, t.split(/,|\by\b|\/|\+|;/i).map(x => x.trim()).filter(Boolean).length)

/** Carga los registros aprobados con sus indicadores de productividad */
export async function cargarRegistros(desde: string, hasta: string): Promise<RegMetrica[]> {
  const [r, p, c, m, o, k] = await Promise.all([
    supabase.from('produccion_registros').select('*').eq('estado', 'aprobado').gte('fecha', desde).lte('fecha', hasta).order('fecha'),
    supabase.from('productos').select('id,nombre_comercial,sabor_id,gramaje_g'),
    supabase.from('produccion_consumos').select('registro_id,cantidad,teorico'),
    supabase.from('registro_maquinas').select('registro_id,maquina_id'),
    supabase.from('produccion_ordenes').select('id,unidades_plan'),
    supabase.from('v_costos_productos').select('producto_id,unidades_parada,costo_unitario')
  ])
  const prods = new Map((p.data || []).map(x => [x.id, x]))
  const cons = new Map<string, { real: number; teo: number }>()
  for (const x of c.data || []) { if (x.teorico == null) continue; const v = cons.get(x.registro_id) || { real: 0, teo: 0 }; v.real += Number(x.cantidad); v.teo += Number(x.teorico); cons.set(x.registro_id, v) }
  const maq = new Map<string, string[]>()
  for (const x of m.data || []) maq.set(x.registro_id, [...(maq.get(x.registro_id) || []), x.maquina_id])
  const planes = new Map((o.data || []).map(x => [x.id, Number(x.unidades_plan)]))
  const costos = new Map((k.data || []).map(x => [x.producto_id, x]))
  return (r.data || []).map(x => {
    const pr = prods.get(x.producto_id)
    const min = x.hora_inicio && x.hora_fin ? minutosEntre(x.hora_inicio, x.hora_fin) : 0
    const horas = min > 0 ? min / 60 : null
    const personas = contarPersonas(x.personal)
    const cs = cons.get(x.id)
    const ck = costos.get(x.producto_id)
    const total = x.unidades + x.merma_unidades
    return {
      id: x.id, fecha: x.fecha, producto_id: x.producto_id, producto: pr?.nombre_comercial || '—', sabor_id: pr?.sabor_id || null, gramaje: pr?.gramaje_g || null,
      paradas: Number(x.paradas), unidades: x.unidades, merma: x.merma_unidades, kg: x.kg != null ? Number(x.kg) : (pr?.gramaje_g ? x.unidades * pr.gramaje_g / 1000 : null),
      horas, personas, maquinas: maq.get(x.id) || [], esperadoParada: ck?.unidades_parada ? Number(ck.unidades_parada) : null, plan: x.orden_id ? planes.get(x.orden_id) ?? null : null,
      uParada: x.unidades / Number(x.paradas), mermaPct: total ? x.merma_unidades / total * 100 : 0,
      kgHora: horas && x.kg != null ? Number(x.kg) / horas : horas && pr?.gramaje_g ? x.unidades * pr.gramaje_g / 1000 / horas : null,
      uHoraPersona: horas ? x.unidades / (horas * personas) : null,
      consumoPct: cs && cs.teo > 0 ? (cs.real / cs.teo - 1) * 100 : null,
      costoUnit: ck?.costo_unitario != null ? Number(ck.costo_unitario) : null, lote: x.lote
    }
  })
}

export const promedio = (v: (number | null)[]) => { const a = v.filter((x): x is number => x != null && isFinite(x)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null }
export const desviacion = (v: (number | null)[]) => {
  const a = v.filter((x): x is number => x != null && isFinite(x)); if (a.length < 2) return null
  const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1))
}
/** Semáforo de un valor frente a lo esperado; "mayorEsMejor" indica el sentido */
export function semaforo(valor: number | null, esperado: number | null, verde: number, amarillo: number, mayorEsMejor = true): Semaforo {
  if (valor == null || esperado == null || esperado === 0) return 'sin'
  const d = (valor - esperado) / Math.abs(esperado) * 100
  const malo = mayorEsMejor ? -d : d
  if (malo <= verde) return 'verde'
  if (malo <= amarillo) return 'amarillo'
  return 'rojo'
}
/** Semáforo para valores en puntos (merma %, sobreconsumo %): compara puntos de diferencia */
export function semaforoPuntos(valor: number | null, esperado: number, verde: number, amarillo: number): Semaforo {
  if (valor == null) return 'sin'
  const d = valor - esperado
  return d <= verde ? 'verde' : d <= amarillo ? 'amarillo' : 'rojo'
}
export const SEM_TXT: Record<Semaforo, string> = { verde: 'Estable', amarillo: 'Seguimiento', rojo: 'Desviación', sin: 'Sin datos' }
export const SEM_CLASE: Record<Semaforo, string> = { verde: 'ok', amarillo: 'aviso', rojo: 'falta', sin: '' }
