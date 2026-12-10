import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, cant, num, txt } from '../components/ui'

export type Material = {
  id: string; tipo: string; codigo: string | null; nombre: string; unidad: string; unidad_compra: string | null; factor_compra: number
  stock_minimo: number; stock_maximo: number | null; ubicacion: string | null; proveedor: string | null; tiempo_reposicion_dias: number | null
  activo: boolean; es_prueba: boolean; stock: number; proximo_vencimiento: string | null; bajo_minimo: boolean
}
type Lote = { id: string; lote: string; fecha_ingreso: string; vencimiento: string | null; cantidad_inicial: number; saldo: number; costo_unitario: number; ubicacion: string | null }

export const TIPOS_MAT: Record<string, string> = { materia_prima: 'Materia prima', empaque: 'Empaque', insumo: 'Insumo', limpieza: 'Limpieza' }
const UNIDADES = ['g', 'kg', 'ml', 'l', 'unidad', 'lámina', 'rollo']

export default function Materiales({ grupo }: { grupo: 'materias' | 'empaques' }) {
  const { puede } = useAuth()
  const editar = puede('inventario', true), verCostos = puede('costos')
  const tipos = grupo === 'materias' ? ['materia_prima'] : ['empaque', 'insumo', 'limpieza']
  const [mats, setMats] = useState<Material[]>([])
  const [costos, setCostos] = useState<Record<string, { prom: number; ultimo: number | null }>>({})
  const [f, setF] = useState({ q: '', tipo: '', criticos: false, activos: true })
  const [sel, setSel] = useState<Material | 'nuevo' | null>(null)
  const [mov, setMov] = useState<{ m: Material; modo: 'entrada' | 'salida' | 'conteo' } | null>(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [reserva, setReserva] = useState<Record<string, number>>({})
  const [llega, setLlega] = useState<Record<string, number>>({})

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('v_materiales').select('*').in('tipo', tipos).order('nombre')
    if (error) { setError(errorTexto(error)); return }
    setMats(data as Material[])
    const [r, l] = await Promise.all([supabase.from('v_material_reservas').select('material_id,reservado'), supabase.from('v_material_por_recibir').select('material_id,por_recibir')])
    setReserva(Object.fromEntries((r.data || []).map(x => [x.material_id, Number(x.reservado)])))
    setLlega(Object.fromEntries((l.data || []).map(x => [x.material_id, Number(x.por_recibir)])))
    if (verCostos) {
      const { data: c } = await supabase.from('material_costos').select('material_id,costo_promedio,ultimo_precio_compra')
      setCostos(Object.fromEntries((c || []).map(r => [r.material_id, { prom: Number(r.costo_promedio), ultimo: r.ultimo_precio_compra == null ? null : Number(r.ultimo_precio_compra) }])))
    }
  }, [grupo, verCostos]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar() }, [cargar])

  const H = hoy()
  const lista = useMemo(() => mats.filter(m => (!f.activos || m.activo) && (!f.tipo || m.tipo === f.tipo) && (!f.criticos || m.bajo_minimo) &&
    (!f.q || `${m.nombre} ${m.codigo || ''} ${m.proveedor || ''}`.toLowerCase().includes(f.q.toLowerCase()))), [mats, f])
  const criticos = mats.filter(m => m.activo && m.bajo_minimo).length
  const venceProx = mats.filter(m => m.activo && m.proximo_vencimiento && m.proximo_vencimiento <= sumarDias(H, 30)).length
  const valor = verCostos ? mats.reduce((s, m) => s + Number(m.stock) * (costos[m.id]?.prom || 0), 0) : 0

  return (
    <>
      <div className="encabezado"><h1>{grupo === 'materias' ? 'Materias primas' : 'Empaques e insumos'}</h1>
        {editar && <button className="btn" onClick={() => setSel('nuevo')}>+ Nuevo {grupo === 'materias' ? 'ingrediente' : 'material'}</button>}
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {ok && <Aviso tipo="ok">{ok}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b>{mats.filter(m => m.activo).length}</b><span>registrados</span></div>
        <button className={`kpi ${criticos ? 'alerta' : ''}`} style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setF({ ...f, criticos: !f.criticos })}><b>{criticos}</b><span>bajo el mínimo {f.criticos ? '(filtrando)' : ''}</span></button>
        <div className={`kpi ${venceProx ? 'alerta' : ''}`}><b>{venceProx}</b><span>vencen en 30 días</span></div>
        {verCostos && <div className="kpi"><b style={{ fontSize: 26 }}>{dinero(Math.round(valor * 100) / 100)}</b><span>valor en bodega (costo promedio)</span></div>}
      </div>
      <div className="tarjeta filtros">
        <input placeholder="Buscar nombre, código o proveedor" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Buscar" />
        {grupo === 'empaques' && <select value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })} aria-label="Tipo"><option value="">Todos los tipos</option>{tipos.map(t => <option key={t} value={t}>{TIPOS_MAT[t]}</option>)}</select>}
        <label className="check"><input type="checkbox" checked={f.criticos} onChange={e => setF({ ...f, criticos: e.target.checked })} /> Sólo bajo el mínimo</label>
        <label className="check"><input type="checkbox" checked={f.activos} onChange={e => setF({ ...f, activos: e.target.checked })} /> Sólo activos</label>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr>
          <th>Nombre</th>{grupo === 'empaques' && <th>Tipo</th>}<th className="n">Stock</th><th className="n">Mínimo</th><th>Próx. vence</th>
          {verCostos && <th className="n">Costo prom.</th>}<th>Ubicación</th><th></th></tr></thead><tbody>
          {lista.map(m => <tr key={m.id} className={m.activo ? '' : 'apagado'}>
            <td data-l="Nombre"><b>{m.nombre}</b>{m.es_prueba && <em className="chip prueba">PRUEBA</em>}<div className="detalle">{[m.codigo, m.proveedor].filter(Boolean).join(' · ')}</div></td>
            {grupo === 'empaques' && <td data-l="Tipo">{TIPOS_MAT[m.tipo]}</td>}
            <td data-l="Stock" className={`n ${m.bajo_minimo ? 'alerta' : ''}`}>{cant(m.stock)} {m.unidad}
              {m.unidad_compra && m.factor_compra > 1 && <div className="detalle">≈ {cant(m.stock / m.factor_compra, 2)} {m.unidad_compra}</div>}
              {reserva[m.id] > 0 && <div className={`detalle ${reserva[m.id] > m.stock ? 'alerta' : ''}`}>reservado {cant(reserva[m.id])} · libre {cant(m.stock - reserva[m.id])}</div>}
              {llega[m.id] > 0 && <div className="detalle">por llegar {cant(llega[m.id])}</div>}</td>
            <td data-l="Mínimo" className="n">{cant(m.stock_minimo)} {m.unidad}</td>
            <td data-l="Próx. vence" className={`nw ${m.proximo_vencimiento && m.proximo_vencimiento <= sumarDias(H, 30) ? 'alerta' : ''}`}>{fecha(m.proximo_vencimiento)}</td>
            {verCostos && <td data-l="Costo prom." className="n">{costos[m.id] ? `${dinero(costos[m.id].prom)} / ${m.unidad}` : '—'}</td>}
            <td data-l="Ubicación">{m.ubicacion || '—'}</td>
            <td><div className="fila">
              {editar && m.activo && <><button className="btn chico-b" onClick={() => setMov({ m, modo: 'entrada' })}>Entrada</button>
                <button className="btn-claro chico" onClick={() => setMov({ m, modo: 'salida' })}>Salida</button>
                <button className="btn-claro chico" onClick={() => setMov({ m, modo: 'conteo' })}>Conteo</button></>}
              <button className="btn-claro chico" onClick={() => setSel(m)}>{editar ? 'Editar' : 'Ver'}</button></div></td>
          </tr>)}
        </tbody></table> : <Vacio>{mats.length ? 'Nada coincide con los filtros.' : 'Aún no hay registros. Agrega el primero con el botón de arriba.'}</Vacio>}
      </div>
      <p className="nota">Las cantidades se guardan en la unidad de consumo (la que usan las recetas). Al registrar una compra puedes escribirla en la unidad de compra y el sistema convierte. Cada salida usa primero el lote que vence antes.</p>

      <Modal titulo={sel === 'nuevo' ? 'Nuevo material' : sel ? sel.nombre : ''} abierto={!!sel} cerrar={() => setSel(null)} ancho={760}>
        {sel && <FormMaterial m={sel === 'nuevo' ? null : sel} tipos={tipos} editar={editar} verCostos={verCostos} listo={() => { setSel(null); cargar() }} />}
      </Modal>
      <Modal titulo={mov ? `${mov.modo === 'entrada' ? 'Entrada' : mov.modo === 'salida' ? 'Salida' : 'Conteo físico'} · ${mov.m.nombre}` : ''} abierto={!!mov} cerrar={() => setMov(null)}>
        {mov && <FormMovimiento m={mov.m} modo={mov.modo} verCostos={verCostos} listo={t => { setMov(null); setOk(t); cargar() }} />}
      </Modal>
    </>
  )
}

export const sumarDias = (iso: string, d: number) => {
  const [y, m, dd] = iso.split('-').map(Number)
  const x = new Date(y, m - 1, dd + d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

function FormMaterial({ m, tipos, editar, verCostos, listo }: { m: Material | null; tipos: string[]; editar: boolean; verCostos: boolean; listo: () => void }) {
  const [msg, setMsg] = useState('')
  const [lotes, setLotes] = useState<Lote[]>([])
  useEffect(() => {
    if (m) supabase.from('material_lotes').select('*').eq('material_id', m.id).gt('saldo', 0).order('vencimiento', { nullsFirst: false })
      .then(({ data }) => setLotes((data || []) as Lote[]))
  }, [m])
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const fila = {
      tipo: d.get('tipo'), codigo: txt(d.get('codigo')), nombre: String(d.get('nombre')).trim(), unidad: d.get('unidad'),
      unidad_compra: txt(d.get('unidad_compra')), factor_compra: num(d.get('factor_compra')) ?? 1, stock_minimo: num(d.get('stock_minimo')) ?? 0,
      stock_maximo: num(d.get('stock_maximo')), ubicacion: txt(d.get('ubicacion')), proveedor: txt(d.get('proveedor')),
      tiempo_reposicion_dias: num(d.get('tiempo_reposicion_dias')), activo: d.get('activo') === 'on', es_prueba: d.get('es_prueba') === 'on'
    }
    const { error } = m ? await supabase.from('materiales').update(fila).eq('id', m.id) : await supabase.from('materiales').insert(fila)
    if (error) setMsg(errorTexto(error)); else listo()
  }
  return (
    <form className="form" onSubmit={guardar}>
      <fieldset disabled={!editar} className="grid2">
        <Campo label="Nombre"><input name="nombre" required defaultValue={m?.nombre} /></Campo>
        <Campo label="Tipo"><select name="tipo" defaultValue={m?.tipo || tipos[0]}>{tipos.map(t => <option key={t} value={t}>{TIPOS_MAT[t]}</option>)}</select></Campo>
        <Campo label="Código interno (opcional)"><input name="codigo" defaultValue={m?.codigo || ''} /></Campo>
        <Campo label="Unidad de consumo" ayuda="La que usan las recetas. Ej.: g para harina, unidad para fundas.">
          <select name="unidad" defaultValue={m?.unidad || (tipos[0] === 'materia_prima' ? 'g' : 'unidad')}>{UNIDADES.map(u => <option key={u}>{u}</option>)}</select></Campo>
        <Campo label="Presentación de compra" ayuda="Ej.: saco 50 kg, paquete x 1000"><input name="unidad_compra" defaultValue={m?.unidad_compra || ''} /></Campo>
        <Campo label="¿Cuántas unidades de consumo trae?" ayuda="Ej.: un saco de 50 kg trae 50000 g"><input name="factor_compra" type="number" step="any" min="0.0001" defaultValue={m?.factor_compra ?? 1} /></Campo>
        <Campo label="Stock mínimo (unidad de consumo)"><input name="stock_minimo" type="number" step="any" min="0" defaultValue={m?.stock_minimo ?? 0} /></Campo>
        <Campo label="Stock máximo"><input name="stock_maximo" type="number" step="any" min="0" defaultValue={m?.stock_maximo ?? ''} /></Campo>
        <Campo label="Proveedor principal"><input name="proveedor" defaultValue={m?.proveedor || ''} /></Campo>
        <Campo label="Tiempo de reposición (días)"><input name="tiempo_reposicion_dias" type="number" min="0" defaultValue={m?.tiempo_reposicion_dias ?? ''} /></Campo>
        <Campo label="Ubicación en bodega"><input name="ubicacion" defaultValue={m?.ubicacion || ''} /></Campo>
        <div>
          <label className="check"><input type="checkbox" name="activo" defaultChecked={m ? m.activo : true} /> Activo</label>
          <label className="check"><input type="checkbox" name="es_prueba" defaultChecked={m?.es_prueba} /> Dato de prueba</label>
        </div>
      </fieldset>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      {editar && <div className="acciones"><button className="btn">Guardar</button></div>}
      {m && <div className="sub"><h3>Lotes con saldo</h3>
        {lotes.length ? <table className="tabla"><thead><tr><th>Lote</th><th>Ingreso</th><th>Vence</th><th className="n">Saldo</th>{verCostos && <th className="n">Costo</th>}</tr></thead><tbody>
          {lotes.map(l => <tr key={l.id}><td>{l.lote}</td><td className="nw">{fecha(l.fecha_ingreso)}</td><td className="nw">{fecha(l.vencimiento)}</td>
            <td className="n">{cant(l.saldo)} {m.unidad}</td>{verCostos && <td className="n">{dinero(l.costo_unitario)}</td>}</tr>)}
        </tbody></table> : <p className="nota">Sin existencias.</p>}</div>}
    </form>
  )
}

function FormMovimiento({ m, modo, verCostos, listo }: { m: Material; modo: 'entrada' | 'salida' | 'conteo'; verCostos: boolean; listo: (t: string) => void }) {
  const [msg, setMsg] = useState('')
  const [enCompra, setEnCompra] = useState(!!m.unidad_compra && m.factor_compra > 1)
  const [ocupado, setOcupado] = useState(false)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    setOcupado(true); setMsg('')
    let r
    if (modo === 'entrada') {
      r = await supabase.rpc('material_entrada', {
        p_material: m.id, p_cantidad: num(d.get('cantidad')), p_en_unidad_compra: enCompra, p_costo_total: num(d.get('costo_total')),
        p_lote: txt(d.get('lote')), p_vencimiento: txt(d.get('vencimiento')), p_tipo: d.get('tipo'), p_fecha: txt(d.get('fecha')),
        p_referencia: txt(d.get('referencia')), p_nota: txt(d.get('nota')), p_ubicacion: null
      })
    } else if (modo === 'salida') {
      r = await supabase.rpc('material_salida', {
        p_material: m.id, p_cantidad: num(d.get('cantidad')), p_tipo: d.get('tipo'), p_fecha: txt(d.get('fecha')),
        p_referencia: txt(d.get('referencia')), p_nota: txt(d.get('nota')), p_lote: null
      })
    } else {
      r = await supabase.rpc('material_conteo', { p_material: m.id, p_contado: num(d.get('cantidad')), p_nota: txt(d.get('nota')) })
    }
    setOcupado(false)
    if (r.error) { setMsg(errorTexto(r.error)); return }
    listo(modo === 'conteo' ? `Conteo de ${m.nombre} registrado (diferencia ${cant(Number(r.data))} ${m.unidad}).` : `${modo === 'entrada' ? 'Entrada' : 'Salida'} de ${m.nombre} registrada.`)
  }
  return (
    <form className="form" onSubmit={guardar}>
      <p className="nota">Stock actual: <b>{cant(m.stock)} {m.unidad}</b></p>
      <div className="grid2">
        {modo === 'entrada' && <Campo label="Tipo"><select name="tipo" defaultValue="compra"><option value="compra">Compra</option><option value="inicial">Inventario inicial</option><option value="ajuste_entrada">Ajuste (sobrante)</option></select></Campo>}
        {modo === 'salida' && <Campo label="Motivo"><select name="tipo" defaultValue="consumo"><option value="consumo">Consumo en producción</option><option value="merma">Merma</option><option value="baja">Baja (vencido o dañado)</option><option value="devolucion_proveedor">Devolución al proveedor</option><option value="ajuste_salida">Ajuste (faltante)</option></select></Campo>}
        <Campo label={modo === 'conteo' ? `Cantidad contada (${m.unidad})` : `Cantidad (${modo === 'entrada' && enCompra ? m.unidad_compra : m.unidad})`}>
          <input name="cantidad" type="number" step="any" min="0" required autoFocus /></Campo>
        {modo === 'entrada' && m.unidad_compra && m.factor_compra > 1 && <label className="check"><input type="checkbox" checked={enCompra} onChange={e => setEnCompra(e.target.checked)} /> Escribir en {m.unidad_compra} (1 = {cant(m.factor_compra)} {m.unidad})</label>}
        {modo === 'entrada' && <>
          <Campo label="Costo total de esta entrada (USD)" ayuda={verCostos ? 'Vacío = se usa el costo promedio actual.' : 'Vacío si no lo sabes.'}><input name="costo_total" type="number" step="0.01" min="0" /></Campo>
          <Campo label="Lote del proveedor" ayuda="Vacío = se genera uno."><input name="lote" /></Campo>
          <Campo label="Vencimiento"><input name="vencimiento" type="date" /></Campo>
        </>}
        {modo !== 'conteo' && <><Campo label="Fecha"><input name="fecha" type="date" defaultValue={hoy()} /></Campo>
          <Campo label="Referencia" ayuda="N° de factura, orden, etc."><input name="referencia" /></Campo></>}
        <Campo label="Nota"><input name="nota" /></Campo>
      </div>
      {modo === 'conteo' && <p className="nota">El sistema registra la diferencia como un ajuste; no se borra nada del historial.</p>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar'}</button></div>
    </form>
  )
}
