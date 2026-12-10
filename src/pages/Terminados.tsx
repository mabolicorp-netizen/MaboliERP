import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFotos } from '../lib/fotos'
import { Aviso, Campo, Confirmar, Mini, Modal, Vacio, cant, num, txt } from '../components/ui'

export type Stock = {
  producto_id: string; nombre_comercial: string; codigo_interno: string; sabor_id: string | null; gramaje_g: number | null; foto_path: string | null
  estado: string; stock_minimo: number; stock_maximo: number | null; stock_seguridad: number; fisico: number; reservado: number; disponible: number
  por_vencer: number; no_comercializable: number; proximo_vencimiento: string | null; faltante_pedidos: number; a_fabricar: number
}
type Lote = { id: string; lote: string; fecha_elaboracion: string; vencimiento: string | null; cantidad_inicial: number; saldo: number; estado: string; motivo_estado: string | null }
type Mov = { id: number; tipo: string; cantidad: number; fecha: string; nota: string | null; producto_lotes: { lote: string } | null; pedidos: { numero: string } | null }

export const ESTADO_LOTE: Record<string, string> = { disponible: 'Disponible', bloqueado: 'Bloqueado', no_comercializable: 'No comercializable' }
export const TIPO_MOV_PROD: Record<string, string> = {
  produccion: 'Producción', inicial: 'Inventario inicial', ajuste_entrada: 'Ajuste (+)', despacho: 'Despacho', ajuste_salida: 'Ajuste (−)',
  baja: 'Baja', muestra: 'Muestra', estado: 'Cambio de estado'
}

export default function Terminados() {
  const { puede } = useAuth()
  const editar = puede('inventario', true)
  const [stock, setStock] = useState<Stock[]>([])
  const [colores, setColores] = useState<Record<string, string>>({})
  const [f, setF] = useState({ q: '', vista: 'activos' })
  const [sel, setSel] = useState<Stock | null>(null)
  const [ingreso, setIngreso] = useState<Stock | 'elegir' | null>(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const cargar = useCallback(async () => {
    const [s, c] = await Promise.all([
      supabase.from('v_stock_productos').select('*').order('nombre_comercial'),
      supabase.from('sabores').select('id,color')
    ])
    if (s.error) { setError(errorTexto(s.error)); return }
    setStock(s.data as Stock[])
    setColores(Object.fromEntries((c.data || []).map(r => [r.id, r.color])))
  }, [])
  useEffect(() => { cargar() }, [cargar])
  const fotos = useFotos(stock.map(s => s.foto_path))

  const lista = useMemo(() => stock.filter(s =>
    (f.vista === 'todos' || (f.vista === 'activos' && s.estado === 'activo') || (f.vista === 'fabricar' && s.a_fabricar > 0) ||
     (f.vista === 'vencer' && s.por_vencer > 0) || (f.vista === 'nocom' && s.no_comercializable > 0)) &&
    (!f.q || `${s.nombre_comercial} ${s.codigo_interno}`.toLowerCase().includes(f.q.toLowerCase()))), [stock, f])
  const activos = stock.filter(s => s.estado === 'activo')
  const tot = (k: keyof Stock) => activos.reduce((a, s) => a + Number(s[k] || 0), 0)

  return (
    <>
      <div className="encabezado"><h1>Productos terminados</h1>
        {editar && <button className="btn" onClick={() => setIngreso('elegir')}>+ Ingreso a bodega</button>}
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}
      <div className="kpis">
        <button className="kpi" style={{ textAlign: 'left' }} onClick={() => setF({ ...f, vista: 'activos' })}><b>{cant(tot('fisico'))}</b><span>unidades en bodega (aptas)</span></button>
        <div className="kpi"><b>{cant(tot('reservado'))}</b><span>reservadas por pedidos</span></div>
        <button className={`kpi ${tot('a_fabricar') ? 'alerta' : ''}`} style={{ textAlign: 'left' }} onClick={() => setF({ ...f, vista: 'fabricar' })}><b>{cant(tot('a_fabricar'))}</b><span>unidades por fabricar</span></button>
        <button className={`kpi ${tot('por_vencer') ? 'alerta' : ''}`} style={{ textAlign: 'left' }} onClick={() => setF({ ...f, vista: 'vencer' })}><b>{cant(tot('por_vencer'))}</b><span>unidades próximas a vencer</span></button>
        <button className="kpi" style={{ textAlign: 'left' }} onClick={() => setF({ ...f, vista: 'nocom' })}><b>{cant(tot('no_comercializable'))}</b><span>no comercializables</span></button>
      </div>
      <div className="tarjeta filtros">
        <input placeholder="Buscar producto o código" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        <select value={f.vista} onChange={e => setF({ ...f, vista: e.target.value })} aria-label="Vista">
          <option value="activos">Productos activos</option><option value="fabricar">Por fabricar</option><option value="vencer">Próximos a vencer</option>
          <option value="nocom">Con stock no comercializable</option><option value="todos">Todos</option>
        </select>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Producto</th><th className="n">Físico</th><th className="n">Reservado</th><th className="n">Disponible</th>
          <th className="n">Por vencer</th><th className="n">No comerc.</th><th>Próx. vence</th><th className="n">A fabricar</th><th></th></tr></thead><tbody>
          {lista.map(s => <tr key={s.producto_id} className={s.estado === 'activo' ? '' : 'apagado'}>
            <td data-l="Producto"><div className="prod-celda"><Mini url={s.foto_path ? fotos[s.foto_path] : undefined} color={s.sabor_id ? colores[s.sabor_id] : undefined} nombre={s.nombre_comercial} />
              <span><b>{s.nombre_comercial}</b><small>{s.codigo_interno}{s.gramaje_g ? ` · ${cant(s.gramaje_g)} g` : ''}</small></span></div></td>
            <td data-l="Físico" className="n">{cant(s.fisico)}</td>
            <td data-l="Reservado" className="n">{cant(s.reservado)}</td>
            <td data-l="Disponible" className={`n ${s.disponible < 0 || s.disponible < s.stock_minimo ? 'alerta' : ''}`}>{cant(s.disponible)}</td>
            <td data-l="Por vencer" className={`n ${s.por_vencer ? 'alerta' : ''}`}>{cant(s.por_vencer)}</td>
            <td data-l="No comerc." className="n">{cant(s.no_comercializable)}</td>
            <td data-l="Próx. vence" className="nw">{fecha(s.proximo_vencimiento)}</td>
            <td data-l="A fabricar" className="n">{s.a_fabricar ? <span className="estado falta">{cant(s.a_fabricar)}</span> : '—'}</td>
            <td><div className="fila">{editar && <button className="btn chico-b" onClick={() => setIngreso(s)}>Ingreso</button>}
              <button className="btn-claro chico" onClick={() => setSel(s)}>Lotes</button></div></td>
          </tr>)}
        </tbody></table> : <Vacio>{stock.length ? 'Nada coincide con los filtros.' : 'Aún no hay productos en el catálogo.'}</Vacio>}
      </div>
      <p className="nota"><b>Físico</b>: lo que está en bodega apto para vender. <b>Reservado</b>: lo comprometido en pedidos sin despachar. <b>A fabricar</b>: lo que falta para cubrir pedidos más el stock mínimo o de seguridad.
        Al despachar se usa primero el lote que vence antes (FEFO) y se respeta la vida útil mínima de cada cliente.</p>

      <Modal titulo={sel ? sel.nombre_comercial : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={820}>
        {sel && <Detalle s={sel} editar={editar} cambio={() => cargar()} />}
      </Modal>
      <Modal titulo="Ingreso a bodega" abierto={!!ingreso} cerrar={() => setIngreso(null)}>
        {ingreso && <FormIngreso s={ingreso === 'elegir' ? null : ingreso} productos={stock} listo={t => { setIngreso(null); setOk(t); cargar() }} />}
      </Modal>
    </>
  )
}

function Detalle({ s, editar, cambio }: { s: Stock; editar: boolean; cambio: () => void }) {
  const [lotes, setLotes] = useState<Lote[]>([])
  const [movs, setMovs] = useState<Mov[]>([])
  const [todos, setTodos] = useState(false)
  const [msg, setMsg] = useState('')
  const [salida, setSalida] = useState(false)
  const cargar = useCallback(async () => {
    let q = supabase.from('producto_lotes').select('*').eq('producto_id', s.producto_id).order('vencimiento', { nullsFirst: false })
    if (!todos) q = q.gt('saldo', 0)
    const [l, m] = await Promise.all([q, supabase.from('producto_movimientos').select('id,tipo,cantidad,fecha,nota,producto_lotes(lote),pedidos(numero)')
      .eq('producto_id', s.producto_id).order('id', { ascending: false }).limit(30)])
    setLotes((l.data || []) as Lote[]); setMovs((m.data || []) as unknown as Mov[])
  }, [s.producto_id, todos])
  useEffect(() => { cargar() }, [cargar])
  const H = hoy()

  async function estado(l: Lote, e: string) {
    const motivo = e === 'disponible' ? null : (prompt_motivo[e])
    const { error } = await supabase.rpc('producto_lote_estado', { p_lote: l.id, p_estado: e, p_motivo: motivo })
    if (error) setMsg(errorTexto(error)); else { setMsg(''); cargar(); cambio() }
  }

  return (
    <>
      <div className="resumen">
        <div><span>Físico</span><b>{cant(s.fisico)}</b></div><div><span>Reservado</span><b>{cant(s.reservado)}</b></div>
        <div><span>Disponible</span><b className={s.disponible < 0 ? 'alerta' : ''}>{cant(s.disponible)}</b></div>
        <div><span>Mínimo / seguridad</span><b>{cant(s.stock_minimo)} / {cant(s.stock_seguridad)}</b></div>
      </div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="encabezado"><h3>Lotes</h3><div className="fila">
        <label className="check"><input type="checkbox" checked={todos} onChange={e => setTodos(e.target.checked)} /> Ver también los agotados</label>
        {editar && <button className="btn-claro chico" onClick={() => setSalida(v => !v)}>{salida ? 'Cerrar' : 'Registrar salida o ajuste'}</button>}</div></div>
      {salida && <FormSalida s={s} lotes={lotes} listo={() => { setSalida(false); cargar(); cambio() }} />}
      {lotes.length ? <div className="tabla-env"><table className="tabla"><thead><tr><th>Lote</th><th>Elaboración</th><th>Vence</th><th className="n">Saldo</th><th>Estado</th>{editar && <th></th>}</tr></thead><tbody>
        {lotes.map(l => {
          const vencido = !!l.vencimiento && l.vencimiento < H
          return <tr key={l.id} className={l.saldo ? '' : 'apagado'}>
            <td><b>{l.lote}</b></td><td className="nw">{fecha(l.fecha_elaboracion)}</td>
            <td className={`nw ${vencido ? 'alerta' : ''}`}>{fecha(l.vencimiento)}{vencido && ' (vencido)'}</td>
            <td className="n">{cant(l.saldo)} / {cant(l.cantidad_inicial)}</td>
            <td><span className={`estado ${l.estado === 'disponible' && !vencido ? 'ok' : 'falta'}`}>{ESTADO_LOTE[l.estado]}</span>{l.motivo_estado && <div className="detalle">{l.motivo_estado}</div>}</td>
            {editar && <td><div className="fila">
              {l.estado !== 'disponible' && <Confirmar texto="Liberar" pregunta="¿Liberar para la venta?" accion={() => estado(l, 'disponible')} clase="btn-claro chico" />}
              {l.estado !== 'bloqueado' && <Confirmar texto="Bloquear" pregunta="¿Bloquear este lote?" accion={() => estado(l, 'bloqueado')} clase="btn-claro chico" />}
              {l.estado !== 'no_comercializable' && <Confirmar texto="No comercializable" pregunta="¿Marcar no comercializable?" accion={() => estado(l, 'no_comercializable')} clase="btn-claro chico" />}
            </div></td>}
          </tr>
        })}
      </tbody></table></div> : <p className="nota">Sin lotes con saldo.</p>}
      <div className="sub"><h3>Últimos movimientos</h3>
        {movs.length ? <div className="tabla-env"><table className="tabla"><thead><tr><th>Fecha</th><th>Tipo</th><th>Lote</th><th className="n">Cantidad</th><th>Detalle</th></tr></thead><tbody>
          {movs.map(m => <tr key={m.id}><td className="nw">{fecha(m.fecha)}</td><td>{TIPO_MOV_PROD[m.tipo]}</td><td>{m.producto_lotes?.lote || '—'}</td>
            <td className={`n ${m.cantidad < 0 ? 'alerta' : ''}`}>{m.tipo === 'estado' ? '' : (m.cantidad > 0 ? '+' : '') + cant(m.cantidad)}</td>
            <td className="detalle">{[m.pedidos?.numero && `Pedido ${m.pedidos.numero}`, m.nota].filter(Boolean).join(' · ')}</td></tr>)}
        </tbody></table></div> : <p className="nota">Sin movimientos.</p>}
      </div>
    </>
  )
}

const prompt_motivo: Record<string, string> = { bloqueado: 'Bloqueado por control de calidad', no_comercializable: 'Marcado no comercializable' }

function FormIngreso({ s, productos, listo }: { s: Stock | null; productos: Stock[]; listo: (t: string) => void }) {
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const pid = String(d.get('producto'))
    setOcupado(true)
    const { error } = await supabase.rpc('producto_entrada', {
      p_producto: pid, p_cantidad: num(d.get('cantidad')), p_lote: txt(d.get('lote')), p_elaboracion: txt(d.get('elaboracion')),
      p_vencimiento: txt(d.get('vencimiento')), p_tipo: d.get('tipo'), p_nota: txt(d.get('nota'))
    })
    setOcupado(false)
    if (error) setMsg(errorTexto(error)); else listo(`Ingreso registrado: ${d.get('cantidad')} unidades de ${productos.find(p => p.producto_id === pid)?.nombre_comercial}.`)
  }
  return (
    <form className="form" onSubmit={guardar}>
      <div className="grid2">
        <Campo label="Producto"><select name="producto" required defaultValue={s?.producto_id || ''}><option value="">Elige…</option>
          {productos.filter(p => p.estado !== 'inactivo' || p.producto_id === s?.producto_id).map(p => <option key={p.producto_id} value={p.producto_id}>{p.nombre_comercial} · {p.codigo_interno}</option>)}</select></Campo>
        <Campo label="Tipo"><select name="tipo" defaultValue="produccion"><option value="produccion">Producción terminada</option><option value="inicial">Inventario inicial</option><option value="ajuste_entrada">Ajuste (sobrante)</option></select></Campo>
        <Campo label="Unidades"><input name="cantidad" type="number" min="1" step="1" required /></Campo>
        <Campo label="Fecha de elaboración"><input name="elaboracion" type="date" defaultValue={hoy()} /></Campo>
        <Campo label="Lote" ayuda="Vacío = código del producto + fecha."><input name="lote" /></Campo>
        <Campo label="Vencimiento" ayuda="Vacío = elaboración + vida útil del catálogo."><input name="vencimiento" type="date" /></Campo>
        <Campo label="Nota"><input name="nota" /></Campo>
      </div>
      <p className="nota">Desde la Fase 3 la producción aprobada entra aquí sola; este ingreso manual sirve para cargar el inventario inicial y para ajustes.</p>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn" disabled={ocupado}>Registrar ingreso</button></div>
    </form>
  )
}

function FormSalida({ s, lotes, listo }: { s: Stock; lotes: Lote[]; listo: () => void }) {
  const [msg, setMsg] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const { error } = await supabase.rpc('producto_salida', {
      p_producto: s.producto_id, p_cantidad: num(d.get('cantidad')), p_tipo: d.get('tipo'), p_nota: txt(d.get('nota')), p_lote: txt(d.get('lote'))
    })
    if (error) setMsg(errorTexto(error)); else listo()
  }
  return (
    <form className="tarjeta" onSubmit={guardar} style={{ background: 'var(--crema)' }}>
      <div className="grid2">
        <Campo label="Motivo"><select name="tipo"><option value="ajuste_salida">Ajuste (faltante)</option><option value="baja">Baja (dañado o vencido)</option><option value="muestra">Muestra o degustación</option></select></Campo>
        <Campo label="Unidades"><input name="cantidad" type="number" min="1" step="1" required /></Campo>
        <Campo label="Lote" ayuda="Vacío = el que vence antes."><select name="lote"><option value="">Automático (FEFO)</option>{lotes.filter(l => l.saldo > 0).map(l => <option key={l.id} value={l.id}>{l.lote} · {l.saldo} u.</option>)}</select></Campo>
        <Campo label="Nota"><input name="nota" required placeholder="Explica el motivo" /></Campo>
      </div>
      <p className="nota">Los despachos se registran desde el pedido. Nada se borra: cada salida queda en el historial.</p>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn">Registrar salida</button></div>
    </form>
  )
}
