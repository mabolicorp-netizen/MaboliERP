import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { FASE_LISTA, MENU } from '../lib/menu'
import { useAuth } from '../lib/auth'

export default function Layout({ children }: { children: ReactNode }) {
  const { perfil, puede, salir } = useAuth()
  const loc = useLocation()
  const [abierto, setAbierto] = useState(false)
  const grupoActual = MENU.find(g => g.items.some(i => i.ruta !== '/' && loc.pathname.startsWith(i.ruta)))?.titulo || 'Inicio'
  const [expandidos, setExpandidos] = useState<Record<string, boolean>>({ [grupoActual]: true })

  useEffect(() => { setAbierto(false); setExpandidos(e => ({ ...e, [grupoActual]: true })) }, [loc.pathname, grupoActual])

  return (
    <div className="app">
      <header className="barra">
        <button className="hamburguesa" onClick={() => setAbierto(a => !a)} aria-label="Abrir menú">☰</button>
        <div className="marca"><img src="/favicon.svg" alt="" /> <b>Maboli</b> <span>ERP</span></div>
        <div className="usuario">
          <span>{perfil?.nombre}</span>
          <button className="btn-claro" onClick={salir}>Salir</button>
        </div>
      </header>
      <nav className={`lateral ${abierto ? 'abierto' : ''}`} aria-label="Menú principal">
        {MENU.map(g => {
          const items = g.items.filter(i => i.modulo === 'dashboard' || puede(i.modulo))
          if (!items.length) return null
          const exp = !!expandidos[g.titulo]
          return (
            <div key={g.titulo} className="grupo">
              <button className="grupo-titulo" aria-expanded={exp}
                onClick={() => setExpandidos(e => ({ ...e, [g.titulo]: !exp }))}>
                {g.titulo}<span className="flecha">{exp ? '▾' : '▸'}</span>
              </button>
              {exp && items.map(i => (
                <NavLink key={i.ruta} to={i.ruta} end={i.ruta === '/'} className="enlace">
                  {i.titulo}{i.fase > FASE_LISTA && <em className="fase">F{i.fase}</em>}
                </NavLink>
              ))}
            </div>
          )
        })}
      </nav>
      {abierto && <div className="velo" onClick={() => setAbierto(false)} />}
      <main className="contenido">{children}</main>
    </div>
  )
}
