import { lazy, Suspense } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { configurado } from './lib/supabase'
import { MENU } from './lib/menu'
import Layout from './components/Layout'
import Login from './pages/Login'
import Inicio from './pages/Inicio'
import Pendiente from './pages/Pendiente'

// Cada pantalla se descarga sólo cuando se abre: la aplicación arranca más rápido en el celular
const Catalogo = lazy(() => import('./pages/Catalogo'))
const VentasFacturador = lazy(() => import('./pages/VentasFacturador'))
const ResultadoMes = lazy(() => import('./pages/ResultadoMes'))
const Clasificacion = lazy(() => import('./pages/Clasificacion'))
const Clientes = lazy(() => import('./pages/Clientes'))
const Usuarios = lazy(() => import('./pages/Usuarios'))
const Parametros = lazy(() => import('./pages/Parametros'))
const Auditoria = lazy(() => import('./pages/Auditoria'))
const Respaldos = lazy(() => import('./pages/Respaldos'))
const Pedidos = lazy(() => import('./pages/Pedidos'))
const Terminados = lazy(() => import('./pages/Terminados'))
const Materiales = lazy(() => import('./pages/Materiales'))
const Movimientos = lazy(() => import('./pages/Movimientos'))
const Recetas = lazy(() => import('./pages/Recetas'))
const Costos = lazy(() => import('./pages/Costos'))
const Trabajadores = lazy(() => import('./pages/Trabajadores'))
const Asistencia = lazy(() => import('./pages/Asistencia'))
const RegistroProduccion = lazy(() => import('./pages/RegistroProduccion'))
const PlanProduccion = lazy(() => import('./pages/PlanProduccion'))
const Proveedores = lazy(() => import('./pages/Proveedores'))
const Visitas = lazy(() => import('./pages/Visitas'))
const Sugeridos = lazy(() => import('./pages/Sugeridos'))
const FormularioSugerido = lazy(() => import('./pages/FormularioSugerido'))
const Distribucion = lazy(() => import('./pages/Distribucion'))
const Devoluciones = lazy(() => import('./pages/Devoluciones'))
const OrdenesCompra = lazy(() => import('./pages/Compras').then(m => ({ default: m.OrdenesCompra })))
const RecepcionCompras = lazy(() => import('./pages/Compras').then(m => ({ default: m.RecepcionCompras })))
const SugeridosCompra = lazy(() => import('./pages/Compras').then(m => ({ default: m.SugeridosCompra })))
const Tesoreria = lazy(() => import('./pages/Tesoreria'))
const MovimientosFin = lazy(() => import('./pages/Tesoreria').then(m => ({ default: m.MovimientosFin })))
const Cobrar = lazy(() => import('./pages/Cobrar'))
const Cheques = lazy(() => import('./pages/Cobrar').then(m => ({ default: m.Cheques })))
const Pagar = lazy(() => import('./pages/Pagar'))
const Fondos = lazy(() => import('./pages/Pagar').then(m => ({ default: m.Fondos })))
const RolesPago = lazy(() => import('./pages/RolesPago'))
const Obligaciones = lazy(() => import('./pages/RolesPago').then(m => ({ default: m.Obligaciones })))
const Propietaria = lazy(() => import('./pages/RolesPago').then(m => ({ default: m.Propietaria })))
const Calendario = lazy(() => import('./pages/Calendario'))
const Alertas = lazy(() => import('./pages/Alertas'))
const Asistente = lazy(() => import('./pages/Asistente'))
const Maquinaria = lazy(() => import('./pages/Maquinaria'))
const Estabilidad = lazy(() => import('./pages/Maquinaria').then(m => ({ default: m.Estabilidad })))
const FlujoEfectivo = lazy(() => import('./pages/Finanzas6').then(m => ({ default: m.FlujoEfectivo })))
const Presupuestos = lazy(() => import('./pages/Finanzas6').then(m => ({ default: m.Presupuestos })))
const Rentabilidad = lazy(() => import('./pages/Finanzas6').then(m => ({ default: m.Rentabilidad })))
const Acciones = lazy(() => import('./pages/Calidad').then(m => ({ default: m.Acciones })))
const Controles = lazy(() => import('./pages/Calidad').then(m => ({ default: m.Controles })))
const Documentos = lazy(() => import('./pages/Calidad').then(m => ({ default: m.Documentos })))
const Trazabilidad = lazy(() => import('./pages/Calidad').then(m => ({ default: m.Trazabilidad })))
const InformesMensuales = lazy(() => import('./pages/Reportes'))
const Exportaciones = lazy(() => import('./pages/Reportes').then(m => ({ default: m.Exportaciones })))
const Historico = lazy(() => import('./pages/Reportes').then(m => ({ default: m.Historico })))
const Indicadores = lazy(() => import('./pages/Reportes').then(m => ({ default: m.Indicadores })))

export default function App() {
  const { cargando, session, perfil, puede, salir } = useAuth()
  const loc = useLocation()

  if (!configurado) return (
    <div className="centro"><div className="tarjeta" style={{ maxWidth: 520 }}>
      <h1>Falta conectar la base de datos</h1>
      <p>Crea el archivo <code>.env.local</code> con <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code> (ver README).</p>
    </div></div>
  )
  if (cargando) return <div className="centro"><p>Cargando…</p></div>
  if (!session) return <Login />
  if (!perfil || !perfil.activo || perfil.rol === 'sin_rol') return (
    <div className="centro"><div className="tarjeta" style={{ maxWidth: 480 }}>
      <h1>Cuenta pendiente</h1>
      <p>{!perfil?.activo ? 'Tu cuenta está desactivada.' : 'Tu cuenta fue creada. La administradora debe asignarte un rol antes de entrar.'}</p>
      <button className="btn" onClick={salir}>Salir</button>
    </div></div>
  )

  const item = MENU.flatMap(g => g.items).find(i => i.ruta === loc.pathname)
  const sinPermiso = item && item.modulo !== 'dashboard' && !puede(item.modulo)

  return (
    <Layout>
      {sinPermiso ? <div className="tarjeta"><h1>Sin acceso</h1><p>Tu rol no tiene acceso a este módulo.</p></div> : (
        <Suspense fallback={<p>Cargando…</p>}><Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/catalogo" element={<Catalogo />} />
          <Route path="/catalogo/clasificacion" element={<Clasificacion />} />
          <Route path="/clientes" element={<Clientes />} />
          <Route path="/pedidos" element={<Pedidos />} />
          <Route path="/inventario/terminados" element={<Terminados />} />
          <Route path="/inventario/materias" element={<Materiales key="m" grupo="materias" />} />
          <Route path="/inventario/empaques" element={<Materiales key="e" grupo="empaques" />} />
          <Route path="/inventario/lotes" element={<Movimientos />} />
          <Route path="/produccion/recetas" element={<Recetas />} />
          <Route path="/produccion/costos" element={<Costos />} />
          <Route path="/visitas" element={<Visitas />} />
          <Route path="/sugeridos" element={<Sugeridos />} />
          <Route path="/sugeridos/formulario" element={<FormularioSugerido />} />
          <Route path="/distribucion" element={<Distribucion />} />
          <Route path="/devoluciones" element={<Devoluciones />} />
          <Route path="/produccion/plan" element={<PlanProduccion />} />
          <Route path="/produccion/registro" element={<RegistroProduccion />} />
          <Route path="/personal/trabajadores" element={<Trabajadores />} />
          <Route path="/personal/asistencia" element={<Asistencia />} />
          <Route path="/compras/proveedores" element={<Proveedores />} />
          <Route path="/compras/sugeridos" element={<SugeridosCompra />} />
          <Route path="/compras/ordenes" element={<OrdenesCompra key="o" />} />
          <Route path="/compras/recepcion" element={<RecepcionCompras key="r" />} />
          <Route path="/finanzas/tesoreria" element={<Tesoreria />} />
          <Route path="/finanzas/movimientos" element={<MovimientosFin />} />
          <Route path="/finanzas/ventas" element={<VentasFacturador />} />
          <Route path="/finanzas/mensual" element={<ResultadoMes />} />
          <Route path="/finanzas/cobrar" element={<Cobrar />} />
          <Route path="/finanzas/cheques" element={<Cheques />} />
          <Route path="/finanzas/pagar" element={<Pagar />} />
          <Route path="/finanzas/fondos" element={<Fondos />} />
          <Route path="/personal/roles" element={<RolesPago />} />
          <Route path="/personal/propietaria" element={<Propietaria />} />
          <Route path="/personal/obligaciones" element={<Obligaciones />} />
          <Route path="/alertas" element={<Alertas />} />
          <Route path="/asistente" element={<Asistente />} />
          <Route path="/calendario" element={<Calendario />} />
          <Route path="/produccion/estabilidad" element={<Estabilidad />} />
          <Route path="/produccion/maquinaria" element={<Maquinaria />} />
          <Route path="/finanzas/presupuestos" element={<Presupuestos />} />
          <Route path="/finanzas/rentabilidad" element={<Rentabilidad />} />
          <Route path="/finanzas/flujo" element={<FlujoEfectivo />} />
          <Route path="/calidad/trazabilidad" element={<Trazabilidad />} />
          <Route path="/calidad/controles" element={<Controles />} />
          <Route path="/calidad/documentos" element={<Documentos />} />
          <Route path="/calidad/acciones" element={<Acciones />} />
          <Route path="/reportes/mensuales" element={<InformesMensuales />} />
          <Route path="/reportes/indicadores" element={<Indicadores />} />
          <Route path="/reportes/historico" element={<Historico />} />
          <Route path="/reportes/exportar" element={<Exportaciones />} />
          <Route path="/config/usuarios" element={<Usuarios />} />
          <Route path="/config/parametros" element={<Parametros />} />
          <Route path="/config/auditoria" element={<Auditoria />} />
          <Route path="/config/respaldos" element={<Respaldos />} />
          <Route path="*" element={<Pendiente />} />
        </Routes></Suspense>
      )}
    </Layout>
  )
}
