import { useEffect, useState } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { Aviso, Vacio, cant } from '../components/ui'
import { TIPO_MOV_PROD } from './Terminados'
import { sumarDias } from './Materiales'

const TIPO_MOV_MAT: Record<string, string> = {
  inicial: 'Inventario inicial', compra: 'Compra', ajuste_entrada: 'Ajuste (+)', consumo: 'Consumo', merma: 'Merma',
  ajuste_salida: 'Ajuste (−)', devolucion_proveedor: 'Devolución a proveedor', baja: 'Baja'
}
type Fila = { id: number; fecha: string; tipo: string; cantidad: number; nota: string | null; nombre: string; unidad: string; lote: string; ref: string }

export default function Movimientos() {
  const [vista, setVista] = useState<'productos' | 'materiales'>('productos')
  const [f, setF] = useState({ desde: sumarDias(hoy(), -30), hasta: hoy(), tipo: '', q: '' })
  const [filas, setFilas] = useState<Fila[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    setError('')
    if (vista === 'productos') {
      let q = supabase.from('producto_movimientos').select('id,fecha,tipo,cantidad,nota,productos(nombre_comercial,codigo_interno),producto_lotes(lote),pedidos(numero)')
        .gte('fecha', f.desde).lte('fecha', f.hasta).order('id', { ascending: false }).limit(500)
      if (f.tipo) q = q.eq('tipo', f.tipo)
      q.then(({ data, error }) => {
        if (error) { setError(errorTexto(error)); return }
        setFilas((data || []).map((r: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
          id: r.id, fecha: r.fecha, tipo: TIPO_MOV_PROD[r.tipo] || r.tipo, cantidad: r.cantidad, nota: r.nota,
          nombre: `${r.productos?.nombre_comercial} (${r.productos?.codigo_interno})`, unidad: 'u.', lote: r.producto_lotes?.lote || '—',
          ref: r.pedidos?.numero ? `Pedido ${r.pedidos.numero}` : ''
        })))
      })
    } else {
      let q = supabase.from('material_movimientos').select('id,fecha,tipo,cantidad,nota,referencia,materiales(nombre,unidad),material_lotes(lote)')
        .gte('fecha', f.desde).lte('fecha', f.hasta).order('id', { ascending: false }).limit(500)
      if (f.tipo) q = q.eq('tipo', f.tipo)
      q.then(({ data, error }) => {
        if (error) { setError(errorTexto(error)); return }
        setFilas((data || []).map((r: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
          id: r.id, fecha: r.fecha, tipo: TIPO_MOV_MAT[r.tipo] || r.tipo, cantidad: Number(r.cantidad), nota: r.nota,
          nombre: r.materiales?.nombre, unidad: r.materiales?.unidad, lote: r.material_lotes?.lote || '—', ref: r.referencia || ''
        })))
      })
    }
  }, [vista, f.desde, f.hasta, f.tipo])

  const tipos = vista === 'productos' ? TIPO_MOV_PROD : TIPO_MOV_MAT
  const lista = filas.filter(r => !f.q || `${r.nombre} ${r.lote} ${r.ref} ${r.nota || ''}`.toLowerCase().includes(f.q.toLowerCase()))

  return (
    <>
      <div className="encabezado"><h1>Lotes y movimientos</h1></div>
      <div className="pestanas">
        <button className={vista === 'productos' ? 'sel' : ''} onClick={() => { setVista('productos'); setF({ ...f, tipo: '' }) }}>Productos terminados</button>
        <button className={vista === 'materiales' ? 'sel' : ''} onClick={() => { setVista('materiales'); setF({ ...f, tipo: '' }) }}>Materias primas y empaques</button>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="tarjeta filtros">
        <input placeholder="Buscar producto, lote, pedido o nota" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        <label className="campo" style={{ margin: 0 }}><span>Desde</span><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></label>
        <label className="campo" style={{ margin: 0 }}><span>Hasta</span><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></label>
        <select value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })} aria-label="Tipo"><option value="">Todos los tipos</option>
          {Object.entries(tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>{vista === 'productos' ? 'Producto' : 'Material'}</th><th>Tipo</th><th>Lote</th><th className="n">Cantidad</th><th>Detalle</th></tr></thead><tbody>
          {lista.map(r => <tr key={r.id}>
            <td data-l="Fecha" className="nw">{fecha(r.fecha)}</td><td data-l="Producto"><b>{r.nombre}</b></td><td data-l="Tipo">{r.tipo}</td><td data-l="Lote">{r.lote}</td>
            <td data-l="Cantidad" className={`n ${r.cantidad < 0 ? 'alerta' : ''}`}>{r.cantidad === 0 ? '' : `${r.cantidad > 0 ? '+' : ''}${cant(r.cantidad)} ${r.unidad}`}</td>
            <td data-l="Detalle" className="detalle">{[r.ref, r.nota].filter(Boolean).join(' · ')}</td>
          </tr>)}
        </tbody></table> : <Vacio>No hay movimientos en esas fechas.</Vacio>}
      </div>
      <p className="nota">El historial no se puede borrar ni editar: cualquier corrección queda como un ajuste. Se muestran hasta 500 movimientos.</p>
    </>
  )
}
