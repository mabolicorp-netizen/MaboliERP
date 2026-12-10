// Gráficos SVG simples (sirven en pantalla y en los PDF imprimibles)
export const COLORES = ['#6B4A3A', '#E8A598', '#8FC1A9', '#E9C46A', '#9DB4D9', '#C8A2C8']
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const corto = (n: number) => Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(Math.abs(n) >= 10000 ? 0 : 1)}k` : `${Math.round(n * 100) / 100}`

/** Barras agrupadas: etiquetas en X y una o más series */
export function svgBarras(etiquetas: string[], series: { nombre: string; valores: (number | null)[] }[], alto = 220, ancho = 640) {
  const izq = 46, abajo = 28, arriba = 22
  const vals = series.flatMap(s => s.valores.map(v => v ?? 0))
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals)
  const h = alto - abajo - arriba, w = ancho - izq - 8
  const y = (v: number) => arriba + h - (v - min) / (max - min) * h
  const grupo = w / Math.max(1, etiquetas.length), bw = Math.max(4, grupo * 0.8 / series.length)
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" style="font:11px system-ui,sans-serif">`
  for (let i = 0; i <= 4; i++) { const v = min + (max - min) * i / 4; s += `<line x1="${izq}" x2="${ancho - 8}" y1="${y(v)}" y2="${y(v)}" stroke="#eee"/><text x="${izq - 4}" y="${y(v) + 4}" text-anchor="end" fill="#888">${corto(v)}</text>` }
  etiquetas.forEach((e, i) => {
    series.forEach((se, k) => { const v = se.valores[i] ?? 0; const x = izq + i * grupo + grupo * 0.1 + k * bw
      s += `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="${bw - 1}" height="${Math.abs(y(v) - y(0))}" fill="${COLORES[k % COLORES.length]}" rx="2"><title>${esc(se.nombre)}: ${v}</title></rect>` })
    s += `<text x="${izq + i * grupo + grupo / 2}" y="${alto - 10}" text-anchor="middle" fill="#555">${esc(e)}</text>`
  })
  series.forEach((se, k) => { s += `<rect x="${izq + k * 120}" y="4" width="10" height="10" fill="${COLORES[k % COLORES.length]}"/><text x="${izq + k * 120 + 14}" y="13" fill="#555">${esc(se.nombre)}</text>` })
  return s + '</svg>'
}

/** Líneas: X numérico o etiquetas */
export function svgLineas(etiquetas: string[], series: { nombre: string; valores: (number | null)[] }[], alto = 220, ancho = 640, lineaCero = true) {
  const izq = 50, abajo = 28, arriba = 22
  const vals = series.flatMap(s => s.valores.filter((v): v is number => v != null))
  const max = Math.max(1, ...vals), min = Math.min(lineaCero ? 0 : Infinity, ...vals)
  const h = alto - abajo - arriba, w = ancho - izq - 10
  const x = (i: number) => izq + (etiquetas.length > 1 ? i / (etiquetas.length - 1) * w : w / 2)
  const y = (v: number) => arriba + h - (v - min) / ((max - min) || 1) * h
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" style="font:11px system-ui,sans-serif">`
  for (let i = 0; i <= 4; i++) { const v = min + (max - min) * i / 4; s += `<line x1="${izq}" x2="${ancho - 10}" y1="${y(v)}" y2="${y(v)}" stroke="#eee"/><text x="${izq - 4}" y="${y(v) + 4}" text-anchor="end" fill="#888">${corto(v)}</text>` }
  if (min < 0) s += `<line x1="${izq}" x2="${ancho - 10}" y1="${y(0)}" y2="${y(0)}" stroke="#c0392b" stroke-dasharray="4 3"/>`
  const paso = Math.ceil(etiquetas.length / 8)
  etiquetas.forEach((e, i) => { if (i % paso === 0 || i === etiquetas.length - 1) s += `<text x="${x(i)}" y="${alto - 10}" text-anchor="middle" fill="#555">${esc(e)}</text>` })
  series.forEach((se, k) => {
    const pts = se.valores.map((v, i) => v == null ? null : `${x(i)},${y(v)}`).filter(Boolean).join(' ')
    s += `<polyline points="${pts}" fill="none" stroke="${COLORES[k % COLORES.length]}" stroke-width="2.5"/>`
    s += `<rect x="${izq + k * 130}" y="4" width="10" height="10" fill="${COLORES[k % COLORES.length]}"/><text x="${izq + k * 130 + 14}" y="13" fill="#555">${esc(se.nombre)}</text>`
  })
  return s + '</svg>'
}
