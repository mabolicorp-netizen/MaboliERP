import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFotos } from '../lib/fotos'
import { Aviso, Campo, Confirmar, Mini, Modal, Vacio, cant } from '../components/ui'
import { huella, interpretar, normalizar, textoPdf, type CodigoConocido, type LineaDesconocida } from '../lib/pdfPedido'
import { sumarDias } from './Materiales'

type Cadena = { id: string; nombre: string; activo: boolean; vida_util_minima_dias: number }
type Suc = { id: string; nombre: string; cadena_id: string; activo: boolean; ciudad: string | null }
type Prod = { id: string; nombre_comercial: string; codigo_interno: string; codigo_barras: string | null; foto_path: string | null; sabor_id: string | null; estado: string; gramaje_g: number | null }
type PC = { producto_id: string; cadena_id: string; sucursal_id: string | null; codigo_comercial: string | null; precio: number | null; vigente_desde: string; activo: boolean }
type StockP = { producto_id: string; fisico: number; reservado: number; disponible: number }
type Pedido = {
  id: string; numero: string; origen: string; cadena_id: string; sucursal_id: string | null; fecha_pedido: string; fecha_entrega: string; estado: string
  iva_pct: number; observaciones: string | null; archivo_hash: string | null; es_prueba: boolean; cadena_nombre: string; sucursal_nombre: string | null
  unidades: number; items: number; subtotal: number; iva: number; total: number
}
type Item = { id?: string; producto_id: string; codigo_comercial: string | null; cantidad: number; precio_unitario: number; descuento_pct: number; despachado?: number }
type Borrador = Omit<Pedido, 'id' | 'cadena_nombre' | 'sucursal_nombre' | 'unidades' | 'items' | 'subtotal' | 'iva' | 'total' | 'estado'> & {
  id?: string; estado?: string; lineas: Item[]; desconocidas?: LineaDesconocida[]; avisos?: string[]
}

export const ESTADOS: Record<string, string> = {
  recibido: 'Recibido', pendiente_produccion: 'Pendiente de producción', en_preparacion: 'En preparación', listo_despacho: 'Listo para despacho',
  despachado: 'Despachado', entregado: 'Entregado', facturado: 'Facturado', cobrado: 'Cobrado', cancelado: 'Cancelado'
}
const RESERVA = ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho']

export default function Pedidos() {
  const { puede } = useAuth()
  const editar = puede('pedidos', true), verPrecios = puede('precios')
  const [peds, setPeds] = useState<Pedido[]>([])
  const [faltan, setFaltan] = useState<Record<string, number>>({})
  const [cadenas, setCadenas] = useState<Cadena[]>([])
  const [sucs, setSucs] = useState<Suc[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [pcs, setPcs] = useState<PC[]>([])
  const [stock, setStock] = useState<Record<string, StockP>>({})
  const [colores, setColores] = useState<Record<string, string>>({})
  const [iva, setIva] = useState(15)
  const [f, setF] = useState({ q: '', cadena: '', estado: 'abiertos', desde: '', hasta: '' })
  const [ver, setVer] = useState<Pedido | null>(null)
  const [form, setForm] = useState<Borrador | null>(null)
  const [importar, setImportar] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const cargar = useCallback(async () => {
    const [p, fs, s] = await Promise.all([
      supabase.from('v_pedidos').select('*').order('fecha_entrega', { ascending: true }).limit(1000),
      supabase.from('v_pedido_items_stock').select('pedido_id,faltante'),
      supabase.from('v_stock_productos').select('producto_id,fisico,reservado,disponible')
    ])
    if (p.error) { setError(errorTexto(p.error)); return }
    setPeds(p.data as Pedido[])
    const m: Record<string, number> = {}
    for (const r of fs.data || []) m[r.pedido_id] = (m[r.pedido_id] || 0) + r.faltante
    setFaltan(m)
    setStock(Object.fromEntries((s.data || []).map(r => [r.producto_id, r as StockP])))
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEffect(() => {
    Promise.all([
      supabase.from('cadenas').select('id,nombre,activo,vida_util_minima_dias').order('nombre'),
      supabase.from('sucursales').select('id,nombre,cadena_id,activo,ciudad').order('nombre'),
      supabase.from('productos').select('id,nombre_comercial,codigo_interno,codigo_barras,foto_path,sabor_id,estado,gramaje_g').order('nombre_comercial'),
      verPrecios ? supabase.from('producto_cliente').select('producto_id,cadena_id,sucursal_id,codigo_comercial,precio,vigente_desde,activo').eq('activo', true) : Promise.resolve({ data: [] }),
      supabase.from('sabores').select('id,color'),
      supabase.from('parametros').select('valor').eq('clave', 'iva_porcentaje').maybeSingle()
    ]).then(([c, s, p, pc, sa, pa]) => {
      setCadenas((c.data || []) as Cadena[]); setSucs((s.data || []) as Suc[]); setProds((p.data || []) as Prod[]); setPcs((pc.data || []) as PC[])
      setColores(Object.fromEntries((sa.data || []).map(r => [r.id, r.color])))
      if (pa.data) setIva(Number(pa.data.valor))
    })
  }, [verPrecios])
  const fotos = useFotos(prods.map(p => p.foto_path))

  const H = hoy()
  const lista = useMemo(() => peds.filter(p =>
    (f.estado === '' || (f.estado === 'abiertos' ? RESERVA.includes(p.estado) : f.estado === 'faltante' ? (faltan[p.id] || 0) > 0 : p.estado === f.estado)) &&
    (!f.cadena || p.cadena_id === f.cadena) && (!f.desde || p.fecha_entrega >= f.desde) && (!f.hasta || p.fecha_entrega <= f.hasta) &&
    (!f.q || `${p.numero} ${p.sucursal_nombre || ''} ${p.cadena_nombre}`.toLowerCase().includes(f.q.toLowerCase()))), [peds, f, faltan])
  const abiertos = peds.filter(p => RESERVA.includes(p.estado))
  const conFalta = abiertos.filter(p => (faltan[p.id] || 0) > 0)
  const semana = abiertos.filter(p => p.fecha_entrega <= sumarDias(H, 7))

  const nuevo = (): Borrador => ({ numero: '', origen: 'manual', cadena_id: '', sucursal_id: null, fecha_pedido: H, fecha_entrega: sumarDias(H, 3), iva_pct: iva, observaciones: null, archivo_hash: null, es_prueba: false, lineas: [] })
  async function editarPedido(p: Pedido) {
    const { data } = await supabase.from('pedido_items').select('*').eq('pedido_id', p.id)
    setVer(null)
    setForm({ ...p, lineas: (data || []) as Item[] })
  }

  return (
    <>
      <div className="encabezado"><h1>Pedidos</h1>
        {editar && <div className="fila"><button className="btn-claro" onClick={() => setImportar(true)}>Importar orden PDF</button><button className="btn" onClick={() => setForm(nuevo())}>+ Pedido manual</button></div>}
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}
      <div className="kpis">
        <button className="kpi" style={{ textAlign: 'left' }} onClick={() => setF({ ...f, estado: 'abiertos' })}><b>{abiertos.length}</b><span>pedidos por despachar</span></button>
        <button className={`kpi ${conFalta.length ? 'alerta' : ''}`} style={{ textAlign: 'left' }} onClick={() => setF({ ...f, estado: 'faltante' })}><b>{conFalta.length}</b><span>sin stock suficiente</span></button>
        <button className="kpi" style={{ textAlign: 'left' }} onClick={() => setF({ ...f, estado: 'abiertos', hasta: sumarDias(H, 7) })}><b>{semana.length}</b><span>entregas en 7 días</span></button>
        {verPrecios && <div className="kpi"><b style={{ fontSize: 26 }}>{dinero(abiertos.reduce((s, p) => s + Number(p.total), 0))}</b><span>valor por despachar</span></div>}
      </div>
      <div className="tarjeta filtros">
        <input placeholder="N° de orden o sucursal" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        <select value={f.cadena} onChange={e => setF({ ...f, cadena: e.target.value })} aria-label="Cliente"><option value="">Todos los clientes</option>{cadenas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <select value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })} aria-label="Estado">
          <option value="abiertos">Por despachar</option><option value="faltante">Sin stock suficiente</option><option value="">Todos</option>
          {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="campo" style={{ margin: 0 }}><span>Entrega desde</span><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></label>
        <label className="campo" style={{ margin: 0 }}><span>hasta</span><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></label>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>N° orden</th><th>Cliente / sucursal</th><th>Pedido</th><th>Entrega</th><th className="n">Unidades</th>
          {verPrecios && <th className="n">Total</th>}<th>Estado</th><th>Stock</th><th></th></tr></thead><tbody>
          {lista.map(p => {
            const fal = faltan[p.id] || 0, abierto = RESERVA.includes(p.estado)
            return <tr key={p.id}>
              <td data-l="N° orden"><b>{p.numero}</b>{p.origen === 'pdf' && <em className="chip">PDF</em>}{p.es_prueba && <em className="chip prueba">PRUEBA</em>}</td>
              <td data-l="Cliente">{p.cadena_nombre}<div className="detalle">{p.sucursal_nombre || '—'}</div></td>
              <td data-l="Pedido" className="nw">{fecha(p.fecha_pedido)}</td>
              <td data-l="Entrega" className={`nw ${abierto && p.fecha_entrega < H ? 'alerta' : ''}`}>{fecha(p.fecha_entrega)}</td>
              <td data-l="Unidades" className="n">{cant(p.unidades)}</td>
              {verPrecios && <td data-l="Total" className="n">{dinero(p.total)}</td>}
              <td data-l="Estado"><span className={`estado ${p.estado}`}>{ESTADOS[p.estado]}</span></td>
              <td data-l="Stock">{abierto ? (fal ? <span className="estado falta">Faltan {cant(fal)}</span> : <span className="estado ok">Alcanza</span>) : '—'}</td>
              <td><button className="btn-claro chico" onClick={() => setVer(p)}>Ver</button></td>
            </tr>
          })}
        </tbody></table> : <Vacio>{peds.length ? 'Ningún pedido coincide con los filtros.' : 'Aún no hay pedidos. Crea uno manual o importa una orden de compra en PDF.'}</Vacio>}
      </div>
      <p className="nota">Los pedidos sin despachar reservan el inventario. Si no alcanza, el faltante aparece en Productos terminados como "a fabricar", empezando por las entregas más próximas.</p>

      <Modal titulo={ver ? `Pedido ${ver.numero}` : ''} abierto={!!ver} cerrar={() => setVer(null)} ancho={900}>
        {ver && <Detalle p={ver} prods={prods} fotos={fotos} colores={colores} verPrecios={verPrecios} editar={editar}
          cambio={async t => { setOk(t); await cargar(); const { data } = await supabase.from('v_pedidos').select('*').eq('id', ver.id).maybeSingle(); setVer(data as Pedido | null) }}
          editarPedido={() => editarPedido(ver)} />}
      </Modal>
      <Modal titulo={form?.id ? `Editar pedido ${form.numero}` : form?.origen === 'pdf' ? 'Revisar orden importada' : 'Nuevo pedido'} abierto={!!form} cerrar={() => setForm(null)} ancho={1000}>
        {form && <FormPedido b={form} cadenas={cadenas} sucs={sucs} prods={prods} pcs={pcs} stock={stock} fotos={fotos} colores={colores} verPrecios={verPrecios}
          listo={t => { setForm(null); setOk(t); cargar() }} />}
      </Modal>
      <Modal titulo="Importar orden de compra (PDF)" abierto={importar} cerrar={() => setImportar(false)}>
        {importar && <Importar cadenas={cadenas} sucs={sucs} prods={prods} pcs={pcs} peds={peds} iva={iva} hoy={H}
          leido={b => { setImportar(false); setForm(b) }} />}
      </Modal>
    </>
  )
}

/** Precio y código vigentes del producto para el cliente (primero el de la sucursal) */
function precioDe(pcs: PC[], producto: string, cadena: string, sucursal: string | null, dia: string) {
  return pcs.filter(x => x.producto_id === producto && x.cadena_id === cadena && x.vigente_desde <= dia && (!x.sucursal_id || x.sucursal_id === sucursal))
    .sort((a, b) => Number(!!b.sucursal_id) - Number(!!a.sucursal_id) || b.vigente_desde.localeCompare(a.vigente_desde))[0]
}

function FormPedido({ b, cadenas, sucs, prods, pcs, stock, fotos, colores, verPrecios, listo }: {
  b: Borrador; cadenas: Cadena[]; sucs: Suc[]; prods: Prod[]; pcs: PC[]; stock: Record<string, StockP>; fotos: Record<string, string>; colores: Record<string, string>
  verPrecios: boolean; listo: (t: string) => void
}) {
  const { puede } = useAuth()
  const [c, setC] = useState(b)
  const [propio] = useState<Record<string, number>>(() => b.id ? Object.fromEntries(b.lineas.map(l => [l.producto_id, l.cantidad - (l.despachado || 0)])) : {})
  const [agregar, setAgregar] = useState('')
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [guardarCodigo, setGuardarCodigo] = useState(true)
  const [mapeo, setMapeo] = useState<Record<string, string>>({})
  const set = (k: Partial<Borrador>) => setC(x => ({ ...x, ...k }))
  const setLinea = (i: number, k: Partial<Item>) => setC(x => ({ ...x, lineas: x.lineas.map((l, j) => j === i ? { ...l, ...k } : l) }))
  const prodDe = (id: string) => prods.find(p => p.id === id)

  function cambiarCliente(cadena_id: string, sucursal_id: string | null) {
    setC(x => ({ ...x, cadena_id, sucursal_id, lineas: x.lineas.map(l => {
      const pc = precioDe(pcs, l.producto_id, cadena_id, sucursal_id, x.fecha_pedido)
      return pc ? { ...l, precio_unitario: pc.precio ?? l.precio_unitario, codigo_comercial: pc.codigo_comercial ?? l.codigo_comercial } : l
    }) }))
  }
  function agregarProducto(pid: string, cantidad = 1, precio?: number | null, codigo?: string | null) {
    if (!pid) return
    setC(x => {
      const i = x.lineas.findIndex(l => l.producto_id === pid)
      if (i >= 0) return { ...x, lineas: x.lineas.map((l, j) => j === i ? { ...l, cantidad: l.cantidad + cantidad } : l) }
      const pc = x.cadena_id ? precioDe(pcs, pid, x.cadena_id, x.sucursal_id, x.fecha_pedido) : undefined
      return { ...x, lineas: [...x.lineas, { producto_id: pid, cantidad, precio_unitario: precio ?? pc?.precio ?? 0, descuento_pct: 0, codigo_comercial: codigo ?? pc?.codigo_comercial ?? null }] }
    })
  }

  const subtotal = c.lineas.reduce((s, l) => s + l.cantidad * l.precio_unitario * (1 - l.descuento_pct / 100), 0)
  const faltas = c.lineas.map(l => {
    const s = stock[l.producto_id]
    const disponible = (s?.disponible ?? 0) + (propio[l.producto_id] || 0)
    return Math.max(0, l.cantidad - Math.max(0, disponible))
  })
  const totalFalta = faltas.reduce((a, b) => a + b, 0)
  const sucsCadena = sucs.filter(s => s.cadena_id === c.cadena_id && (s.activo || s.id === c.sucursal_id))

  async function guardar() {
    setMsg('')
    if (!c.numero.trim()) return setMsg('Escribe el número de orden o pedido.')
    if (!c.cadena_id) return setMsg('Elige el cliente.')
    if (!c.lineas.length) return setMsg('Agrega al menos un producto.')
    if (c.lineas.some(l => !(l.cantidad > 0))) return setMsg('Todas las cantidades deben ser mayores que cero.')
    if (c.fecha_entrega < c.fecha_pedido) return setMsg('La fecha de entrega no puede ser antes del pedido.')
    setOcupado(true)
    const { data, error } = await supabase.rpc('pedido_guardar', { p: { ...c, items: c.lineas, lineas: undefined, desconocidas: undefined, avisos: undefined } })
    if (error) { setOcupado(false); return setMsg(/pedidos_cadena_id_numero_key|duplicate/.test(error.message) ? 'Ya existe un pedido con ese número para este cliente.' : errorTexto(error)) }
    const estado = c.estado || 'recibido'
    if (totalFalta > 0 && estado === 'recibido') await supabase.from('pedidos').update({ estado: 'pendiente_produccion' }).eq('id', data)
    // Guarda los códigos que se reconocieron a mano en el PDF para la próxima vez
    if (guardarCodigo && puede('precios', true)) {
      const nuevos = Object.entries(mapeo).filter(([, pid]) => pid).map(([codigo, pid]) => {
        const l = c.lineas.find(x => x.producto_id === pid)
        return { producto_id: pid, cadena_id: c.cadena_id, codigo_comercial: codigo, precio: l?.precio_unitario ?? null, vigente_desde: c.fecha_pedido }
      })
      if (nuevos.length) await supabase.from('producto_cliente').insert(nuevos)
    }
    setOcupado(false)
    listo(`Pedido ${c.numero} guardado.${totalFalta ? ` Faltan ${totalFalta} unidades: quedó como pendiente de producción.` : ' Hay stock para todo.'}`)
  }

  return (
    <div className="form">
      {c.avisos?.map((a, i) => <Aviso key={i} tipo="error">{a}</Aviso>)}
      <div className="grid2">
        <Campo label="Cliente"><select value={c.cadena_id} onChange={e => cambiarCliente(e.target.value, null)} required><option value="">Elige…</option>
          {cadenas.filter(x => x.activo || x.id === c.cadena_id).map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></Campo>
        <Campo label="Sucursal"><select value={c.sucursal_id || ''} onChange={e => cambiarCliente(c.cadena_id, e.target.value || null)}><option value="">—</option>
          {sucsCadena.map(s => <option key={s.id} value={s.id}>{s.nombre}{s.ciudad ? ` · ${s.ciudad}` : ''}</option>)}</select></Campo>
        <Campo label="N° de orden / pedido"><input value={c.numero} onChange={e => set({ numero: e.target.value })} required /></Campo>
        <Campo label="Fecha del pedido"><input type="date" value={c.fecha_pedido} onChange={e => set({ fecha_pedido: e.target.value })} /></Campo>
        <Campo label="Fecha de entrega"><input type="date" value={c.fecha_entrega} min={c.fecha_pedido} onChange={e => set({ fecha_entrega: e.target.value })} /></Campo>
        {verPrecios && <Campo label="IVA (%)"><input type="number" min="0" step="0.01" value={c.iva_pct} onChange={e => set({ iva_pct: Number(e.target.value) })} /></Campo>}
      </div>

      {!!c.desconocidas?.length && <div className="tarjeta" style={{ background: 'var(--crema)' }}>
        <h3>Líneas del PDF que no reconocí</h3>
        <p className="nota">Elige a qué producto corresponde cada código y se agrega al pedido.</p>
        {c.desconocidas.map((d, i) => <div key={i} className="fila-form" style={{ alignItems: 'center' }}>
          <span className="detalle" style={{ flex: '2 1 260px' }}>{d.texto}</span>
          <select value={mapeo[d.codigo] || ''} aria-label="Producto" onChange={e => {
            const pid = e.target.value; setMapeo(m => ({ ...m, [d.codigo]: pid }))
            if (pid) { agregarProducto(pid, d.cantidad || 1, d.precio, d.codigo); set({ desconocidas: c.desconocidas!.filter((_, j) => j !== i) }) }
          }}><option value="">¿Qué producto es {d.codigo}?</option>{prods.filter(p => p.estado !== 'inactivo').map(p => <option key={p.id} value={p.id}>{p.nombre_comercial}</option>)}</select>
        </div>)}
      </div>}
      {Object.values(mapeo).some(Boolean) && puede('precios', true) && <label className="check"><input type="checkbox" checked={guardarCodigo} onChange={e => setGuardarCodigo(e.target.checked)} /> Recordar estos códigos para este cliente (se guardan en Precios por cliente)</label>}

      <div className="tabla-env"><table className="lineas-ped"><thead><tr><th>Producto</th><th>Código cliente</th><th>Cantidad</th>
        {verPrecios && <><th>Precio</th><th>Desc. %</th><th className="n">Subtotal</th></>}<th>Stock</th><th></th></tr></thead><tbody>
        {c.lineas.map((l, i) => { const p = prodDe(l.producto_id); return <tr key={l.producto_id}>
          <td><div className="prod-celda"><Mini url={p?.foto_path ? fotos[p.foto_path] : undefined} color={p?.sabor_id ? colores[p.sabor_id] : undefined} nombre={p?.nombre_comercial || '?'} tam={36} />
            <span><b>{p?.nombre_comercial}</b><small>{p?.codigo_interno}</small></span></div></td>
          <td><input value={l.codigo_comercial || ''} onChange={e => setLinea(i, { codigo_comercial: e.target.value || null })} aria-label="Código del cliente" style={{ width: 130 }} /></td>
          <td><input className="num" type="number" min={Math.max(1, l.despachado || 0)} step="1" value={l.cantidad} onChange={e => setLinea(i, { cantidad: Math.round(Number(e.target.value)) })} aria-label="Cantidad" /></td>
          {verPrecios && <>
            <td><input className="num" type="number" min="0" step="0.0001" value={l.precio_unitario} onChange={e => setLinea(i, { precio_unitario: Number(e.target.value) })} aria-label="Precio" /></td>
            <td><input className="num" style={{ width: 70 }} type="number" min="0" max="100" step="0.01" value={l.descuento_pct} onChange={e => setLinea(i, { descuento_pct: Number(e.target.value) })} aria-label="Descuento" /></td>
            <td className="n nw">{dinero(Math.round(l.cantidad * l.precio_unitario * (1 - l.descuento_pct / 100) * 100) / 100)}</td></>}
          <td>{faltas[i] ? <span className="estado falta">Faltan {cant(faltas[i])}</span> : <span className="estado ok">Alcanza</span>}</td>
          <td><button type="button" className="btn-claro chico" onClick={() => set({ lineas: c.lineas.filter((_, j) => j !== i) })} aria-label="Quitar">✕</button></td>
        </tr> })}
      </tbody></table></div>
      <div className="fila-form">
        <select value={agregar} onChange={e => setAgregar(e.target.value)} aria-label="Agregar producto"><option value="">+ Agregar producto…</option>
          {prods.filter(p => p.estado === 'activo' && !c.lineas.some(l => l.producto_id === p.id)).map(p => <option key={p.id} value={p.id}>{p.nombre_comercial} · {p.codigo_interno}</option>)}</select>
        <button type="button" className="btn-claro" disabled={!agregar} onClick={() => { agregarProducto(agregar); setAgregar('') }}>Agregar</button>
      </div>
      {verPrecios && <div className="totales"><span>Subtotal {dinero(Math.round(subtotal * 100) / 100)}</span><span>IVA {c.iva_pct}% {dinero(Math.round(subtotal * c.iva_pct) / 100)}</span>
        <b>Total {dinero(Math.round(subtotal * (1 + c.iva_pct / 100) * 100) / 100)}</b></div>}
      {c.lineas.length > 0 && (totalFalta
        ? <Aviso tipo="error">No alcanza el stock: faltan {cant(totalFalta)} unidades. El pedido quedará como <b>Pendiente de producción</b> y el faltante pasa a "por fabricar".</Aviso>
        : <Aviso tipo="ok">Hay stock disponible para todo el pedido.</Aviso>)}
      <Campo label="Observaciones"><textarea rows={2} value={c.observaciones || ''} onChange={e => set({ observaciones: e.target.value || null })} /></Campo>
      <label className="check"><input type="checkbox" checked={c.es_prueba} onChange={e => set({ es_prueba: e.target.checked })} /> Pedido de prueba</label>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn" disabled={ocupado} onClick={guardar}>{ocupado ? 'Guardando…' : c.id ? 'Guardar cambios' : 'Confirmar pedido'}</button></div>
    </div>
  )
}

function Detalle({ p, prods, fotos, colores, verPrecios, editar, cambio, editarPedido }: {
  p: Pedido; prods: Prod[]; fotos: Record<string, string>; colores: Record<string, string>; verPrecios: boolean; editar: boolean
  cambio: (t: string) => void; editarPedido: () => void
}) {
  const { puede } = useAuth()
  const [items, setItems] = useState<(Item & { id: string })[]>([])
  const [faltan, setFaltan] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const cargar = useCallback(async () => {
    const [i, f] = await Promise.all([
      supabase.from('pedido_items').select('*').eq('pedido_id', p.id),
      supabase.from('v_pedido_items_stock').select('id,faltante').eq('pedido_id', p.id)
    ])
    setItems((i.data || []) as (Item & { id: string })[]); setFaltan(Object.fromEntries((f.data || []).map(r => [r.id, r.faltante])))
  }, [p.id])
  useEffect(() => { cargar() }, [cargar])
  const abierto = RESERVA.includes(p.estado)
  const totalFalta = Object.values(faltan).reduce((a, b) => a + b, 0)

  async function ejecutar(fn: () => PromiseLike<{ error: { message: string } | null }>, texto: string) {
    setOcupado(true); setMsg('')
    const { error } = await fn()
    setOcupado(false)
    if (error) setMsg(errorTexto(error)); else { cargar(); cambio(texto) }
  }
  const estado = (e: string) => ejecutar(() => supabase.from('pedidos').update({ estado: e }).eq('id', p.id), `Pedido ${p.numero}: ${ESTADOS[e].toLowerCase()}.`)

  return (
    <>
      <div className="resumen">
        <div><span>Cliente</span><b>{p.cadena_nombre}</b></div><div><span>Sucursal</span><b>{p.sucursal_nombre || '—'}</b></div>
        <div><span>Pedido</span><b>{fecha(p.fecha_pedido)}</b></div><div><span>Entrega</span><b>{fecha(p.fecha_entrega)}</b></div>
        <div><span>Estado</span><span className={`estado ${p.estado}`}>{ESTADOS[p.estado]}</span></div>
        <div><span>Origen</span><b>{p.origen === 'pdf' ? 'Orden PDF' : 'Manual'}</b></div>
      </div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="tabla-env"><table className="tabla"><thead><tr><th>Producto</th><th className="n">Cantidad</th>{verPrecios && <><th className="n">Precio</th><th className="n">Subtotal</th></>}
        <th className="n">Despachado</th>{abierto && <th>Stock</th>}</tr></thead><tbody>
        {items.map(i => { const pr = prods.find(x => x.id === i.producto_id); return <tr key={i.id}>
          <td><div className="prod-celda"><Mini url={pr?.foto_path ? fotos[pr.foto_path] : undefined} color={pr?.sabor_id ? colores[pr.sabor_id] : undefined} nombre={pr?.nombre_comercial || '?'} />
            <span><b>{pr?.nombre_comercial}</b><small>{[pr?.codigo_interno, i.codigo_comercial].filter(Boolean).join(' · ')}</small></span></div></td>
          <td className="n">{cant(i.cantidad)}</td>
          {verPrecios && <><td className="n">{dinero(i.precio_unitario)}{Number(i.descuento_pct) > 0 && <div className="detalle">−{i.descuento_pct}%</div>}</td>
            <td className="n">{dinero(Math.round(i.cantidad * i.precio_unitario * (1 - i.descuento_pct / 100) * 100) / 100)}</td></>}
          <td className="n">{cant(i.despachado)}</td>
          {abierto && <td>{faltan[i.id] ? <span className="estado falta">Faltan {cant(faltan[i.id])}</span> : <span className="estado ok">Reservado</span>}</td>}
        </tr> })}
      </tbody></table></div>
      {verPrecios && <div className="totales"><span>Subtotal {dinero(p.subtotal)}</span><span>IVA {p.iva_pct}% {dinero(p.iva)}</span><b>Total {dinero(p.total)}</b></div>}
      {p.observaciones && <p><b>Observaciones:</b> {p.observaciones}</p>}
      {abierto && totalFalta > 0 && <Aviso tipo="error">Faltan {cant(totalFalta)} unidades para completar este pedido. Se despacha cuando entre la producción.</Aviso>}

      {(editar || puede('distribucion', true)) && <div className="sub"><h3>Acciones</h3><div className="fila">
        {abierto && <>
          {editar && <button className="btn-claro" onClick={editarPedido}>Editar</button>}
          {editar && <select value={p.estado} onChange={e => estado(e.target.value)} aria-label="Cambiar estado" style={{ width: 'auto' }} disabled={ocupado}>
            {RESERVA.map(e => <option key={e} value={e}>{ESTADOS[e]}</option>)}</select>}
          <Confirmar texto="Despachar" clase="btn" deshabilitado={ocupado || totalFalta > 0} pregunta="Se descuenta del inventario (primero lo que vence antes). ¿Despachar?"
            accion={() => ejecutar(() => supabase.rpc('pedido_despachar', { p_pedido: p.id }), `Pedido ${p.numero} despachado y descontado del inventario.`)} />
          {editar && <Confirmar texto="Cancelar pedido" pregunta="Se libera la reserva. ¿Cancelar?" accion={() => estado('cancelado')} />}
          {editar && p.estado === 'recibido' && <Confirmar texto="Eliminar" pregunta="Se borra por completo. ¿Eliminar?"
            accion={() => ejecutar(() => supabase.from('pedidos').delete().eq('id', p.id), `Pedido ${p.numero} eliminado.`)} />}
        </>}
        {editar && p.estado === 'despachado' && <button className="btn" disabled={ocupado} onClick={() => estado('entregado')}>Marcar entregado</button>}
        {editar && p.estado === 'entregado' && <button className="btn" disabled={ocupado} onClick={() => estado('facturado')}>Marcar facturado</button>}
        {editar && p.estado === 'facturado' && <button className="btn" disabled={ocupado} onClick={() => estado('cobrado')}>Marcar cobrado</button>}
      </div>
      {abierto && totalFalta > 0 && <p className="nota">"Despachar" se habilita cuando haya stock para todo el pedido. Las entregas parciales llegan con Distribución (Fase 4).</p>}
      {!abierto && p.estado !== 'cancelado' && <p className="nota">Las facturas y cobros se registrarán en Finanzas (Fase 5) y se enlazarán con este pedido.</p>}
      </div>}
    </>
  )
}

function Importar({ cadenas, sucs, prods, pcs, peds, iva, hoy: H, leido }: {
  cadenas: Cadena[]; sucs: Suc[]; prods: Prod[]; pcs: PC[]; peds: Pedido[]; iva: number; hoy: string; leido: (b: Borrador) => void
}) {
  const conorque = cadenas.find(c => /conorque|tiendas del sur/i.test(c.nombre))
  const [cadena, setCadena] = useState(conorque?.id || '')
  const [msg, setMsg] = useState('')
  const [texto, setTexto] = useState<string[] | null>(null)
  const [leyendo, setLeyendo] = useState(false)

  async function archivo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setMsg(''); setLeyendo(true)
    try {
      const buf = await file.arrayBuffer()
      const hash = await huella(buf)
      const lineas = await textoPdf(buf)
      if (!lineas.join('').trim()) { setLeyendo(false); return setMsg('Este PDF no tiene texto (parece una imagen escaneada). Ingresa el pedido manualmente.') }
      // Detecta el cliente por el texto si no se eligió
      const plano = normalizar(lineas.join(' '))
      let cid = cadena
      if (!cid) cid = cadenas.find(c => normalizar(c.nombre).split(/[\s/]+/).filter(w => w.length > 3).some(w => plano.includes(w)))?.id || ''
      // Códigos conocidos: del cliente (código comercial), código de barras e interno
      const codigos = new Map<string, CodigoConocido>()
      const norm = (s: string) => s.replace(/[^0-9A-Za-z-]/g, '').toUpperCase()
      for (const p of prods) {
        if (p.codigo_barras) codigos.set(norm(p.codigo_barras), { producto_id: p.id, codigo_comercial: null, precio: null })
        codigos.set(norm(p.codigo_interno), { producto_id: p.id, codigo_comercial: null, precio: null })
      }
      for (const pc of pcs.filter(x => x.cadena_id === cid && x.codigo_comercial))
        codigos.set(norm(pc.codigo_comercial!), { producto_id: pc.producto_id, codigo_comercial: pc.codigo_comercial, precio: pc.precio })
      for (const [k, v] of [...codigos]) if (/^0+\d/.test(k)) codigos.set(k.replace(/^0+/, ''), v)
      const o = interpretar(lineas, hash, codigos)
      // Sucursal: la de nombre más largo que aparezca en el texto
      const suc = sucs.filter(s => s.cadena_id === cid && plano.includes(normalizar(s.nombre))).sort((a, b) => b.nombre.length - a.nombre.length)[0]
      const avisos: string[] = []
      const dupHash = peds.find(p => p.archivo_hash === hash)
      if (dupHash) avisos.push(`Este mismo archivo ya se importó como el pedido ${dupHash.numero}.`)
      const dupNum = o.numero && peds.find(p => p.numero === o.numero && p.cadena_id === cid)
      if (dupNum) avisos.push(`Ya existe el pedido ${o.numero} para este cliente.`)
      if (!o.lineas.length) avisos.push('No encontré productos con códigos conocidos. Revisa las líneas no reconocidas o agrega los productos a mano.')
      // Junta líneas repetidas del mismo producto
      const lineasPed: Item[] = []
      for (const l of o.lineas) {
        const x = lineasPed.find(y => y.producto_id === l.producto_id)
        if (x) x.cantidad += l.cantidad
        else {
          const pc = cid ? precioDe(pcs, l.producto_id, cid, suc?.id || null, o.fechaPedido || H) : undefined
          lineasPed.push({ producto_id: l.producto_id, codigo_comercial: l.codigo, cantidad: l.cantidad, precio_unitario: l.precio ?? pc?.precio ?? 0, descuento_pct: 0 })
        }
      }
      setTexto(lineas)
      setLeyendo(false)
      leido({
        numero: o.numero || '', origen: 'pdf', cadena_id: cid, sucursal_id: suc?.id || null, fecha_pedido: o.fechaPedido && o.fechaPedido <= H ? o.fechaPedido : H,
        fecha_entrega: o.fechaEntrega || sumarDias(H, 3), iva_pct: iva, observaciones: `Importado de ${file.name}`, archivo_hash: hash, es_prueba: false,
        lineas: lineasPed, desconocidas: o.desconocidas, avisos
      })
    } catch (err) {
      setLeyendo(false)
      setMsg('No pude leer el PDF: ' + errorTexto(err))
    }
  }

  return (
    <div className="form">
      <Campo label="Cliente de la orden" ayuda="Así uso sus códigos de producto para reconocer las líneas.">
        <select value={cadena} onChange={e => setCadena(e.target.value)}><option value="">Detectar automáticamente</option>{cadenas.filter(c => c.activo).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
      <label className="zona-pdf">
        <b>{leyendo ? 'Leyendo el PDF…' : 'Elige la orden de compra en PDF'}</b>
        <p className="nota">Se lee en tu equipo, no se sube a ningún lado. Después revisas todo antes de confirmar.</p>
        <input type="file" accept="application/pdf" onChange={archivo} disabled={leyendo} />
      </label>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      {texto && <details><summary>Ver el texto leído</summary><pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{texto.join('\n')}</pre></details>}
      <p className="nota">Para reconocer los productos uso los códigos que tengas en el Catálogo (código interno, código de barras y códigos por cliente). Los que no reconozca los puedes asignar a mano y quedan guardados para la próxima orden.</p>
    </div>
  )
}
