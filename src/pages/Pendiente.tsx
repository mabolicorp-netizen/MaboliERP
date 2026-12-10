import { useLocation } from 'react-router-dom'
import { MENU } from '../lib/menu'

export default function Pendiente() {
  const loc = useLocation()
  const item = MENU.flatMap(g => g.items).find(i => i.ruta === loc.pathname)
  return (
    <div className="tarjeta">
      <h1>{item?.titulo || 'Página no encontrada'}</h1>
      <p>{item ? `Este módulo se construye en la Fase ${item.fase}. Todavía no tiene datos.` : 'Revisa la dirección o usa el menú.'}</p>
    </div>
  )
}
