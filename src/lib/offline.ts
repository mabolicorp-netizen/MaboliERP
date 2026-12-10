import { useEffect, useState } from 'react'
import { supabase, errorTexto } from './supabase'

/* Trabajo sin conexión (puntos 2 y 30): las operaciones de campo y planta se guardan en
   IndexedDB cuando no hay internet y se envían solas al volver la señal.
   Cada operación lleva identificadores creados en el celular, así reenviarla no duplica nada.
   Sólo se guardan datos operativos (marcaciones, producción, visitas), nunca finanzas. */

export type Paso =
  | { t: 'upsert'; tabla: string; filas: Record<string, unknown>[]; conflicto?: string; ignorar?: boolean }
  | { t: 'rpc'; fn: string; args: Record<string, unknown>; ignorarError?: string }
type Pendiente = { id: string; etiqueta: string; creado: string; pasos: Paso[]; hechos: number; error?: string }

const DB = 'maboli-offline', STORE = 'pendientes'
function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error)
  })
}
async function tx<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir()
  return new Promise((ok, mal) => { const t = db.transaction(STORE, modo); const r = f(t.objectStore(STORE)); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error) })
}
export const listarPendientes = () => tx<Pendiente[]>('readonly', s => s.getAll() as IDBRequest<Pendiente[]>).then(l => l.sort((a, b) => a.creado.localeCompare(b.creado))).catch(() => [] as Pendiente[])
const guardarP = (p: Pendiente) => tx('readwrite', s => s.put(p))
export const descartarPendiente = (id: string) => tx('readwrite', s => s.delete(id)).then(avisar)

const oyentes = new Set<() => void>()
function avisar() { oyentes.forEach(f => f()) }

/** ¿El error es de red (sin internet) y no del servidor? */
export const esErrorRed = (e: unknown) => {
  const t = errorTexto(e)
  return !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed|fetch|conexi/i.test(t)
}

async function correrPaso(p: Paso) {
  if (p.t === 'upsert') {
    const { error } = await supabase.from(p.tabla).upsert(p.filas, { onConflict: p.conflicto, ignoreDuplicates: p.ignorar ?? true })
    if (error) throw error
  } else {
    const { error } = await supabase.rpc(p.fn, p.args)
    if (error && !(p.ignorarError && new RegExp(p.ignorarError, 'i').test(error.message))) throw error
  }
}

/** Ejecuta los pasos; si no hay internet, los deja en cola. Devuelve 'enviado' o 'en_cola'. Los errores del servidor se lanzan. */
export async function ejecutar(etiqueta: string, pasos: Paso[]): Promise<'enviado' | 'en_cola'> {
  const p: Pendiente = { id: crypto.randomUUID(), etiqueta, creado: new Date().toISOString(), pasos, hechos: 0 }
  if (navigator.onLine) {
    try { for (; p.hechos < pasos.length; p.hechos++) await correrPaso(pasos[p.hechos]); return 'enviado' }
    catch (e) { if (!esErrorRed(e)) throw e }
  }
  await guardarP(p); avisar()
  return 'en_cola'
}

let sincronizando = false
/** Envía lo pendiente en orden. Un error del servidor queda anotado para revisarlo. */
export async function sincronizar() {
  if (sincronizando || !navigator.onLine) return
  sincronizando = true
  try {
    for (const p of await listarPendientes()) {
      if (p.error) continue
      try { for (; p.hechos < p.pasos.length; p.hechos++) await correrPaso(p.pasos[p.hechos]); await descartarPendiente(p.id) }
      catch (e) { if (esErrorRed(e)) { await guardarP(p); break } p.error = errorTexto(e); await guardarP(p) }
    }
  } finally { sincronizando = false; avisar() }
}
export async function reintentar(id: string) {
  const l = await listarPendientes(); const p = l.find(x => x.id === id); if (!p) return
  delete p.error; await guardarP(p); await sincronizar()
}

let iniciado = false
export function iniciarSincronizacion() {
  if (iniciado) return; iniciado = true
  window.addEventListener('online', () => { avisar(); sincronizar() })
  window.addEventListener('offline', avisar)
  setInterval(sincronizar, 60_000)
  sincronizar()
}

/** Estado de conexión y cola para mostrar en pantalla */
export function useConexion() {
  const [estado, setEstado] = useState({ enLinea: navigator.onLine, pendientes: [] as Pendiente[] })
  useEffect(() => {
    const f = () => listarPendientes().then(p => setEstado({ enLinea: navigator.onLine, pendientes: p }))
    oyentes.add(f); f(); return () => { oyentes.delete(f) }
  }, [])
  return estado
}
