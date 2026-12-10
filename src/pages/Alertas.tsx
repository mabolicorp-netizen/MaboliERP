import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { cargarAlertas, NIVEL_CLASE, NIVEL_TXT, type Alerta, type Nivel } from '../lib/alertas'
import { Vacio } from '../components/ui'

export default function Alertas() {
  const { puede, esAdmin } = useAuth()
  const [alertas, setAlertas] = useState<Alerta[] | null>(null)
  const [filtro, setFiltro] = useState<Nivel | 'todas'>('todas')
  const cargar = () => { setAlertas(null); cargarAlertas(puede, esAdmin).then(setAlertas) }
  useEffect(cargar, [puede, esAdmin]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = (v: Nivel) => (alertas || []).filter(a => a.nivel === v).length
  const vis = (alertas || []).filter(a => filtro === 'todas' || a.nivel === filtro)
  const areas = [...new Set(vis.map(a => a.area))]
  return (
    <>
      <div className="encabezado"><h1>Alertas</h1><button className="btn-claro" onClick={cargar}>Actualizar</button></div>
      {!alertas ? <p>Revisando todos los módulos…</p> : (
        <>
          <div className="kpis">
            <button className={`kpi ${n('alta') ? 'alerta' : ''}`} onClick={() => setFiltro('alta')}><b>{n('alta')}</b><span>urgentes</span></button>
            <button className="kpi" onClick={() => setFiltro('media')}><b>{n('media')}</b><span>requieren atención</span></button>
            <button className="kpi" onClick={() => setFiltro('info')}><b>{n('info')}</b><span>avisos</span></button>
            <button className="kpi" onClick={() => setFiltro('todas')}><b>{alertas.length}</b><span>ver todas</span></button>
          </div>
          {!vis.length ? <Vacio>Todo en orden: no hay alertas {filtro !== 'todas' ? 'de este tipo' : ''}.</Vacio> : areas.map(ar => (
            <section className="tarjeta" key={ar}><h2>{ar}</h2>
              <ul className="alertas">{vis.filter(a => a.area === ar).map(a => (
                <li key={a.id} className={`alerta-${a.nivel}`}>
                  <span className={`estado ${NIVEL_CLASE[a.nivel]}`}>{NIVEL_TXT[a.nivel]}</span>
                  <div><Link to={a.ruta}><b>{a.texto}</b></Link>{a.detalle && <p>{a.detalle}</p>}</div>
                </li>))}</ul>
            </section>
          ))}
          <p className="suave" style={{ fontSize: 13 }}>Los límites (días de vencimiento, % de merma, subida de precios, consumo, liquidez) se cambian en Configuración → Parámetros. Sólo ves alertas de los módulos de tu rol.</p>
        </>
      )}
    </>
  )
}
