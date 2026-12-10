import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { ejecutar, type Paso } from '../lib/offline'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, cant, num, txt } from '../components/ui'
import MiJornada from '../components/MiJornada'
import { sumarDias } from './Materiales'
import { ESTADO_ORDEN, ESTADO_REG, cargarFormulas, consumoTeorico, type Empaque, type Ingrediente } from '../lib/produccion'

type Prod = { id: string; nombre_comercial: string; codigo_interno: string; gramaje_g: number | null; receta_id: string | null; sabor_id: string | null }
type Version = { id: string; receta_id: string; masa_kg_parada: number; merma_pct: number; estado: string }
type Orden = { id: string; fecha: string; producto_id: string; receta_version_id: string | null; unidades_plan: number; paradas: number; estado: string; motivo: string | null }
type Registro = {
  id: string; orden_id: string | null; fecha: string; producto_id: string; lote: string | null; unidades: number; kg: number | null; paradas: number
  merma_unidades: number; hora_inicio: string | null; hora_fin: string | null; personal: string | null; observaciones: string | null
  estado: string; motivo_rechazo: string | null; produccion_consumos: { material_id: string; cantidad: number; teorico: number | null }[]
}
type Mat = { id: string; nombre: string; unidad: string; tipo: string }

export const unidadesPorParada = (p?: Prod, v?: Version) =>
  p && v && p.gramaje_g ? Math.floor(Number(v.masa_kg_parada) * (1 - Number(v.merma_pct) / 100) * 1000 / Number(p.gramaje_g)) : 0

export default function RegistroProduccion() {
  const { puede } = useAuth()
  const registrar = puede('produccion', true), aprobar = puede('inventario', true)
  const [dia, setDia] = useState(hoy())
  const [prods, setProds] = useState<Prod[]>([])
  const [vers, setVers] = useState<Version[]>([])
  const [mats, setMats] = useState<Mat[]>([])
  const [form, setForm] = useState<{ ingredientes: Ingrediente[]; empaques: Empaque[] }>({ ingredientes: [], empaques: [] })
  const [ordenes, setOrdenes] = useState<Orden[]>([])
  const [regs, setRegs] = useState<Registro[]>([])
  const [pendAntes, setPendAntes] = useState(0)
  const [nuevo, setNuevo] = useState<{ orden?: Orden } | null>(null)
  const [ver, setVer] = useState<Registro | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'error'; m: string } | null>(null)

  useEffect(() => {
    Promise.all([
      supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g,receta_id,sabor_id').eq('estado', 'activo').order('nombre_comercial'),
      supabase.from('receta_versiones').select('id,receta_id,masa_kg_parada,merma_pct,estado'),
      supabase.from('materiales').select('id,nombre,unidad,tipo').eq('activo', true).order('nombre'),
      cargarFormulas()
    ]).then(([p, v, m, f]) => { setProds((p.data || []) as Prod[]); setVers((v.data || []) as Version[]); setMats((m.data || []) as Mat[]); setForm(f) })
  }, [])

  const cargar = useCallback(async () => {
    const [o, r, pa] = await Promise.all([
      supabase.from('produccion_ordenes').select('*').eq('fecha', dia).neq('estado', 'cancelada').order('creado'),
      supabase.from('produccion_registros').select('*, produccion_consumos(material_id,cantidad,teorico)').eq('fecha', dia).order('creado'),
      supabase.from('produccion_registros').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente').neq('fecha', dia)
    ])
    if (o.error || r.error) setMsg({ t: 'error', m: errorTexto(o.error || r.error) })
    setOrdenes((o.data || []) as Orden[]); setRegs((r.data || []) as Registro[]); setPendAntes(pa.count || 0)
  }, [dia])
  useEffect(() => { cargar() }, [cargar])

  const prod = (id: string) => prods.find(p => p.id === id)
  const mat = (id: string) => mats.find(m => m.id === id)
  const hecho = (o: Orden) => regs.filter(r => r.orden_id === o.id && r.estado !== 'rechazado').reduce((a, r) => a + r.unidades, 0)

  async function aprobarReg(r: Registro) {
    const { error } = await supabase.rpc('produccion_aprobar', { p_registro: r.id })
    if (error) setMsg({ t: 'error', m: errorTexto(error) })
    else { setMsg({ t: 'ok', m: `Aprobado: ${r.unidades} unidades entraron a bodega y se descontaron los materiales.` }); setVer(null); cargar() }
  }
  async function rechazarReg(r: Registro, motivo: string) {
    const { error } = await supabase.rpc('produccion_rechazar', { p_registro: r.id, p_motivo: motivo || 'Sin motivo' })
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setVer(null); cargar() }
  }
  async function borrar(r: Registro) {
    const { error } = await supabase.from('produccion_registros').delete().eq('id', r.id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else { setVer(null); cargar() }
  }

  return (
    <>
      <div className="encabezado"><h1>Registro diario</h1>
        {registrar && <button className="btn" onClick={() => setNuevo({})}>+ Registrar producción</button>}</div>
      <MiJornada />
      <div className="tarjeta dia-nav">
        <button className="btn-claro" onClick={() => setDia(sumarDias(dia, -1))} aria-label="Día anterior">←</button>
        <input type="date" value={dia} onChange={e => e.target.value && setDia(e.target.value)} aria-label="Día" />
        <button className="btn-claro" onClick={() => setDia(sumarDias(dia, 1))} aria-label="Día siguiente">→</button>
        {dia !== hoy() && <button className="btn-claro" onClick={() => setDia(hoy())}>Hoy</button>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {aprobar && pendAntes > 0 && <Aviso>Hay {pendAntes} registro(s) de otros días esperando aprobación. Revisa los días anteriores.</Aviso>}

      <section className="tarjeta"><h2>Plan del {fecha(dia)}</h2>
        {ordenes.length ? <div className="plan-hoy">{ordenes.map(o => {
          const p = prod(o.producto_id), h = hecho(o)
          return <div key={o.id} className="plan-item">
            <div><b>{p?.nombre_comercial || '—'}</b> <span className={`estado ${o.estado === 'terminada' ? 'ok' : o.estado === 'planificada' ? 'aviso' : 'recibido'}`}>{ESTADO_ORDEN[o.estado]}</span>
              <div className="detalle">{cant(o.paradas, 2)} paradas · {o.unidades_plan} unidades{o.motivo ? ` · ${o.motivo}` : ''}</div>
              <div className="barra-avance"><i style={{ width: `${Math.min(100, h / o.unidades_plan * 100)}%` }} /></div>
              <small>{h} de {o.unidades_plan} registradas</small></div>
            {registrar && o.estado !== 'terminada' && <button className="btn chico-b" onClick={() => setNuevo({ orden: o })}>Registrar</button>}
          </div>
        })}</div> : <Vacio>No hay producción planificada para este día.</Vacio>}
      </section>

      <section className="tarjeta tabla-env"><h2>Lo que se produjo</h2>
        {regs.length ? <table className="tabla apilable"><thead><tr><th>Producto</th><th className="n">Paradas</th><th className="n">Unidades</th><th className="n">Merma</th><th>Horario</th><th>Estado</th><th></th></tr></thead><tbody>
          {regs.map(r => <tr key={r.id}>
            <td data-l="Producto"><b>{prod(r.producto_id)?.nombre_comercial || '—'}</b><div className="detalle">{[r.lote && `Lote ${r.lote}`, r.personal].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Paradas" className="n">{cant(r.paradas, 2)}</td><td data-l="Unidades" className="n">{r.unidades}</td>
            <td data-l="Merma" className={`n ${r.merma_unidades ? 'alerta' : ''}`}>{r.merma_unidades}</td>
            <td data-l="Horario" className="nw">{r.hora_inicio ? `${r.hora_inicio.slice(0, 5)}–${r.hora_fin?.slice(0, 5) || '…'}` : '—'}</td>
            <td data-l="Estado"><span className={`estado ${r.estado === 'aprobado' ? 'ok' : r.estado === 'rechazado' ? 'falta' : 'aviso'}`}>{ESTADO_REG[r.estado]}</span></td>
            <td><button className="btn-claro chico" onClick={() => setVer(r)}>{aprobar && r.estado === 'pendiente' ? 'Revisar' : 'Ver'}</button></td>
          </tr>)}
        </tbody></table> : <Vacio>Aún no se registra producción este día.</Vacio>}
      </section>
      <p className="nota">Lo registrado queda "por aprobar". Al aprobarlo, el producto entra a bodega con su lote y se descuentan los ingredientes y empaques usados.</p>

      <Modal titulo={nuevo?.orden ? `Registrar · ${prod(nuevo.orden.producto_id)?.nombre_comercial}` : 'Registrar producción'} abierto={!!nuevo} cerrar={() => setNuevo(null)} ancho={760}>
        {nuevo && <FormRegistro dia={dia} orden={nuevo.orden} prods={prods} vers={vers} mats={mats} formulas={form}
          listo={() => { setNuevo(null); setMsg({ t: 'ok', m: 'Producción registrada. Queda por aprobar.' }); cargar() }} />}
      </Modal>
      <Modal titulo={ver ? `${prod(ver.producto_id)?.nombre_comercial} · ${fecha(ver.fecha)}` : ''} abierto={!!ver} cerrar={() => setVer(null)} ancho={720}>
        {ver && <Detalle r={ver} mat={mat} aprobar={aprobar} registrar={registrar} onAprobar={() => aprobarReg(ver)} onRechazar={m => rechazarReg(ver, m)} onBorrar={() => borrar(ver)} />}
      </Modal>
    </>
  )
}

function Detalle({ r, mat, aprobar, registrar, onAprobar, onRechazar, onBorrar }: {
  r: Registro; mat: (id: string) => Mat | undefined; aprobar: boolean; registrar: boolean; onAprobar: () => void; onRechazar: (m: string) => void; onBorrar: () => void
}) {
  const [motivo, setMotivo] = useState('')
  return (
    <div className="form">
      <div className="resumen">
        <div><span>Paradas</span><b>{cant(r.paradas, 2)}</b></div><div><span>Unidades buenas</span><b>{r.unidades}</b></div>
        <div><span>Merma</span><b>{r.merma_unidades}</b></div>{r.kg != null && <div><span>Kg</span><b>{cant(r.kg)}</b></div>}
      </div>
      {r.observaciones && <p><b>Observaciones:</b> {r.observaciones}</p>}
      {r.motivo_rechazo && <Aviso tipo="error">Rechazado: {r.motivo_rechazo}</Aviso>}
      <h3>Consumo de materiales</h3>
      {r.produccion_consumos.length ? <table className="tabla"><thead><tr><th>Material</th><th className="n">Según receta</th><th className="n">Real</th><th className="n">Diferencia</th></tr></thead><tbody>
        {r.produccion_consumos.map(c => {
          const m = mat(c.material_id), dif = c.teorico != null ? Number(c.cantidad) - Number(c.teorico) : null
          const pct = dif != null && Number(c.teorico) > 0 ? dif / Number(c.teorico) * 100 : 0
          return <tr key={c.material_id}><td>{m?.nombre || '—'}</td><td className="n">{c.teorico != null ? `${cant(c.teorico)} ${m?.unidad || ''}` : '—'}</td>
            <td className="n">{cant(c.cantidad)} {m?.unidad}</td><td className={`n ${Math.abs(pct) > 5 ? 'alerta' : ''}`}>{dif == null ? '—' : `${dif > 0 ? '+' : ''}${cant(dif)} (${Math.round(pct)} %)`}</td></tr>
        })}
      </tbody></table> : <p className="nota">No se registraron consumos.</p>}
      {r.estado === 'pendiente' && <div className="acciones">
        {aprobar && <>
          <input placeholder="Motivo si se rechaza" value={motivo} onChange={e => setMotivo(e.target.value)} aria-label="Motivo de rechazo" />
          <Confirmar texto="Rechazar" pregunta="¿Rechazar este registro?" accion={() => onRechazar(motivo)} />
          <Confirmar texto="Aprobar y pasar a bodega" clase="btn" pregunta="¿Aprobar? Entra a bodega y descuenta materiales." accion={onAprobar} />
        </>}
        {registrar && !aprobar && <Confirmar texto="Borrar registro" pregunta="¿Borrar este registro?" accion={onBorrar} />}
      </div>}
    </div>
  )
}

function FormRegistro({ dia, orden, prods, vers, mats, formulas, listo }: {
  dia: string; orden?: Orden; prods: Prod[]; vers: Version[]; mats: Mat[]; formulas: { ingredientes: Ingrediente[]; empaques: Empaque[] }; listo: () => void
}) {
  const [pid, setPid] = useState(orden?.producto_id || '')
  const p = prods.find(x => x.id === pid)
  const version = orden?.receta_version_id ? vers.find(v => v.id === orden.receta_version_id) : vers.find(v => v.receta_id === p?.receta_id && v.estado === 'vigente')
  const upp = unidadesPorParada(p, version)
  const [paradas, setParadas] = useState(orden ? Number(orden.paradas) : 1)
  const [unidades, setUnidades] = useState<number | ''>('')
  const unid = unidades === '' ? paradas * upp : unidades
  const teorico = useMemo(() => pid ? consumoTeorico(formulas, version?.id || null, pid, paradas, Number(unid) || 0) : {}, [formulas, version, pid, paradas, unid])
  const [real, setReal] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [maqs, setMaqs] = useState<{ id: string; nombre: string }[]>([])
  const [usadas, setUsadas] = useState<string[]>([])
  useEffect(() => { supabase.from('maquinas').select('id,nombre').neq('estado', 'baja').order('nombre').then(r => setMaqs(r.data || [])) }, [])
  const lineas = [...Object.keys(teorico), ...extra.filter(x => !(x in teorico))]

  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!pid) { setMsg('Elige el producto.'); return }
    const d = new FormData(e.currentTarget)
    setOcupado(true); setMsg('')
    const rid = crypto.randomUUID()
    const cons = lineas.map(m => ({ registro_id: rid, material_id: m, cantidad: real[m] !== undefined && real[m] !== '' ? Number(real[m]) : (teorico[m] || 0), teorico: m in teorico ? Math.round(teorico[m] * 1000) / 1000 : null }))
      .filter(c => c.cantidad > 0 || c.teorico)
    const pasos: Paso[] = [{ t: 'upsert', tabla: 'produccion_registros', filas: [{
      id: rid, orden_id: orden?.id || null, fecha: dia, producto_id: pid, lote: txt(d.get('lote')), unidades: Number(unid) || 0, kg: num(d.get('kg')),
      paradas, merma_unidades: num(d.get('merma')) ?? 0, hora_inicio: txt(d.get('hora_inicio')), hora_fin: txt(d.get('hora_fin')),
      personal: txt(d.get('personal')), observaciones: txt(d.get('observaciones')) }] }]
    if (usadas.length) pasos.push({ t: 'upsert', tabla: 'registro_maquinas', filas: usadas.map(maquina_id => ({ registro_id: rid, maquina_id })), conflicto: 'registro_id,maquina_id' })
    if (cons.length) pasos.push({ t: 'upsert', tabla: 'produccion_consumos', filas: cons, conflicto: 'registro_id,material_id' })
    try {
      const r = await ejecutar(`Producción ${p?.nombre_comercial || ''} ${dia}`, pasos)
      if (r === 'en_cola') { setOcupado(false); setMsg('Sin internet: el registro quedó guardado en este celular y se enviará solo al volver la señal.'); setTimeout(listo, 2500); return }
    } catch (e) {
      await supabase.from('produccion_registros').delete().eq('id', rid).eq('estado', 'pendiente')
      setOcupado(false); setMsg(errorTexto(e)); return
    }
    setOcupado(false); listo()
  }
  return (
    <form className="form" onSubmit={guardar}>
      <div className="grid2">
        {!orden && <Campo label="Producto"><select value={pid} onChange={e => { setPid(e.target.value); setReal({}) }} required>
          <option value="">— Elige —</option>{prods.map(x => <option key={x.id} value={x.id}>{x.nombre_comercial}</option>)}</select></Campo>}
        <Campo label="Paradas hechas" ayuda={upp ? `Cada parada rinde unas ${upp} unidades.` : p && !version ? 'Este producto no tiene receta vigente.' : undefined}>
          <input type="number" step="0.25" min="0.25" value={paradas} onChange={e => setParadas(Number(e.target.value) || 0)} required /></Campo>
        <Campo label="Unidades buenas" ayuda={upp && unidades === '' ? 'Calculado; corrígelo con lo que salió de verdad.' : undefined}>
          <input type="number" min="0" step="1" value={unid} onChange={e => setUnidades(e.target.value === '' ? '' : Number(e.target.value))} required /></Campo>
        <Campo label="Unidades dañadas (merma)"><input name="merma" type="number" min="0" step="1" defaultValue={0} /></Campo>
        <Campo label="Lote" ayuda="Vacío = código del producto + fecha."><input name="lote" /></Campo>
        <Campo label="Kg producidos (opcional)"><input name="kg" type="number" step="0.001" min="0" /></Campo>
        <Campo label="Hora de inicio"><input name="hora_inicio" type="time" /></Campo>
        <Campo label="Hora de fin"><input name="hora_fin" type="time" /></Campo>
        <Campo label="Quiénes trabajaron"><input name="personal" /></Campo>
        <Campo label="Observaciones"><input name="observaciones" /></Campo>
      </div>
      {maqs.length > 0 && <div className="fila" style={{ margin: '6px 0 10px' }}><b>Máquinas usadas:</b>
        {maqs.map(m => <label key={m.id} className="fila"><input type="checkbox" checked={usadas.includes(m.id)} onChange={e => setUsadas(e.target.checked ? [...usadas, m.id] : usadas.filter(x => x !== m.id))} /> {m.nombre}</label>)}</div>}
      {pid && <div className="sub"><h3>Materiales usados</h3>
        {lineas.length ? <table className="tabla lineas-ped"><thead><tr><th>Material</th><th className="n">Según receta</th><th className="n">Real</th></tr></thead><tbody>
          {lineas.map(m => { const mm = mats.find(x => x.id === m); return <tr key={m}><td>{mm?.nombre || '—'}</td>
            <td className="n">{m in teorico ? `${cant(teorico[m])} ${mm?.unidad || ''}` : '—'}</td>
            <td className="n"><input type="number" step="any" min="0" className="num" placeholder={m in teorico ? String(Math.round(teorico[m] * 1000) / 1000) : '0'}
              value={real[m] ?? ''} onChange={e => setReal({ ...real, [m]: e.target.value })} aria-label={`Real ${mm?.nombre}`} /> {mm?.unidad}</td></tr> })}
        </tbody></table> : <p className="nota">Sin receta ni empaques: agrega los materiales a mano.</p>}
        <select value="" onChange={e => e.target.value && setExtra([...extra, e.target.value])} aria-label="Agregar material">
          <option value="">+ Agregar otro material</option>{mats.filter(m => !lineas.includes(m.id)).map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</select>
        <p className="nota">Si dejas "Real" vacío se toma lo de la receta.</p></div>}
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <div className="acciones"><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button></div>
    </form>
  )
}
