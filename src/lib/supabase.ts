import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configurado = Boolean(url && key)
export const supabase = createClient(url || 'https://sin-configurar.supabase.co', key || 'sin-configurar', {
  auth: { persistSession: true, autoRefreshToken: true }
})

/** Mensaje de error legible en español */
export function errorTexto(e: unknown): string {
  const m = (e as { message?: string })?.message || String(e)
  if (/duplicate key|unique/i.test(m)) return 'Ya existe un registro con ese código o nombre.'
  if (/row-level security|permission denied/i.test(m)) return 'No tienes permiso para hacer este cambio.'
  if (/Invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.'
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión. Revisa tu internet e inténtalo de nuevo.'
  if (/check constraint/i.test(m)) return 'Algún valor no es válido (revisa números negativos o mínimos y máximos).'
  return m
}

export const hoy = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const fecha = (s?: string | null) => {
  if (!s) return '—'
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return `${d} ${MES[m - 1]} ${y}`
}
export const dinero = (n?: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n)
