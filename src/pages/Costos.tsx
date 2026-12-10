import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errorTexto, dinero } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Vacio, cant } from '../components/ui'

type Fila = {
  producto_id: string; nombre_comercial: string; codigo_interno: string; gramaje_g: number | null; receta: string; version: number | null
  kg_utiles: number | null; unidades_parada: number | null; costo_ingredientes: number; ingredientes_sin_costo: number; mano_obra_parada: number
  energia_parada: number; indirectos_parada: number; costo_empaque_unidad: number; costo_parada: number; costo_kg: number | null
  costo_unitario: number | null; costo_registrado: number | null
}

export default function Costos() {
  const { puede } = useAuth()
  const editar = puede('costos', true)
  const [filas, setFilas] = useState<Fila[]>([])
  const [sinReceta, setSinReceta] = useState<{ id: string; nombre_comercial: string }[]>([])
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const cargar = useCallback(async () => {
    const [c, p] = await Promise.all([
      supabase.from('v_costos_productos').select('*').order('nombre_comercial'),
      supabase.from('productos').select('id,nombre_comercial').is('receta_id', null).eq('estado', 'activo').order('nombre_comercial')
    ])
    if (c.error) { setError(errorTexto(c.error)); return }
    setFilas(c.data as Fila[]); setSinReceta(p.data || [])
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function usar(f: Fila) {
    if (f.costo_unitario == null) return
    const { error } = await supabase.from('producto_costos').upsert({ producto_id: f.producto_id, costo_fabricacion: f.costo_unitario })
    if (error) setError(errorTexto(error)); else { setOk(`Costo de ${f.nombre_comercial} actualizado en el catálogo.`); cargar() }
  }

  return (
    <>
      <div className="encabezado"><h1>Costos de fabricación</h1></div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}
      <div className="tarjeta tabla-env">
        {filas.length ? <table className="tabla apilable"><thead><tr><th>Producto</th><th>Receta</th><th className="n">Unid. / parada</th><th className="n">Costo parada</th>
          <th className="n">Costo / kg</th><th className="n">Empaque / u.</th><th className="n">Costo unitario</th><th className="n">En catálogo</th><th></th></tr></thead><tbody>
          {filas.map(f => {
            const dif = f.costo_unitario != null && f.costo_registrado != null ? f.costo_unitario - f.costo_registrado : null
            return <tr key={f.producto_id}>
              <td data-l="Producto"><b>{f.nombre_comercial}</b><div className="detalle">{f.codigo_interno}{f.gramaje_g ? ` · ${cant(f.gramaje_g)} g` : ''}</div></td>
              <td data-l="Receta">{f.receta}{f.version ? ` v${f.version}` : <span className="estado aviso">sin versión aprobada</span>}
                {f.ingredientes_sin_costo > 0 && <div className="detalle alerta">{f.ingredientes_sin_costo} ingrediente(s) sin costo</div>}</td>
              <td data-l="Unid. / parada" className="n">{cant(f.unidades_parada)}</td>
              <td data-l="Costo parada" className="n" title={`Ingredientes ${dinero(f.costo_ingredientes)} + mano de obra ${dinero(f.mano_obra_parada)} + energía ${dinero(f.energia_parada)} + indirectos ${dinero(f.indirectos_parada)}`}>{dinero(Math.round(f.costo_parada * 100) / 100)}</td>
              <td data-l="Costo / kg" className="n">{dinero(f.costo_kg)}</td>
              <td data-l="Empaque / u." className="n">{dinero(f.costo_empaque_unidad)}</td>
              <td data-l="Costo unitario" className="n"><b>{dinero(f.costo_unitario)}</b></td>
              <td data-l="En catálogo" className="n">{dinero(f.costo_registrado)}{dif != null && Math.abs(dif) >= 0.0001 && <div className={`detalle ${dif > 0 ? 'alerta' : ''}`}>{dif > 0 ? '+' : ''}{dinero(Math.round(dif * 10000) / 10000)}</div>}</td>
              <td>{editar && f.costo_unitario != null && (dif == null || Math.abs(dif) >= 0.0001) && <button className="btn-claro chico" onClick={() => usar(f)}>Usar este costo</button>}</td>
            </tr>
          })}
        </tbody></table> : <Vacio>Ningún producto tiene receta todavía. Vincula productos en <Link to="/produccion/recetas">Recetas</Link>.</Vacio>}
      </div>
      {sinReceta.length > 0 && <p className="nota">Productos activos sin receta: {sinReceta.map(p => p.nombre_comercial).join(', ')}.</p>}
      <section className="tarjeta texto"><h2>Cómo se calcula</h2>
        <p><b>Costo por parada</b> = ingredientes (cantidad × costo promedio ponderado de compra) + mano de obra + energía + indirectos de la receta vigente.</p>
        <p><b>Costo unitario</b> = costo por parada ÷ unidades que rinde la parada (masa menos merma, dividida para el gramaje) + empaques por unidad.</p>
        <p>El costo promedio de cada ingrediente se actualiza solo con cada compra registrada. Transporte, promociones, devoluciones y gastos administrativos se suman en la rentabilidad (Fase 6).</p>
      </section>
    </>
  )
}
