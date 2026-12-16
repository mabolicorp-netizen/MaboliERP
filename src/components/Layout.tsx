import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { MENU, MENU_SIMPLE, RUTAS_SIMPLES, moduloDe } from '../lib/menu'
import Icono from './Icono'
import { useAuth } from '../lib/auth'
import { descartarPendiente, iniciarSincronizacion, reintentar, sincronizar, useConexion } from '../lib/offline'
import { Modal } from './ui'

export default function Layout({ children }: { children: ReactNode }) {
  const { perfil, puede, salir } = useAuth()
  const loc = useLocation()
  const [abierto, setAbierto] = useState(false)
  const enMas = loc.pathname !== '/' && !RUTAS_SIMPLES.has(loc.pathname)
  const [mas, setMas] = useState(enMas)

  const con = useConexion()
  const [verCola, setVerCola] = useState(false)
  useEffect(() => { iniciarSincronizacion() }, [])
  useEffect(() => { setAbierto(false); if (enMas) setMas(true) }, [loc.pathname, enMas])

  return (
    <div className="app">
      <header className="barra">
        <button className="hamburguesa" onClick={() => setAbierto(a => !a)} aria-label="Abrir menú">☰</button>
        <div className="marca solo-movil"><img src="/favicon.svg" alt="" /> <b>Maboli</b></div>
        {(!con.enLinea || con.pendientes.length > 0) && <button className={`conexion ${con.pendientes.some(p => p.error) ? 'error' : ''}`} onClick={() => setVerCola(true)}>
          {!con.enLinea ? 'Sin conexión' : 'Enviando'}{con.pendientes.length ? ` · ${con.pendientes.length} por enviar` : ''}</button>}
        <div className="usuario">
          <span>{perfil?.nombre?.toUpperCase()}</span>
          <span className="avatar" aria-hidden="true">{(perfil?.nombre || 'M').trim().charAt(0).toUpperCase()}</span>
          <button className="salir" onClick={salir} title="Salir" aria-label="Salir"><Icono n="salir" tam={22} /></button>
        </div>
      </header>
      <nav className={`lateral ${abierto ? 'abierto' : ''}`} aria-label="Menú principal">
        <div className="lateral-logo"><img src="/favicon.svg" alt="" /><div><b>MABOLI</b><small>Galletas y merengues</small></div></div>
        {MENU_SIMPLE.map(g => {
          const items = g.items.filter(i => { const m = moduloDe(i.ruta); return m === 'dashboard' || puede(m) })
          if (!items.length) return null
          return (
            <div key={g.titulo} className="grupo">
              <div className="seccion">{g.titulo}</div>
              {items.map(i => (
                <NavLink key={i.ruta} to={i.ruta} end className="enlace"><Icono n={i.icono} />{i.titulo}</NavLink>
              ))}
            </div>
          )
        })}
        <div className="grupo">
          <button className="seccion boton" aria-expanded={mas} onClick={() => setMas(!mas)}>Más opciones<span>{mas ? '▾' : '▸'}</span></button>
          {mas && MENU.map(g => {
            const items = g.items.filter(i => !RUTAS_SIMPLES.has(i.ruta) && (i.modulo === 'dashboard' || puede(i.modulo)))
            if (!items.length) return null
            return <div key={g.titulo} className="mas-grupo"><small>{g.titulo}</small>
              {items.map(i => <NavLink key={i.ruta} to={i.ruta} end className="enlace chico">{i.titulo}</NavLink>)}</div>
          })}
        </div>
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
