// Lectura del "Reporte Ventas Detallado" del facturador (PDF). Todo se hace en el navegador.

export type LineaVenta = { linea: number; descripcion: string; cantidad: number; precio: number; descuento: number; iva_pct: number; subtotal: number; iva: number; total: number }
export type DocVenta = { numero: string; tipo: string; fecha: string; cliente: string; ruc: string | null; lineas: LineaVenta[]; total: number }
export type ReporteVentas = { desde: string | null; hasta: string | null; docs: DocVenta[]; totalReporte: number | null; avisos: string[] }

const CAB = /Fecha:\s*(\d{2})-(\d{2})-(\d{4})\s*\|\s*Documento:\s*(.+?)\s*\|\s*N°:\s*(\S+)\s*\|\s*Cliente:\s*(.+?)\s*$/
const num = (s: string) => Number(s.replace(/,/g, ''))
const esNum = (s: string) => /^-?[\d,]*\.?\d+$/.test(s)

/** Convierte las filas de texto del PDF en documentos con sus líneas */
export function leerVentas(filas: string[]): ReporteVentas {
  const docs: DocVenta[] = []; const avisos: string[] = []
  let cur: DocVenta | null = null, desde: string | null = null, hasta: string | null = null, totalReporte: number | null = null
  for (const f of filas) {
    const r = f.match(/Desde:\s*(\d{2})-(\d{2})-(\d{4}).*Hasta:\s*(\d{2})-(\d{2})-(\d{4})/)
    if (r) { desde = `${r[3]}-${r[2]}-${r[1]}`; hasta = `${r[6]}-${r[5]}-${r[4]}`; continue }
    const c = f.match(CAB)
    if (c) { cur = { numero: c[5], tipo: c[4].trim(), fecha: `${c[3]}-${c[2]}-${c[1]}`, cliente: c[6].trim(), ruc: null, lineas: [], total: 0 }; docs.push(cur); continue }
    if (/Identificaci[oó]n:/.test(f) && cur) { cur.ruc = f.split(/Identificaci[oó]n:/)[1].split('|')[0].trim() || null; continue }
    if (/Total final/.test(f)) { const t = f.trim().split(/\s+/).pop()!; if (esNum(t)) totalReporte = num(t); continue }
    if (/Totales documento/.test(f) && cur) { const t = f.trim().split(/\s+/).pop()!; if (esNum(t)) cur.total = num(t); continue }
    if (!cur || /Descripci[oó]n|Totales generales|Total (cantidad|descuento|subtotal|IVA)/.test(f)) continue
    const p = f.trim().split(/\s+/)
    if (p.length < 9) continue
    const cola = p.slice(-8)
    if (!cola.every(esNum)) continue
    const [cant, precio, desc, sub0, ivaPct, subIva, iva, total] = cola.map(num)
    cur.lineas.push({ linea: cur.lineas.length + 1, descripcion: p.slice(0, -8).join(' '), cantidad: cant, precio, descuento: desc,
      iva_pct: ivaPct, subtotal: Math.round((sub0 + subIva) * 100) / 100, iva, total })
  }
  for (const d of docs) {
    const s = d.lineas.reduce((a, l) => a + l.total, 0)
    if (!d.lineas.length) avisos.push(`El documento ${d.numero} no tiene productos legibles.`)
    else if (Math.abs(s - d.total) > 0.05) avisos.push(`El documento ${d.numero} no cuadra: líneas ${s.toFixed(2)} vs total ${d.total.toFixed(2)}.`)
  }
  return { desde, hasta, docs, totalReporte, avisos }
}

/** Texto comparable: mayúsculas, sin tildes, "20GR" = "20G", "COC" = "COCO", sin "DE"/"CON"/"SABOR" */
export function normalizarDescripcion(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/(\d+)\s*(GRS?|GR|G)\b/g, '$1G').replace(/\bGALLETAS\b/g, 'GALLETA').replace(/\bCOC\b/g, 'COCO')
    .replace(/\b(DE|CON|SABOR)\b/g, ' ').replace(/\s+/g, ' ').trim()
}
