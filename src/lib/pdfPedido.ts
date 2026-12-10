// Lectura de órdenes de compra en PDF (pensado para Conorque / Tiendas del Sur, sirve para otras cadenas).
// Todo se hace en el navegador: el PDF no se sube a ningún servidor.

export type CodigoConocido = { producto_id: string; codigo_comercial: string | null; precio: number | null }
export type LineaLeida = { producto_id: string; codigo: string; cantidad: number; precio: number | null; texto: string; almacen: string | null }
export type LineaDesconocida = { codigo: string; cantidad: number | null; precio: number | null; texto: string; descripcion: string | null; almacen: string | null }
export type OrdenLeida = {
  hash: string; numero: string | null; fechaPedido: string | null; fechaEntrega: string | null; ivaPct: number | null
  cadenaTexto: string; lineas: LineaLeida[]; desconocidas: LineaDesconocida[]; texto: string[]
}

// Fila de la orden de Conorque: "# Código  Descripción  Almacén  U.M  Cant.  Precio  Total"
const FILA_CONORQUE = /^\s*\d+\s+(\d{6,14})\s{3,}(.+?)\s{3,}(.+?)\s{3,}([A-Za-zÁÉÍÓÚáéíóú.]+)\s{3,}([\d.,]+)\s{3,}([\d.,]+)\s{3,}([\d.,]+)\s*$/

export async function huella(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Extrae el texto del PDF reconstruyendo las filas por su posición vertical */
export async function textoPdf(buf: ArrayBuffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise
  const filas: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const c = await page.getTextContent()
    const items = (c.items as { str: string; transform: number[]; width: number }[]).filter(i => i.str && i.str.trim())
    const grupos: { y: number; partes: { x: number; fin: number; s: string }[] }[] = []
    for (const it of items) {
      const y = it.transform[5], x = it.transform[4]
      let g = grupos.find(gr => Math.abs(gr.y - y) < 3)
      if (!g) { g = { y, partes: [] }; grupos.push(g) }
      g.partes.push({ x, fin: x + (it.width || 0), s: it.str })
    }
    grupos.sort((a, b) => b.y - a.y)
    for (const g of grupos) {
      g.partes.sort((a, b) => a.x - b.x)
      let linea = '', fin = -1
      for (const p of g.partes) {
        linea += (fin < 0 ? '' : p.x - fin > 12 ? '   ' : p.x - fin > 1.5 ? ' ' : '') + p.s
        fin = p.fin
      }
      filas.push(linea.replace(/\s+$/, ''))
    }
  }
  return filas
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** "1.234,56" / "1,234.56" / "12,5" / "12.50" → número */
export function aNumero(t: string): number | null {
  const s = t.replace(/[$\s]/g, '')
  if (!/^-?\d[\d.,]*$/.test(s)) return null
  const ult = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','))
  if (ult < 0) return Number(s)
  const dec = s.length - ult - 1
  const sep = s[ult]
  const otros = s.slice(0, ult).replace(/[.,]/g, '')
  // "1,000" o "1.000" sin otro separador: si son 3 decimales exactos lo tomamos como miles
  if (dec === 3 && !s.slice(0, ult).match(/[.,]/) && sep === ',') return Number(otros + s.slice(ult + 1))
  return Number(`${otros}.${s.slice(ult + 1)}`)
}

const MESES: Record<string, number> = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, jan: 1, apr: 4, aug: 8, dec: 12 }
function fechas(linea: string): string[] {
  const r: string[] = []
  const iso = (y: number, m: number, d: number) => (y < 100 ? 2000 + y : y) + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0')
  for (const m of linea.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) r.push(iso(+m[1], +m[2], +m[3]))
  for (const m of linea.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/g)) if (+m[2] <= 12) r.push(iso(+m[3], +m[2], +m[1]))
  for (const m of linea.matchAll(/\b(\d{1,2})[-/ ]([A-Za-z]{3})[a-z]*[-/ .]+(\d{2,4})\b/g)) {
    const mes = MESES[sinAcentos(m[2]).slice(0, 3)]
    if (mes) r.push(iso(+m[3], mes, +m[1]))
  }
  return r
}

export function interpretar(texto: string[], hash: string, codigos: Map<string, CodigoConocido>): OrdenLeida {
  const todo = texto.join('\n')
  const numero =
    todo.match(/(?:orden\s+de\s+compra|orden\s+compra|o\.?\s?c\.?|pedido)\s*(?:n[°ºo.]*|#|nro\.?|numero|número)?\s*[:\-]?\s*([A-Z]{0,3}-?\d{4,})/i)?.[1] ||
    todo.match(/\b(?:n[°º]|nro\.?|no\.)\s*[:\-]?\s*(\d{5,})/i)?.[1] || null

  let fechaPedido: string | null = null, fechaEntrega: string | null = null
  const todas: string[] = []
  texto.forEach((l, i) => {
    const fs = fechas(l)
    todas.push(...fs)
    const sig = fechas(texto[i + 1] || '')
    if (/entrega|recepci[oó]n|llegada|cita/i.test(l)) fechaEntrega ||= fs[0] || sig[0] || null
    if (/emisi[oó]n|fecha\s*(de\s*)?(pedido|orden|elaboraci|documento)|^fecha\s*:/i.test(l)) fechaPedido ||= fs[0] || sig[0] || null
  })
  const ordenadas = [...new Set(todas)].sort()
  fechaPedido ||= ordenadas[0] || null
  fechaEntrega ||= ordenadas.find(f => !fechaPedido || f > fechaPedido) || null

  const lineas: LineaLeida[] = [], desconocidas: LineaDesconocida[] = []
  const buscar = (k: string) => codigos.get(k) || codigos.get(k.replace(/^0+/, ''))
  for (const l of texto) {
    const fc = l.match(FILA_CONORQUE)
    if (fc) {
      const [, cod, desc, alm, , qt, pr] = fc
      const cantidad = aNumero(qt), precio = aNumero(pr), c = buscar(cod)
      if (cantidad) {
        if (c) lineas.push({ producto_id: c.producto_id, codigo: c.codigo_comercial || cod, cantidad, precio: precio ?? c.precio, texto: l, almacen: alm.trim() })
        else desconocidas.push({ codigo: cod, cantidad, precio, texto: l, descripcion: desc.trim(), almacen: alm.trim() })
        continue
      }
    }
    const tokens = l.split(/\s+/).filter(Boolean)
    let encontrado: { k: string; c: CodigoConocido; i: number } | null = null
    tokens.forEach((t, i) => {
      if (encontrado) return
      const k = t.replace(/[^0-9A-Za-z-]/g, '').toUpperCase()
      const c = codigos.get(k) || codigos.get(k.replace(/^0+/, ''))
      if (k.length >= 3 && c) encontrado = { k, c, i }
    })
    const nums = tokens.map((t, i) => ({ i, t, n: aNumero(t) })).filter(x => x.n != null && (!encontrado || x.i !== encontrado.i)) as { i: number; t: string; n: number }[]
    const despues = encontrado ? nums.filter(x => x.i > (encontrado as { i: number }).i) : nums
    const { cantidad, precio } = cantidadPrecio(despues.length ? despues : nums)
    if (encontrado) {
      const e = encontrado as { k: string; c: CodigoConocido }
      if (cantidad) lineas.push({ producto_id: e.c.producto_id, codigo: e.c.codigo_comercial || e.k, cantidad, precio: precio ?? e.c.precio, texto: l, almacen: null })
    } else {
      const cod = tokens.find(t => /^\d{6,14}$/.test(t))
      if (cod && cantidad && nums.length >= 2) desconocidas.push({ codigo: cod, cantidad, precio, texto: l, descripcion: null, almacen: null })
    }
  }
  const cadenaTexto = sinAcentos(todo)
  const iva = todo.match(/IVA\s*\(?\s*(\d+(?:[.,]\d+)?)\s*%/i)
  const ivaPct = iva ? aNumero(iva[1]) : null
  return { hash, numero, fechaPedido, fechaEntrega, ivaPct, cadenaTexto, lineas, desconocidas, texto }
}

/** Busca cantidad × precio = total entre los números de la línea; si no, toma el primer entero y el primer decimal */
function cantidadPrecio(nums: { t: string; n: number }[]): { cantidad: number | null; precio: number | null } {
  for (let a = 0; a < nums.length; a++)
    for (let b = a + 1; b < nums.length; b++)
      for (let c = b + 1; c < nums.length; c++) {
        const q = nums[a].n, p = nums[b].n, t = nums[c].n
        if (q > 0 && Number.isInteger(q) && p > 0 && t > 0 && Math.abs(q * p - t) <= Math.max(0.02, t * 0.005)) return { cantidad: q, precio: p }
      }
  const entero = nums.find(x => Number.isInteger(x.n) && x.n > 0 && x.n < 100000 && !/[.,]\d{1,2}$/.test(x.t))
  const dec = nums.find(x => /[.,]\d{2,4}$/.test(x.t) && x !== entero)
  return { cantidad: entero?.n ?? null, precio: dec?.n ?? null }
}

export const normalizar = sinAcentos

/** Datos para crear un producto desde la descripción de la orden: "MERENGUE DE COCO MABOLI 20GR" */
export function productoDesdeTexto(desc: string) {
  const g = desc.match(/(\d+(?:[.,]\d+)?)\s*(?:G|GR|GRS|GRAMOS)\b/i)
  const limpio = desc.replace(/\bMABOLI\b/i, '').replace(/\s+/g, ' ').trim()
  const nombre = limpio.charAt(0).toUpperCase() + limpio.slice(1).toLowerCase().replace(/(\d)\s*gr?s?\b/, '$1 g')
  const categoria = /merengue/i.test(desc) ? 'Merengues' : /galleta/i.test(desc) ? 'Galletas' : null
  const sabor = desc.replace(/\bMABOLI\b.*$/i, '').replace(/^\s*(MERENGUES?|GALLETAS?)\s+(DE\s+)?/i, '').replace(/(\d+(?:[.,]\d+)?)\s*(G|GR|GRS)\b/i, '').trim()
  return { nombre, gramaje: g ? aNumero(g[1]) : null, categoria, sabor: sabor ? sabor.charAt(0).toUpperCase() + sabor.slice(1).toLowerCase() : null }
}
