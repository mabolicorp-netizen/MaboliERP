import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { FASE_LISTA, MENU } from '../lib/menu'
import { useAuth } from '../lib/auth'
import { descartarPendiente, iniciarSincronizacion, reintentar, sincronizar, useConexion } from '../lib/offline'
import { Modal } from './ui'

export default function Layout({ children }: { children: ReactNode }) {
  const { perfil, puede, salir } = useAuth()
  const loc = useLocation()
  const [abierto, setAbierto] = useState(false)
  const grupoActual = MENU.find(g => g.items.some(i => i.ruta !== '/' && loc.pathname.startsWith(i.ruta)))?.titulo || 'Inicio'
  const [expandidos, setExpandidos] = useState<Record<string, boolean>>({ [grupoActual]: true })

  const con = useConexion()
  const [verCola, setVerCola] = useState(false)
  useEffect(() => { iniciarSincronizacion() }, [])
  useEffect(() => { setAbierto(false); setExpandidos(e => ({ ...e, [grupoActual]: true })) }, [loc.pathname, grupoActual])

  return (
    <div className="app">
      <header className="barra">
        <button className="hamburguesa" onClick={() => setAbierto(a => !a)} aria-label="Abrir menú">☰</button>
        <div className="marca"><img src="/favicon.svg" alt="" /> <b>Maboli</b> <span>ERP</span></div>
        {(!con.enLinea || con.pendientes.length > 0) && <button className={`conexion ${con.pendientes.some(p => p.error) ? 'error' : ''}`} onClick={() => setVerCola(true)}>
          {!con.enLinea ? 'Sin conexión' : 'Enviando'}{con.pendientes.length ? ` · ${con.pendientes.length} por enviar` : ''}</button>}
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
      <Modal titulo="Datos guardados en este equipo" abierto={verCola} cerrar={() => setVerCola(false)}>
        <p>{con.enLinea ? 'Hay internet: se envían solos.' : 'No hay internet. Lo que registres se guarda aquí y se envía solo cuando vuelva la señal. No cierres sesión mientras tanto.'}</p>
        {!con.pendientes.length ? <p className="nota">No hay nada pendiente.</p> : <ul className="alertas">{con.pendientes.map(p => <li key={p.id}>
          <span className={`estado ${p.error ? 'falta' : 'aviso'}`}>{p.error ? 'Rechazado' : 'Pendiente'}</span>
          <div><b>{p.etiqueta}</b><p>{new Date(p.creado).toLocaleString('es-EC')}{p.error ? ` · ${p.error}` : ''}</p>
            {p.error && <div className="fila"><button className="btn-claro chico" onClick={() => reintentar(p.id)}>Reintentar</button><button className="btn-claro chico" onClick={() => descartarPendiente(p.id)}>Descartar</button></div>}</div></li>)}</ul>}
        {con.enLinea && con.pendientes.length > 0 && <button className="btn" onClick={() => sincronizar()}>Enviar ahora</button>}
      </Modal>
    </div>
  )
}
