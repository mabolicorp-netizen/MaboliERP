import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import {
  type Categoria, type Cuenta, type CxP, type Fondo, CLASE_ESTADO, ESTADO_CXP, METODO, abrirComprobante, cargarCategorias, cargarCuentas,
  descargarCSV, r2, subirComprobante, suma
} from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null
type Pago = { id: string; cuenta_pagar_id: string | null; fecha: string; valor: number; cuenta_id: string; metodo: string; referencia: string | null; fondo_id: string | null; estado: string; notas: string | null; creado: string }

/* ------------------------------------------------------------------ */
/* Cuentas por pagar con aprobación de pagos                           */
/* ------------------------------------------------------------------ */
export default function Pagar() {
  const { puede, esAdmin } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [cxp, setCxp] = useState<CxP[]>([])
  const [pagos, setPagos] = useState<Pago[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [cats, setCats] = useState<Categoria[]>([])
  const [fondos, setFondos] = useState<Fondo[]>([])
  const [provs, setProvs] = useState<{ id: string; nombre: string; credito_dias: number }[]>([])
  const [tab, setTab] = useState<'pendientes' | 'aprobar' | 'pagadas'>('pendientes')
  const [modal, setModal] = useState<{ t: 'nueva' } | { t: 'pagar'; c: CxP } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [c, p, cu, ca, fo, pr] = await Promise.all([
      supabase.from('v_cuentas_pagar').select('*').order('fecha_vencimiento'),
      supabase.from('pagos').select('*').order('creado', { ascending: false }).limit(300),
      cargarCuentas(true), cargarCategorias(), supabase.from('v_fondos').select('*').eq('activo', true).order('prioridad'),
      supabase.from('proveedores').select('id,nombre,credito_dias').order('nombre')
    ])
    if (c.error) setMsg({ t: 'error', m: errorTexto(c.error) })
    setCxp((c.data || []) as CxP[]); setPagos((p.data || []) as Pago[]); setCuentas(cu); setCats(ca); setFondos((fo.data || []) as Fondo[])
    setProvs((pr.data || []) as typeof provs)
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const abiertas = cxp.filter(c => ['por_pagar', 'parcial', 'vencida'].includes(c.estado))
  const porAprobar = pagos.filter(p => p.estado === 'por_aprobar')
  const proximas = abiertas.filter(c => c.fecha_vencimiento <= sumarDias(H, 7))
  const lista = tab === 'pendientes' ? abiertas : cxp.filter(c => ['pagada', 'anulada'].includes(c.estado)).reverse()
  const nomCta = (id: string) => cuentas.find(c => c.id === id)?.nombre || '—'
  const deCxp = (id: string | null) => cxp.find(c => c.id === id)

  async function decidir(p: Pago, aprobar: boolean) {
    const { error } = await supabase.rpc('pago_aprobar', { p_pago: p.id, p_aprobar: aprobar })
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: aprobar ? 'Pago aprobado y registrado como egreso.' : 'Pago rechazado.' })
    cargar()
  }
  async function anular(c: CxP) {
    const { error } = await supabase.from('cuentas_pagar').update({ anulada: true }).eq('id', c.id)
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: 'Cuenta por pagar anulada.' }); cargar()
  }
  function exportar() {
    descargarCSV(`por_pagar_${H}.csv`, [['Acreedor', 'Concepto', 'Categoría', 'Documento', 'Emisión', 'Vence', 'Valor', 'Pagado', 'Saldo', 'Estado'],
      ...lista.map(c => [c.acreedor_nombre, c.concepto, c.categoria, c.documento, c.fecha_emision, c.fecha_vencimiento, c.valor, c.pagado, c.saldo, ESTADO_CXP[c.estado]])])
  }

  return (
    <>
      <div className="encabezado"><h1>Cuentas por pagar</h1>{editar && <button className="btn" onClick={() => setModal({ t: 'nueva' })}>+ Cuenta por pagar</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(suma(abiertas, c => c.saldo))}</b><span>total por pagar</span></div>
        <div className={`kpi ${abiertas.some(c => c.estado === 'vencida') ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(suma(abiertas.filter(c => c.estado === 'vencida'), c => c.saldo))}</b><span>vencido</span></div>
        <div className={`kpi ${proximas.length ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(suma(proximas, c => c.saldo))}</b><span>vence en los próximos 7 días</span></div>
        <div className={`kpi ${porAprobar.length ? 'alerta' : ''}`}><b>{porAprobar.length}</b><span>pagos esperando aprobación ({dinero(suma(porAprobar, p => p.valor))})</span></div>
      </div>
      <div className="pestanas">
        <button className={tab === 'pendientes' ? 'sel' : ''} onClick={() => setTab('pendientes')}>Por pagar ({abiertas.length})</button>
        <button className={tab === 'aprobar' ? 'sel' : ''} onClick={() => setTab('aprobar')}>Pagos por aprobar ({porAprobar.length})</button>
        <button className={tab === 'pagadas' ? 'sel' : ''} onClick={() => setTab('pagadas')}>Pagadas</button>
      </div>
      {tab !== 'aprobar' && <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Acreedor</th><th>Concepto</th><th>Vence</th><th className="n">Valor</th><th className="n">Saldo</th><th>Estado</th><th></th></tr></thead><tbody>
          {lista.map(c => <tr key={c.id}>
            <td data-l="Acreedor"><b>{c.acreedor_nombre}</b></td>
            <td data-l="Concepto">{c.concepto}<div className="detalle">{[c.categoria, c.documento && `Doc. ${c.documento}`, c.recepcion_id && 'de compra recibida'].filter(Boolean).join(' · ')}</div>
              {c.documento_path && <button className="btn-claro chico" onClick={() => abrirComprobante(c.documento_path!)}>Ver documento</button>}</td>
            <td data-l="Vence" className={`nw ${c.estado === 'vencida' ? 'alerta' : ''}`}>{fecha(c.fecha_vencimiento)}</td>
            <td data-l="Valor" className="n">{dinero(c.valor)}</td>
            <td data-l="Saldo" className="n"><b>{dinero(c.saldo)}</b>{c.por_aprobar > 0 && <div className="detalle">{dinero(c.por_aprobar)} por aprobar</div>}</td>
            <td data-l="Estado"><span className={`estado ${CLASE_ESTADO[c.estado] || ''}`}>{ESTADO_CXP[c.estado]}</span></td>
            <td className="nw">{editar && c.saldo > 0 && <button className="btn chico-b" onClick={() => setModal({ t: 'pagar', c })}>Pagar</button>}
              {editar && c.pagado === 0 && c.por_aprobar === 0 && !c.anulada && !c.recepcion_id && <> <Confirmar texto="Anular" pregunta="¿Anular?" accion={() => anular(c)} clase="btn-claro chico" /></>}</td>
          </tr>)}
        </tbody></table> : <Vacio>{tab === 'pendientes' ? 'No hay cuentas por pagar. Las compras recibidas aparecen aquí solas.' : 'Aún no hay cuentas pagadas.'}</Vacio>}
        {lista.length > 0 && <div className="acciones"><button className="btn-claro" onClick={exportar}>Descargar Excel</button></div>}
      </div>}
      {tab === 'aprobar' && <div className="tarjeta tabla-env">
        {porAprobar.length ? <table className="tabla apilable"><thead><tr><th>Solicitado</th><th>Para</th><th className="n">Valor</th><th>Desde</th><th></th></tr></thead><tbody>
          {porAprobar.map(p => { const c = deCxp(p.cuenta_pagar_id); return <tr key={p.id}>
            <td data-l="Solicitado" className="nw">{fecha(p.fecha)}</td>
            <td data-l="Para"><b>{c?.acreedor_nombre}</b><div className="detalle">{c?.concepto}{p.notas ? ` · ${p.notas}` : ''}</div></td>
            <td data-l="Valor" className="n"><b>{dinero(p.valor)}</b></td>
            <td data-l="Desde">{nomCta(p.cuenta_id)} · {METODO[p.metodo]}{p.fondo_id && <div className="detalle">Fondo: {fondos.find(f => f.id === p.fondo_id)?.nombre}</div>}</td>
            <td className="nw">{esAdmin ? <><button className="btn chico-b" onClick={() => decidir(p, true)}>Aprobar</button> <Confirmar texto="Rechazar" pregunta="¿Rechazar?" accion={() => decidir(p, false)} clase="btn-claro chico" /></> : <span className="nota">Espera a la administradora</span>}</td>
          </tr> })}
        </tbody></table> : <Vacio>No hay pagos esperando aprobación.</Vacio>}
        <p className="nota">Todo pago necesita la aprobación de la administradora. Al aprobarlo se registra el egreso en la cuenta elegida.</p>
      </div>}
      <Modal titulo={modal?.t === 'pagar' ? `Pagar a ${modal.c.acreedor_nombre}` : 'Nueva cuenta por pagar'} abierto={!!modal} cerrar={() => setModal(null)} ancho={560}>
        {modal?.t === 'nueva' && <FormCxP provs={provs} cats={cats.filter(c => c.tipo === 'egreso' && c.activo)} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'pagar' && <FormPago c={modal.c} cuentas={cuentas} fondos={fondos} esAdmin={esAdmin} listo={m => { setModal(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormCxP({ provs, cats, listo }: { provs: { id: string; nombre: string; credito_dias: number }[]; cats: Categoria[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [prov, setProv] = useState('')
  const [emision, setEmision] = useState(hoy())
  const [ocupado, setOcupado] = useState(false)
  const vence = sumarDias(emision, provs.find(p => p.id === prov)?.credito_dias || 0)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget)
    setOcupado(true)
    try {
      const archivo = fd.get('archivo') as File | null
      const path = archivo && archivo.size ? await subirComprobante(archivo, 'por_pagar') : null
      const { error } = await supabase.from('cuentas_pagar').insert({
        proveedor_id: prov || null, acreedor: prov ? null : txt(fd.get('acreedor')), concepto: txt(fd.get('concepto')), categoria_id: fd.get('categoria_id'),
        documento: txt(fd.get('documento')), documento_path: path, fecha_emision: emision, fecha_vencimiento: fd.get('vence'), valor: num(fd.get('valor')), notas: txt(fd.get('notas'))
      })
      if (error) throw error
      listo({ t: 'ok', m: 'Cuenta por pagar registrada.' })
    } catch (e) { setErr(errorTexto(e)) } finally { setOcupado(false) }
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Proveedor"><select value={prov} onChange={e => setProv(e.target.value)}><option value="">Otro (escribir)</option>{provs.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></Campo>
        {!prov && <Campo label="A quién se le debe"><input name="acreedor" required placeholder="Ej.: Empresa eléctrica, SRI, préstamo…" /></Campo>}
      </div>
      <Campo label="Concepto"><input name="concepto" required /></Campo>
      <div className="grid2 compacto">
        <Campo label="Categoría"><select name="categoria_id" required>{cats.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
        <Campo label="Valor (USD)"><input name="valor" type="number" step="0.01" min="0.01" required /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Fecha del documento"><input type="date" value={emision} onChange={e => setEmision(e.target.value)} required /></Campo>
        <Campo label="Vence"><input type="date" name="vence" key={vence} defaultValue={vence} required /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="N.º de factura o documento"><input name="documento" /></Campo>
        <Campo label="Archivo (PDF o foto)"><input type="file" name="archivo" accept="application/pdf,image/*" /></Campo>
      </div>
      <Campo label="Notas"><input name="notas" /></Campo>
      <div className="acciones"><button className="btn" disabled={ocupado}>Guardar</button></div>
    </form>
  )
}

function FormPago({ c, cuentas, fondos, esAdmin, listo }: { c: CxP; cuentas: Cuenta[]; fondos: Fondo[]; esAdmin: boolean; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const sugerido = fondos.find(f => f.categoria_id === c.categoria_id && f.reservado > 0) || fondos.find(f => f.nombre === 'Proveedores' && f.reservado > 0 && c.proveedor_id)
  const maximo = r2(c.saldo - c.por_aprobar)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget), valor = num(fd.get('valor')) || 0
    if (valor > maximo + 0.004) return setErr(`El pago supera lo pendiente (${dinero(maximo)}).`)
    const cta = cuentas.find(x => x.id === fd.get('cuenta_id'))
    setOcupado(true)
    const id = crypto.randomUUID()
    const { error } = await supabase.from('pagos').insert({ id, cuenta_pagar_id: c.id, fecha: fd.get('fecha'), valor, cuenta_id: fd.get('cuenta_id'), metodo: fd.get('metodo'),
      referencia: txt(fd.get('referencia')), fondo_id: txt(fd.get('fondo_id')), notas: txt(fd.get('notas')) })
    if (error) { setOcupado(false); return setErr(errorTexto(error)) }
    if (esAdmin && fd.get('aprobar') === 'on') {
      const r = await supabase.rpc('pago_aprobar', { p_pago: id, p_aprobar: true })
      setOcupado(false)
      if (r.error) return setErr(errorTexto(r.error))
      return listo({ t: 'ok', m: `Pago aprobado y registrado.${cta && cta.saldo < valor ? ' Ojo: la cuenta quedó en negativo.' : ''}` })
    }
    setOcupado(false)
    listo({ t: 'ok', m: 'Pago enviado a aprobación de la administradora.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p>{c.concepto} · saldo <b>{dinero(c.saldo)}</b>{c.por_aprobar > 0 && ` (${dinero(c.por_aprobar)} ya por aprobar)`}</p>
      <div className="grid2 compacto">
        <Campo label="Valor a pagar"><input name="valor" type="number" step="0.01" min="0.01" max={maximo} defaultValue={maximo} required /></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Sale de la cuenta"><select name="cuenta_id" required>{cuentas.map(x => <option key={x.id} value={x.id}>{x.nombre} ({dinero(x.saldo)})</option>)}</select></Campo>
        <Campo label="Forma"><select name="metodo" defaultValue="transferencia">{Object.entries(METODO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Referencia"><input name="referencia" placeholder="N.º de transferencia o cheque" /></Campo>
        <Campo label="Sale del fondo (opcional)"><select name="fondo_id" defaultValue={sugerido?.id || ''}><option value="">— Ninguno —</option>{fondos.map(f => <option key={f.id} value={f.id}>{f.nombre} ({dinero(f.reservado)})</option>)}</select></Campo>
      </div>
      <Campo label="Notas"><input name="notas" /></Campo>
      {esAdmin && <label className="fila"><input type="checkbox" name="aprobar" defaultChecked /> Aprobar ahora (soy la administradora)</label>}
      <div className="acciones"><button className="btn" disabled={ocupado || !cuentas.length}>{esAdmin ? 'Registrar pago' : 'Enviar a aprobación'}</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Distribución de fondos de cada cobro acreditado                     */
/* ------------------------------------------------------------------ */
type CobroLibre = { id: string; fecha: string; valor: number; cadena_id: string; metodo: string; referencia: string | null }
type Dist = { id: string; fecha: string; valor_total: number; nota: string | null; cobro_id: string | null }

/** Sugerencia: primero completa lo que falta de cada fondo en el mes (por prioridad), luego % del excedente, y el resto a capital de trabajo */
export function sugerirReparto(valor: number, fondos: Fondo[]) {
  const r: Record<string, number> = {}
  let resto = r2(valor)
  for (const f of [...fondos].filter(f => f.activo && f.objetivo_mensual > 0).sort((a, b) => a.prioridad - b.prioridad)) {
    const falta = r2(Math.max(0, f.objetivo_mensual - f.asignado_mes))
    const v = r2(Math.min(falta, resto)); if (v > 0) { r[f.id] = v; resto = r2(resto - v) }
  }
  const excedente = resto
  for (const f of fondos.filter(f => f.activo && f.porcentaje_excedente > 0)) {
    const v = r2(Math.min(resto, excedente * f.porcentaje_excedente / 100)); if (v > 0) { r[f.id] = r2((r[f.id] || 0) + v); resto = r2(resto - v) }
  }
  const cap = fondos.find(f => f.nombre === 'Capital de trabajo' && f.activo) || fondos.find(f => f.activo)
  if (resto > 0 && cap) r[cap.id] = r2((r[cap.id] || 0) + resto)
  return r
}

export function Fondos() {
  const { esAdmin } = useAuth()
  const [fondos, setFondos] = useState<Fondo[]>([])
  const [libres, setLibres] = useState<CobroLibre[]>([])
  const [dists, setDists] = useState<Dist[]>([])
  const [cadenas, setCadenas] = useState<Record<string, string>>({})
  const [disponible, setDisponible] = useState(0)
  const [modal, setModal] = useState<{ t: 'dist'; cobro?: CobroLibre } | { t: 'editar'; f: Fondo } | { t: 'liberar'; f: Fondo } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [f, c, d, ca, s] = await Promise.all([
      supabase.from('v_fondos').select('*').order('prioridad'),
      supabase.from('cobros').select('id,fecha,valor,cadena_id,metodo,referencia').eq('estado', 'acreditado').gte('fecha', sumarDias(hoy(), -120)).order('fecha'),
      supabase.from('distribuciones').select('*').order('creado', { ascending: false }).limit(50),
      supabase.from('cadenas').select('id,nombre'), cargarCuentas(true)
    ])
    const ds = (d.data || []) as Dist[]
    const usados = new Set(ds.map(x => x.cobro_id))
    const { data: todas } = await supabase.from('distribuciones').select('cobro_id').not('cobro_id', 'is', null)
    for (const t of todas || []) usados.add(t.cobro_id)
    setFondos((f.data || []) as Fondo[]); setDists(ds); setLibres(((c.data || []) as CobroLibre[]).filter(x => !usados.has(x.id)))
    setCadenas(Object.fromEntries((ca.data || []).map(x => [x.id, x.nombre]))); setDisponible(suma(s, x => x.saldo))
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const reservado = suma(fondos, f => f.reservado)
  return (
    <>
      <div className="encabezado"><h1>Distribución de fondos</h1>{esAdmin && <button className="btn-claro" onClick={() => setModal({ t: 'dist' })}>Reservar otro valor</button>}</div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(disponible)}</b><span>dinero en cuentas</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(reservado)}</b><span>reservado en fondos</span></div>
        <div className={`kpi ${disponible - reservado < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(disponible - reservado))}</b><span>sin reservar</span></div>
        <div className={`kpi ${libres.length ? 'alerta' : ''}`}><b>{libres.length}</b><span>cobros por distribuir ({dinero(suma(libres, c => c.valor))})</span></div>
      </div>
      {libres.length > 0 && <section className="tarjeta"><h2>Cobros acreditados por distribuir</h2><ul className="lista">
        {libres.map(c => <li key={c.id}><span className="nw">{fecha(c.fecha)}</span><span style={{ flex: 1 }}><b>{cadenas[c.cadena_id]}</b> · {METODO[c.metodo]}{c.referencia ? ` · ${c.referencia}` : ''}</span><b>{dinero(c.valor)}</b>
          {esAdmin ? <button className="btn chico-b" onClick={() => setModal({ t: 'dist', cobro: c })}>Distribuir</button> : <span className="nota">la administradora lo distribuye</span>}</li>)}
      </ul><p className="nota">Sólo aparecen cobros acreditados: un cheque sin acreditar no se distribuye.</p></section>}
      <section className="tarjeta tabla-env"><h2>Fondos</h2>
        <table className="tabla apilable"><thead><tr><th>Fondo</th><th className="n">Reservado</th><th className="n">Meta del mes</th><th className="n">Asignado este mes</th><th className="n">Usado este mes</th><th></th></tr></thead><tbody>
          {fondos.map(f => { const pct = f.objetivo_mensual ? Math.min(100, Math.round(f.asignado_mes / f.objetivo_mensual * 100)) : null
            return <tr key={f.id} style={{ opacity: f.activo ? 1 : .5 }}>
              <td data-l="Fondo"><b>{f.nombre}</b><div className="detalle">Prioridad {f.prioridad}{f.porcentaje_excedente ? ` · ${f.porcentaje_excedente} % del excedente` : ''}</div>
                {pct != null && <div className="barra-avance"><i className={pct < 50 ? 'rojo' : pct < 100 ? 'ambar' : ''} style={{ width: `${pct}%` }} /></div>}</td>
              <td data-l="Reservado" className="n"><b>{dinero(f.reservado)}</b></td>
              <td data-l="Meta" className="n">{f.objetivo_mensual ? dinero(f.objetivo_mensual) : '—'}</td>
              <td data-l="Asignado" className="n">{dinero(f.asignado_mes)}</td>
              <td data-l="Usado" className="n">{dinero(f.usado_mes)}</td>
              <td className="nw">{esAdmin && <><button className="btn-claro chico" onClick={() => setModal({ t: 'editar', f })}>Editar</button>{f.reservado > 0 && <> <button className="btn-claro chico" onClick={() => setModal({ t: 'liberar', f })}>Liberar</button></>}</>}</td>
            </tr> })}
        </tbody></table>
        <p className="nota">Los fondos son reservas internas: el dinero sigue en tus cuentas, pero queda apartado para ese fin. Al pagar sueldos o proveedores desde un fondo, la reserva baja sola.</p>
      </section>
      {dists.length > 0 && <section className="tarjeta"><h2>Distribuciones aprobadas</h2><ul className="lista">
        {dists.map(d => <li key={d.id}><span className="nw">{fecha(d.fecha)}</span><span style={{ flex: 1 }}>{d.nota || (d.cobro_id ? 'Cobro' : 'Reserva manual')}</span><b>{dinero(d.valor_total)}</b></li>)}
      </ul></section>}
      <Modal titulo={modal?.t === 'dist' ? 'Distribuir en fondos' : modal?.t === 'editar' ? `Fondo: ${modal.f.nombre}` : modal?.t === 'liberar' ? `Liberar reserva de ${modal.f.nombre}` : ''} abierto={!!modal} cerrar={() => setModal(null)} ancho={620}>
        {modal?.t === 'dist' && <FormDistribucion cobro={modal.cobro} nombreCliente={modal.cobro ? cadenas[modal.cobro.cadena_id] : ''} fondos={fondos.filter(f => f.activo)} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'editar' && <FormFondo f={modal.f} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'liberar' && <FormLiberar f={modal.f} listo={m => { setModal(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormDistribucion({ cobro, nombreCliente, fondos, listo }: { cobro?: CobroLibre; nombreCliente: string; fondos: Fondo[]; listo: (m: Msg) => void }) {
  const [valor, setValor] = useState(cobro ? Number(cobro.valor) : 0)
  const [rep, setRep] = useState<Record<string, number>>({})
  const [err, setErr] = useState('')
  useEffect(() => { setRep(sugerirReparto(valor, fondos)) }, [valor, fondos])
  const total = useMemo(() => suma(Object.values(rep), v => v), [rep])
  async function aprobar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    if (Math.abs(total - valor) > 0.01) return setErr(`La suma por fondos (${dinero(total)}) debe ser igual al valor (${dinero(valor)}).`)
    const nota = txt(new FormData(e.currentTarget).get('nota')) || (cobro ? `Cobro ${nombreCliente} ${fecha(cobro.fecha)}` : null)
    const { error } = await supabase.rpc('distribucion_aprobar', { p_cobro: cobro?.id || null, p_valor: valor, p_items: Object.entries(rep).filter(([, v]) => v > 0).map(([fondo_id, v]) => ({ fondo_id, valor: v })), p_nota: nota })
    if (error) return setErr(errorTexto(error))
    listo({ t: 'ok', m: 'Distribución aprobada.' })
  }
  return (
    <form onSubmit={aprobar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      {cobro ? <p>{nombreCliente} · {fecha(cobro.fecha)} · <b>{dinero(cobro.valor)}</b></p>
        : <Campo label="Valor a reservar"><input type="number" step="0.01" min="0.01" value={valor || ''} onChange={e => setValor(Number(e.target.value))} required /></Campo>}
      <p className="nota">Sugerido: primero lo que le falta a cada fondo para su meta del mes (por prioridad), luego el % de emergencias y maquinaria, y el resto a capital de trabajo. Puedes cambiar los valores.</p>
      <table className="tabla"><tbody>
        {fondos.map(f => <tr key={f.id}><td>{f.nombre}{f.objetivo_mensual > 0 && <div className="detalle">meta {dinero(f.objetivo_mensual)} · lleva {dinero(f.asignado_mes)}</div>}</td>
          <td className="n"><input className="num" type="number" step="0.01" min="0" value={rep[f.id] ?? ''} onChange={e => setRep({ ...rep, [f.id]: Number(e.target.value) })} aria-label={f.nombre} /></td></tr>)}
      </tbody></table>
      <div className="totales"><b className={Math.abs(total - valor) > 0.01 ? 'alerta' : ''}>Total {dinero(total)} de {dinero(valor)}</b></div>
      <Campo label="Nota"><input name="nota" /></Campo>
      <div className="acciones"><button className="btn">Aprobar distribución</button></div>
    </form>
  )
}

function FormFondo({ f, listo }: { f: Fondo; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.from('fondos').update({ objetivo_mensual: num(fd.get('obj')) || 0, porcentaje_excedente: num(fd.get('pct')) || 0, prioridad: num(fd.get('prio')) || 50, activo: fd.get('activo') === 'on' }).eq('id', f.id)
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Fondo actualizado.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Meta mensual (USD)" ayuda="Lo que este fondo necesita cada mes."><input name="obj" type="number" step="0.01" min="0" defaultValue={f.objetivo_mensual} /></Campo>
        <Campo label="% del excedente"><input name="pct" type="number" step="0.01" min="0" max="100" defaultValue={f.porcentaje_excedente} /></Campo>
      </div>
      <Campo label="Prioridad (1 = primero)"><input name="prio" type="number" min="1" defaultValue={f.prioridad} /></Campo>
      <label className="fila"><input type="checkbox" name="activo" defaultChecked={f.activo} /> Fondo activo</label>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}

function FormLiberar({ f, listo }: { f: Fondo; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget), valor = num(fd.get('valor')) || 0
    if (valor > f.reservado) return setErr('No puedes liberar más de lo reservado.')
    const { error } = await supabase.from('fondo_movimientos').insert({ fondo_id: f.id, tipo: 'liberacion', valor, nota: txt(fd.get('nota')) })
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Reserva liberada: ese dinero queda libre en las cuentas.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p>Reservado: <b>{dinero(f.reservado)}</b></p>
      <Campo label="Valor a liberar"><input name="valor" type="number" step="0.01" min="0.01" max={f.reservado} defaultValue={f.reservado} required /></Campo>
      <Campo label="Motivo"><input name="nota" required /></Campo>
      <div className="acciones"><button className="btn">Liberar</button></div>
    </form>
  )
}
