import { supabase } from './supabase'

export type Cuenta = { id: string; nombre: string; tipo: string; banco: string | null; numero: string | null; activo: boolean; saldo_inicial: number; saldo: number; saldo_conciliado: number }
export type Categoria = { id: string; nombre: string; tipo: 'ingreso' | 'egreso'; grupo: string; fijo: boolean; activo: boolean }
export type Mov = {
  id: string; fecha: string; tipo: 'ingreso' | 'egreso' | 'transferencia'; cuenta_id: string; cuenta_destino_id: string | null; categoria_id: string | null
  concepto: string; valor: number; metodo: string; comprobante: string | null; comprobante_path: string | null; responsable: string | null; es_personal: boolean
  origen: string; reverso_de: string | null; reversado: boolean; motivo_reverso: string | null; conciliado: boolean; creado: string
}
export type Factura = {
  id: string; numero: string; pedido_id: string | null; cadena_id: string; sucursal_id: string | null; fecha_emision: string; fecha_vencimiento: string
  subtotal: number; iva: number; total: number; retencion_renta: number; retencion_iva: number; anulada: boolean; notas: string | null; es_prueba: boolean
  cadena_nombre: string; sucursal_nombre: string | null; pedido_numero: string | null; notas_credito: number; cobrado: number; en_transito: number
  saldo: number; estado: string; dias_vencida: number
}
export type Cheque = {
  id: string; numero: string; banco: string; emisor: string; valor: number; fecha_emision: string | null; fecha_cobro: string | null; estado: string
  cuenta_id: string | null; fecha_deposito: string | null; fecha_acreditado: string | null; motivo: string | null; notas: string | null; creado: string
}
export type Fondo = { id: string; nombre: string; prioridad: number; objetivo_mensual: number; porcentaje_excedente: number; categoria_id: string | null; activo: boolean; reservado: number; asignado_mes: number; usado_mes: number }
export type CxP = {
  id: string; proveedor_id: string | null; acreedor: string | null; concepto: string; categoria_id: string; documento: string | null; documento_path: string | null
  fecha_emision: string; fecha_vencimiento: string; valor: number; recepcion_id: string | null; anulada: boolean; notas: string | null
  acreedor_nombre: string; categoria: string; pagado: number; por_aprobar: number; saldo: number; estado: string
}

export const TIPO_CUENTA: Record<string, string> = { banco: 'Banco', efectivo: 'Efectivo', caja_chica: 'Caja chica', otra: 'Otra' }
export const METODO: Record<string, string> = { transferencia: 'Transferencia', deposito: 'Depósito', efectivo: 'Efectivo', cheque: 'Cheque', compensacion: 'Compensación', tarjeta: 'Tarjeta', otro: 'Otro' }
export const GRUPO: Record<string, string> = { ventas: 'Ventas', produccion: 'Producción', operativo: 'Operativo', personal: 'Personal', impuestos: 'Impuestos', financiero: 'Financiero', propietaria: 'Propietaria (empresa)', personal_propietaria: 'Gasto personal de la propietaria', otro: 'Otro' }
export const ESTADO_FAC: Record<string, string> = { por_cobrar: 'Por cobrar', parcial: 'Cobro parcial', vencida: 'Vencida', cobrada: 'Cobrada', anulada: 'Anulada' }
export const ESTADO_CXP: Record<string, string> = { por_pagar: 'Por pagar', parcial: 'Pago parcial', vencida: 'Vencida', pagada: 'Pagada', anulada: 'Anulada' }
export const ESTADO_CH: Record<string, string> = { anunciado: 'Anunciado', recibido: 'Recibido', depositado: 'Depositado', acreditado: 'Acreditado', devuelto: 'Devuelto', anulado: 'Anulado', reemplazado: 'Reemplazado' }
export const CLASE_ESTADO: Record<string, string> = {
  cobrada: 'ok', pagada: 'ok', acreditado: 'ok', aprobado: 'ok', pagado: 'ok',
  parcial: 'aviso', depositado: 'aviso', recibido: 'aviso', por_aprobar: 'aviso', borrador: 'aviso', anunciado: 'aviso',
  vencida: 'falta', devuelto: 'falta', rechazado: 'falta', anulada: 'cancelado', anulado: 'cancelado', reemplazado: 'cancelado'
}

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const suma = <T,>(arr: T[], f: (x: T) => number) => r2(arr.reduce((a, x) => a + (Number(f(x)) || 0), 0))
export const mesActual = (h: string) => h.slice(0, 7)
export const finMes = (mes: string) => { const [y, m] = mes.split('-').map(Number); const d = new Date(y, m, 0); return `${mes}-${String(d.getDate()).padStart(2, '0')}` }
export const nombreMes = (mes: string) => new Date(`${mes}-15T12:00:00`).toLocaleDateString('es-EC', { month: 'long', year: 'numeric' })

export async function cargarCuentas(soloActivas = false) {
  let q = supabase.from('v_saldos').select('*').order('nombre')
  if (soloActivas) q = q.eq('activo', true)
  const { data } = await q
  return (data || []) as Cuenta[]
}
export async function cargarCategorias() {
  const { data } = await supabase.from('categorias_financieras').select('*').order('nombre')
  return (data || []) as Categoria[]
}

/** Sube un comprobante (PDF o foto) a la carpeta privada finanzas/ y devuelve la ruta */
export async function subirComprobante(archivo: File, carpeta: string) {
  if (archivo.size > 5 * 1024 * 1024) throw new Error('El archivo pesa más de 5 MB.')
  const ext = (archivo.name.split('.').pop() || 'pdf').toLowerCase()
  const path = `finanzas/${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('documentos').upload(path, archivo, { contentType: archivo.type })
  if (error) throw error
  return path
}
export async function abrirComprobante(path: string) {
  const { data } = await supabase.storage.from('documentos').createSignedUrl(path, 120)
  if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
}

/** Ventana imprimible (el usuario la guarda como PDF desde el navegador) */
export function imprimir(titulo: string, cuerpo: string) {
  const w = window.open('', '_blank')
  if (!w) return
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${titulo}</title><style>
    body{font-family:system-ui,sans-serif;color:#3b2a20;margin:28px;font-size:14px}
    h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}
    table{width:100%;border-collapse:collapse;margin-top:8px}td,th{padding:5px 6px;border-bottom:1px solid #ddd;text-align:left}
    td.n,th.n{text-align:right}tr.total td{font-weight:700;border-top:2px solid #3b2a20}.firma{margin-top:60px;display:flex;gap:60px}
    .firma div{border-top:1px solid #3b2a20;padding-top:4px;min-width:200px;text-align:center}.nota{color:#777;font-size:12px}
  </style></head><body>${cuerpo}<script>print()</script></body></html>`)
  w.document.close()
}
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

/** Exporta filas a CSV (se abre en Excel) */
export function descargarCSV(nombre: string, filas: (string | number | null)[][]) {
  const csv = filas.map(f => f.map(v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }).join(';')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
  a.download = nombre; a.click(); URL.revokeObjectURL(a.href)
}
