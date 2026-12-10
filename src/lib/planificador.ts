// Motor de planificación de producción (punto 9 de los requerimientos).
// Reparte lo que hay que fabricar en los días de producción, agrupando por sabor,
// respetando el máximo de sabores por día, la capacidad de paradas y las horas del personal,
// y priorizando las fechas de entrega (se produce como máximo hasta el día anterior).

export type Demanda = { producto_id: string; unidades: number; limite: string; motivo: string }
export type ProdPlan = { id: string; nombre: string; sabor_id: string | null; sabor: string; upp: number; version_id: string | null }
export type DiaPlan = { fecha: string; capacidad: number; motivoCap: string }
export type Asignacion = { fecha: string; producto_id: string; paradas: number; unidades: number; motivo: string; atrasado: boolean; limite: string }
export type Problema = { tipo: 'sin_receta' | 'sin_capacidad' | 'atrasado' | 'material'; texto: string }
export type Plan = { asignaciones: Asignacion[]; problemas: Problema[]; dias: (DiaPlan & { usadas: number; sabores: string[] })[] }

export function planificar(o: {
  demandas: Demanda[]; productos: ProdPlan[]; dias: DiaPlan[]; maxSabores: number; saboresPreferidos: number
}): Plan {
  const problemas: Problema[] = []
  const dias = o.dias.map(d => ({ ...d, usadas: 0, sabores: [] as string[] }))
  const asignaciones: Asignacion[] = []
  const prod = new Map(o.productos.map(p => [p.id, p]))

  // Una tarea por producto: suma lo pedido y toma la fecha límite más próxima
  const tareas = new Map<string, { p: ProdPlan; unidades: number; limite: string; motivos: Set<string> }>()
  for (const d of o.demandas) {
    if (d.unidades <= 0) continue
    const p = prod.get(d.producto_id)
    if (!p) continue
    const t = tareas.get(p.id) || { p, unidades: 0, limite: d.limite, motivos: new Set<string>() }
    t.unidades += d.unidades
    if (d.limite < t.limite) t.limite = d.limite
    t.motivos.add(d.motivo)
    tareas.set(p.id, t)
  }

  // Ordenar por sabor (el sabor con la entrega más urgente primero) y luego por fecha límite
  const lista = [...tareas.values()]
  const urgSabor = new Map<string, string>()
  for (const t of lista) { const k = t.p.sabor_id || t.p.id; if (!urgSabor.has(k) || t.limite < urgSabor.get(k)!) urgSabor.set(k, t.limite) }
  lista.sort((a, b) => {
    const ka = a.p.sabor_id || a.p.id, kb = b.p.sabor_id || b.p.id
    return urgSabor.get(ka)!.localeCompare(urgSabor.get(kb)!) || ka.localeCompare(kb) || a.limite.localeCompare(b.limite)
  })

  for (const t of lista) {
    const { p } = t
    if (!p.upp || !p.version_id) {
      problemas.push({ tipo: 'sin_receta', texto: `${p.nombre}: faltan ${t.unidades} unidades pero no tiene receta vigente o gramaje; no se puede calcular cuántas paradas hacen falta.` })
      continue
    }
    const sabor = p.sabor_id || p.id
    let resto = Math.ceil(t.unidades / p.upp)
    const motivo = [...t.motivos].join(' · ')
    const usar = (d: typeof dias[number], atrasado: boolean) => {
      const toma = Math.min(resto, d.capacidad - d.usadas)
      if (toma <= 0) return
      d.usadas += toma
      if (!d.sabores.includes(sabor)) d.sabores.push(sabor)
      const previa = asignaciones.find(a => a.fecha === d.fecha && a.producto_id === p.id)
      if (previa) { previa.paradas += toma; previa.unidades += toma * p.upp }
      else asignaciones.push({ fecha: d.fecha, producto_id: p.id, paradas: toma, unidades: toma * p.upp, motivo, atrasado, limite: t.limite })
      resto -= toma
    }
    const cabe = (d: typeof dias[number], tope: number) => d.usadas < d.capacidad && (d.sabores.includes(sabor) || d.sabores.length < tope)
    // 1) días a tiempo: primero donde ya está el sabor o con pocos sabores; luego hasta el máximo permitido
    for (const tope of [o.saboresPreferidos, o.maxSabores])
      for (const d of dias) { if (resto <= 0) break; if (d.fecha <= t.limite && cabe(d, tope)) usar(d, false) }
    // 2) si no alcanza, días posteriores (quedará atrasado)
    if (resto > 0) {
      for (const d of dias) { if (resto <= 0) break; if (d.fecha > t.limite && cabe(d, o.maxSabores)) usar(d, true) }
      if (asignaciones.some(a => a.producto_id === p.id && a.atrasado))
        problemas.push({ tipo: 'atrasado', texto: `${p.nombre}: no alcanza a estar listo antes del ${t.limite}; parte se produce después.` })
    }
    if (resto > 0) problemas.push({ tipo: 'sin_capacidad', texto: `${p.nombre}: faltan ${resto} paradas (${resto * p.upp} unidades) que no caben en las semanas planificadas.` })
  }
  asignaciones.sort((a, b) => a.fecha.localeCompare(b.fecha) || (prod.get(a.producto_id)?.sabor || '').localeCompare(prod.get(b.producto_id)?.sabor || ''))
  return { asignaciones, problemas, dias }
}

/** Revisa si los materiales alcanzan día por día; devuelve problemas */
export function revisarMateriales(necesidad: { fecha: string; consumo: Record<string, number> }[],
  disponible: Record<string, number>, nombre: (id: string) => string, unidad: (id: string) => string): Problema[] {
  const usado: Record<string, number> = {}
  const falta: Record<string, { fecha: string; cant: number }> = {}
  for (const n of [...necesidad].sort((a, b) => a.fecha.localeCompare(b.fecha)))
    for (const [m, q] of Object.entries(n.consumo)) {
      usado[m] = (usado[m] || 0) + q
      const f = usado[m] - (disponible[m] || 0)
      if (f > 0.0005) falta[m] = { fecha: falta[m]?.fecha || n.fecha, cant: f }
    }
  return Object.entries(falta).map(([m, f]) => ({
    tipo: 'material' as const,
    texto: `${nombre(m)}: faltan ${new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 }).format(f.cant)} ${unidad(m)} (desde el ${f.fecha}). Pídelo en Compras → Sugeridos.`
  }))
}
