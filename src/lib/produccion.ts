import { supabase } from './supabase'

/** Parámetros generales como objeto { clave: valor } */
export async function cargarParametros(): Promise<Record<string, unknown>> {
  const { data } = await supabase.from('parametros').select('clave,valor')
  return Object.fromEntries((data || []).map(r => [r.clave, r.valor]))
}
export const pNum = (p: Record<string, unknown>, clave: string, def: number) => {
  const v = Number(p[clave]); return Number.isFinite(v) && v > 0 ? v : def
}

export type Ingrediente = { version_id: string; material_id: string; cantidad: number }
export type Empaque = { producto_id: string; material_id: string; cantidad_por_unidad: number }

/** Ingredientes de recetas y empaques por producto (para consumos teóricos) */
export async function cargarFormulas() {
  const [a, b] = await Promise.all([
    supabase.from('receta_ingredientes').select('version_id,material_id,cantidad'),
    supabase.from('producto_empaques').select('producto_id,material_id,cantidad_por_unidad')
  ])
  return { ingredientes: (a.data || []) as Ingrediente[], empaques: (b.data || []) as Empaque[] }
}

/** Consumo teórico: ingredientes × paradas + empaques × unidades */
export function consumoTeorico(f: { ingredientes: Ingrediente[]; empaques: Empaque[] },
  version_id: string | null, producto_id: string, paradas: number, unidades: number): Record<string, number> {
  const r: Record<string, number> = {}
  if (version_id) for (const i of f.ingredientes) if (i.version_id === version_id) r[i.material_id] = (r[i.material_id] || 0) + Number(i.cantidad) * paradas
  for (const e of f.empaques) if (e.producto_id === producto_id) r[e.material_id] = (r[e.material_id] || 0) + Number(e.cantidad_por_unidad) * unidades
  return r
}

export const ESTADO_ORDEN: Record<string, string> = {
  planificada: 'Planificada', aprobada: 'Aprobada', en_proceso: 'En proceso', terminada: 'Terminada', cancelada: 'Cancelada'
}
export const ESTADO_REG: Record<string, string> = { pendiente: 'Por aprobar', aprobado: 'Aprobado', rechazado: 'Rechazado' }
export const ESTADO_OC: Record<string, string> = { borrador: 'Borrador', enviada: 'Enviada', parcial: 'Recibida en parte', recibida: 'Recibida', cancelada: 'Cancelada' }

/** Minutos entre dos horas "HH:MM[:SS]" */
export const minutosEntre = (a: string, b: string) => {
  const m = (s: string) => { const [h, mi] = s.split(':').map(Number); return h * 60 + mi }
  return Math.max(0, m(b) - m(a))
}
export const horas = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')} min`
export const hora = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
