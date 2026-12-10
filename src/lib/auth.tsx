import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, configurado } from './supabase'

export type Perfil = { id: string; nombre: string; email: string | null; rol: string; activo: boolean }
type Permisos = Record<string, { leer: boolean; escribir: boolean }>
type Ctx = {
  cargando: boolean
  session: Session | null
  perfil: Perfil | null
  esAdmin: boolean
  puede: (modulo: string, escribir?: boolean) => boolean
  recargar: () => Promise<void>
  salir: () => Promise<void>
}

const AuthCtx = createContext<Ctx>(null as unknown as Ctx)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [permisos, setPermisos] = useState<Permisos>({})
  const [cargando, setCargando] = useState(configurado)

  const cargarPerfil = useCallback(async (s: Session | null) => {
    if (!s) { setPerfil(null); setPermisos({}); setCargando(false); return }
    const { data: p, error } = await supabase.from('perfiles').select('id,nombre,email,rol,activo').eq('id', s.user.id).maybeSingle()
    const CL = `maboli-perfil-${s.user.id}`
    if (error && !navigator.onLine || (error && /fetch|network/i.test(error.message))) {
      // Sin internet: se usa el perfil y los permisos guardados en la última conexión
      const g = JSON.parse(localStorage.getItem(CL) || 'null') as { perfil: Perfil; permisos: Permisos } | null
      if (g) { setPerfil(g.perfil); setPermisos(g.permisos); setCargando(false); return }
    }
    setPerfil(p as Perfil | null)
    const map: Permisos = {}
    if (p) {
      const [{ data: rp }, { data: up }] = await Promise.all([
        supabase.from('rol_permisos').select('modulo,leer,escribir').eq('rol', p.rol),
        supabase.from('usuario_permisos').select('modulo,leer,escribir').eq('usuario', p.id)
      ])
      for (const r of rp || []) map[r.modulo] = { leer: r.leer, escribir: r.escribir }
      for (const r of up || []) map[r.modulo] = { leer: r.leer, escribir: r.escribir }
    }
    setPermisos(map)
    if (p) localStorage.setItem(CL, JSON.stringify({ perfil: p, permisos: map }))
    else localStorage.removeItem(CL)
    setCargando(false)
  }, [])

  useEffect(() => {
    if (!configurado) return
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); cargarPerfil(data.session) })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); cargarPerfil(s) })
    return () => sub.subscription.unsubscribe()
  }, [cargarPerfil])

  const esAdmin = !!perfil && perfil.activo && perfil.rol === 'admin'
  // La interfaz sólo oculta opciones; la base de datos aplica los permisos de verdad.
  const puede = (modulo: string, escribir = false) =>
    esAdmin || (!!perfil?.activo && !!permisos[modulo]?.leer && (!escribir || !!permisos[modulo]?.escribir))

  return (
    <AuthCtx.Provider value={{
      cargando, session, perfil, esAdmin, puede,
      recargar: () => cargarPerfil(session),
      salir: async () => { await supabase.auth.signOut(); try { await caches.delete('maboli-datos') } catch { /* sin caché */ } }
    }}>
      {children}
    </AuthCtx.Provider>
  )
}
