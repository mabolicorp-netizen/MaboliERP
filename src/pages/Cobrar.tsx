import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import Icono from '../components/Icono'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Modal, Vacio, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import { type Cheque, type Cuenta, type Factura, CLASE_ESTADO, ESTADO_CH, ESTADO_FAC, METODO, cargarCuentas, descargarCSV, r2, suma } from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null
type Ref = { id: string; nombre: string; plazo_pago_dias?: number }
type PedFact = { id: string; numero: string; cadena_id: string; cadena_nombre: string; sucursal_nombre: string | null; fecha_entrega: string; estado: string; total: number }
type Cobro = { id: string; fecha: string; cadena_id: string; metodo: string; valor: number; cuenta_id: string | null; cheque_id: string | null; referencia: string | null; estado: string; fecha_acreditado: string | null; notas: string | null }

/* ------------------------------------------------------------------ */
/* Cuentas por cobrar: facturas, cartera por antigüedad y cobros       */
/* ------------------------------------------------------------------ */
export default function Cobrar() {
  const { puede } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [facs, setFacs] = useState<Factura[]>([])
  const [porFacturar, setPorFacturar] = useState<PedFact[]>([])
  const [cobros, setCobros] = useState<Cobro[]>([])
  const [cadenas, setCadenas] = useState<Ref[]>([])
  const [sucs, setSucs] = useState<(Ref & { cadena_id: string })[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [tab, setTab] = useState<'cartera' | 'facturar' | 'cobros'>('cartera')
  const [f, setF] = useState({ cadena: '', estado: 'pendientes', texto: '' })
  const [modal, setModal] = useState<{ t: 'factura'; ped?: PedFact } | { t: 'cobro'; fac?: Factura } | { t: 'ver'; fac: Factura } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [fa, pe, co, ca, su, cu] = await Promise.all([
      supabase.from('v_facturas').select('*').order('fecha_vencimiento'),
      supabase.from('v_pedidos').select('id,numero,cadena_id,cadena_nombre,sucursal_nombre,fecha_entrega,estado,total').in('estado', ['despachado', 'entregado']).order('fecha_entrega'),
      supabase.from('cobros').select('*').gte('fecha', sumarDias(H, -120)).order('fecha', { ascending: false }),
      supabase.from('cadenas').select('id,nombre,plazo_pago_dias').order('nombre'),
      supabase.from('sucursales').select('id,nombre,cadena_id').order('nombre'),
      cargarCuentas(true)
    ])
    if (fa.error) setMsg({ t: 'error', m: errorTexto(fa.error) })
    setFacs((fa.data || []) as Factura[]); setPorFacturar((pe.data || []) as PedFact[]); setCobros((co.data || []) as Cobro[])
    setCadenas((ca.data || []) as Ref[]); setSucs((su.data || []) as typeof sucs); setCuentas(cu)
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const abiertas = facs.filter(x => ['por_cobrar', 'parcial', 'vencida'].includes(x.estado))
  const tramos = useMemo(() => {
    const t = { corriente: 0, d30: 0, d60: 0, d90: 0, mas: 0 }
    for (const x of abiertas) {
      const d = x.dias_vencida
      if (d <= 0) t.corriente += Number(x.saldo); else if (d <= 30) t.d30 += Number(x.saldo); else if (d <= 60) t.d60 += Number(x.saldo); else if (d <= 90) t.d90 += Number(x.saldo); else t.mas += Number(x.saldo)
    }
    return t
  }, [abiertas])
  const enTransito = suma(abiertas, x => x.en_transito)
  const lista = facs.filter(x => (!f.cadena || x.cadena_id === f.cadena)
    && (f.estado === 'todas' || (f.estado === 'pendientes' ? ['por_cobrar', 'parcial', 'vencida'].includes(x.estado) : x.estado === f.estado))
    && (!f.texto || `${x.numero} ${x.pedido_numero || ''} ${x.sucursal_nombre || ''}`.toLowerCase().includes(f.texto.toLowerCase())))
  const porCliente = useMemo(() => {
    const m = new Map<string, { nombre: string; saldo: number; vencido: number }>()
    for (const x of abiertas) { const c = m.get(x.cadena_id) || { nombre: x.cadena_nombre, saldo: 0, vencido: 0 }; c.saldo += Number(x.saldo); if (x.estado === 'vencida') c.vencido += Number(x.saldo); m.set(x.cadena_id, c) }
    return [...m.values()].sort((a, b) => b.saldo - a.saldo)
  }, [abiertas])
  const nomC = (id: string) => cadenas.find(c => c.id === id)?.nombre || '—'
  const nomCta = (id: string | null) => cuentas.find(c => c.id === id)?.nombre || '—'

  function exportar() {
    descargarCSV(`cartera_${H}.csv`, [['Factura', 'Cliente', 'Sucursal', 'Pedido', 'Emisión', 'Vence', 'Total', 'Retenciones', 'Notas de crédito', 'Cobrado', 'En tránsito', 'Saldo', 'Estado', 'Días vencida'],
      ...lista.map(x => [x.numero, x.cadena_nombre, x.sucursal_nombre, x.pedido_numero, x.fecha_emision, x.fecha_vencimiento, x.total, r2(Number(x.retencion_renta) + Number(x.retencion_iva)), x.notas_credito, x.cobrado, x.en_transito, x.saldo, ESTADO_FAC[x.estado], Math.max(0, x.dias_vencida)])])
  }

  return (
    <>
      <div className="encabezado"><h1>Cuentas por cobrar</h1>
        {editar && <div className="fila"><button className="btn-claro" onClick={() => setModal({ t: 'factura' })}>+ Factura manual</button><button className="btn" onClick={() => setModal({ t: 'cobro' })}>+ Registrar cobro</button></div>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(r2(tramos.corriente))}</b><span>por cobrar, aún no vence</span></div>
        <div className={`kpi ${tramos.d30 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(tramos.d30))}</b><span>vencido 1–30 días</span></div>
        <div className={`kpi ${tramos.d60 + tramos.d90 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(tramos.d60 + tramos.d90))}</b><span>vencido 31–90 días</span></div>
        <div className={`kpi ${tramos.mas ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(tramos.mas))}</b><span>vencido más de 90 días</span></div>
        <Link to="/finanzas/cheques" className="kpi"><b style={{ fontSize: 24 }}>{dinero(enTransito)}</b><span>en cheques sin acreditar</span></Link>
      </div>
      <div className="pestanas">
        <button className={tab === 'cartera' ? 'sel' : ''} onClick={() => setTab('cartera')}>Facturas</button>
        <button className={tab === 'facturar' ? 'sel' : ''} onClick={() => setTab('facturar')}>Pedidos por facturar {porFacturar.length ? `(${porFacturar.length})` : ''}</button>
        <button className={tab === 'cobros' ? 'sel' : ''} onClick={() => setTab('cobros')}>Cobros recibidos</button>
      </div>

      {tab === 'cartera' && <>
        {porCliente.length > 0 && <div className="tarjeta"><h2>Saldo por cliente</h2><ul className="lista">
          {porCliente.map(c => <li key={c.nombre}><span style={{ flex: 1 }}><b>{c.nombre}</b></span><span>{dinero(r2(c.saldo))}</span>{c.vencido > 0 && <span className="alerta">{dinero(r2(c.vencido))} vencido</span>}</li>)}
        </ul></div>}
        <div className="tarjeta filtros">
          <select aria-label="Cliente" value={f.cadena} onChange={e => setF({ ...f, cadena: e.target.value })}><option value="">Todos los clientes</option>{cadenas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
          <select aria-label="Estado" value={f.estado} onChange={e => setF({ ...f, estado: e.target.value })}><option value="pendientes">Pendientes de cobro</option><option value="vencida">Vencidas</option><option value="cobrada">Cobradas</option><option value="anulada">Anuladas</option><option value="todas">Todas</option></select>
          <input type="search" placeholder="Buscar factura, pedido o sucursal" value={f.texto} onChange={e => setF({ ...f, texto: e.target.value })} />
          <button className="btn-claro" onClick={exportar} disabled={!lista.length}>Descargar Excel</button>
        </div>
        <div className="tarjeta tabla-env">
          {lista.length ? <table className="tabla apilable"><thead><tr><th>Factura</th><th>Cliente</th><th>Vence</th><th className="n">Total</th><th className="n">Saldo</th><th>Estado</th><th></th></tr></thead><tbody>
            {lista.map(x => <tr key={x.id}>
              <td data-l="Factura"><b>{x.numero}</b>{x.es_prueba && <em className="chip prueba">PRUEBA</em>}<div className="detalle">{fecha(x.fecha_emision)}{x.pedido_numero ? ` · pedido ${x.pedido_numero}` : ''}</div></td>
              <td data-l="Cliente">{x.cadena_nombre}<div className="detalle">{x.sucursal_nombre}</div></td>
              <td data-l="Vence" className={`nw ${x.estado === 'vencida' ? 'alerta' : ''}`}>{fecha(x.fecha_vencimiento)}{x.estado === 'vencida' && <div className="detalle">hace {x.dias_vencida} días</div>}</td>
              <td data-l="Total" className="n">{dinero(x.total)}</td>
              <td data-l="Saldo" className="n"><b>{dinero(x.saldo)}</b>{x.en_transito > 0 && <div className="detalle">{dinero(x.en_transito)} en cheque</div>}</td>
              <td data-l="Estado"><span className={`estado ${CLASE_ESTADO[x.estado] || ''}`}>{ESTADO_FAC[x.estado]}</span></td>
              <td className="nw"><button className="ver" onClick={() => setModal({ t: 'ver', fac: x })} title="Ver factura" aria-label="Ver factura"><Icono n="ojo" /></button>
                {editar && x.saldo > 0 && <> <button className="btn chico-b" onClick={() => setModal({ t: 'cobro', fac: x })}>Cobrar</button></>}</td>
            </tr>)}
          </tbody></table> : <Vacio>No hay facturas con estos filtros.</Vacio>}
        </div>
      </>}

      {tab === 'facturar' && <div className="tarjeta tabla-env">
        {porFacturar.length ? <table className="tabla apilable"><thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th>Estado</th><th className="n">Valor pedido</th><th></th></tr></thead><tbody>
          {porFacturar.map(p => <tr key={p.id}><td data-l="Pedido"><b>{p.numero}</b></td><td data-l="Cliente">{p.cadena_nombre}<div className="detalle">{p.sucursal_nombre}</div></td>
            <td data-l="Entrega" className="nw">{fecha(p.fecha_entrega)}</td><td data-l="Estado"><span className={`estado ${p.estado}`}>{p.estado === 'entregado' ? 'Entregado' : 'Despachado'}</span></td>
            <td data-l="Valor" className="n">{dinero(p.total)}</td>
            <td>{editar && <button className="btn chico-b" onClick={() => setModal({ t: 'factura', ped: p })}>Facturar</button>}</td></tr>)}
        </tbody></table> : <Vacio>No hay pedidos despachados pendientes de facturar.</Vacio>}
        <p className="nota">Se factura lo que realmente se despachó. El plazo de pago sale del cliente o la sucursal.</p>
      </div>}

      {tab === 'cobros' && <div className="tarjeta tabla-env">
        {cobros.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Cliente</th><th>Forma</th><th className="n">Valor</th><th>Cuenta</th><th>Estado</th></tr></thead><tbody>
          {cobros.map(c => <tr key={c.id}><td data-l="Fecha" className="nw">{fecha(c.fecha)}</td><td data-l="Cliente">{nomC(c.cadena_id)}<div className="detalle">{[c.referencia, c.notas].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Forma">{METODO[c.metodo] || c.metodo}</td><td data-l="Valor" className="n">{dinero(c.valor)}</td><td data-l="Cuenta">{nomCta(c.cuenta_id)}</td>
            <td data-l="Estado"><span className={`estado ${c.estado === 'acreditado' ? 'ok' : c.estado === 'pendiente' ? 'aviso' : 'cancelado'}`}>{c.estado === 'acreditado' ? `Acreditado ${fecha(c.fecha_acreditado)}` : c.estado === 'pendiente' ? 'Por acreditar' : 'Anulado'}</span></td></tr>)}
        </tbody></table> : <Vacio>No hay cobros en los últimos 4 meses.</Vacio>}
      </div>}

      <Modal titulo={modal?.t === 'factura' ? (modal.ped ? `Facturar pedido ${modal.ped.numero}` : 'Factura manual') : modal?.t === 'cobro' ? 'Registrar cobro' : `Factura ${modal?.t === 'ver' ? modal.fac.numero : ''}`}
        abierto={!!modal} cerrar={() => setModal(null)} ancho={modal?.t === 'cobro' ? 720 : 560}>
        {modal?.t === 'factura' && <FormFactura ped={modal.ped} cadenas={cadenas} sucs={sucs} listo={m => { setModal(null); setMsg(m); setTab('cartera'); cargar() }} />}
        {modal?.t === 'cobro' && <FormCobro fac={modal.fac} facs={abiertas} cadenas={cadenas} cuentas={cuentas} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'ver' && <VerFactura fac={modal.fac} editar={editar} listo={m => { setModal(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormFactura({ ped, cadenas, sucs, listo }: { ped?: PedFact; cadenas: Ref[]; sucs: (Ref & { cadena_id: string })[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [cad, setCad] = useState(cadenas[0]?.id || '')
  const [sub, setSub] = useState(0), [iva, setIva] = useState(15)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget)
    if (ped) {
      const { error } = await supabase.rpc('factura_desde_pedido', { p_pedido: ped.id, p_numero: txt(fd.get('numero')), p_fecha: fd.get('fecha') })
      if (error) return setErr(errorTexto(error))
    } else {
      const fe = String(fd.get('fecha')), plazo = cadenas.find(c => c.id === cad)?.plazo_pago_dias ?? 30
      const ivaV = r2(sub * iva / 100)
      const { error } = await supabase.from('facturas').insert({ numero: txt(fd.get('numero')), cadena_id: cad, sucursal_id: txt(fd.get('sucursal_id')), fecha_emision: fe,
        fecha_vencimiento: txt(fd.get('vence')) || sumarDias(fe, plazo), subtotal: sub, iva: ivaV, total: r2(sub + ivaV), notas: txt(fd.get('notas')) })
      if (error) return setErr(errorTexto(error))
    }
    listo({ t: 'ok', m: 'Factura registrada en cuentas por cobrar.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      {ped && <p>{ped.cadena_nombre}{ped.sucursal_nombre ? ` · ${ped.sucursal_nombre}` : ''} · pedido por {dinero(ped.total)}</p>}
      <div className="grid2 compacto">
        <Campo label="N.º de factura"><input name="numero" required placeholder="001-001-000000123" /></Campo>
        <Campo label="Fecha de emisión"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      {!ped && <>
        <div className="grid2 compacto">
          <Campo label="Cliente"><select value={cad} onChange={e => setCad(e.target.value)}>{cadenas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          <Campo label="Sucursal (opcional)"><select name="sucursal_id"><option value="">—</option>{sucs.filter(s => s.cadena_id === cad).map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></Campo>
        </div>
        <div className="grid2 compacto">
          <Campo label="Subtotal (sin IVA)"><input type="number" step="0.01" min="0" required value={sub || ''} onChange={e => setSub(Number(e.target.value))} /></Campo>
          <Campo label="IVA %"><input type="number" step="0.01" min="0" value={iva} onChange={e => setIva(Number(e.target.value))} /></Campo>
        </div>
        <Campo label="Vence (vacío = según el plazo del cliente)"><input type="date" name="vence" /></Campo>
        <Campo label="Notas"><input name="notas" /></Campo>
        <div className="totales"><span>IVA {dinero(r2(sub * iva / 100))}</span><b>Total {dinero(r2(sub * (1 + iva / 100)))}</b></div>
      </>}
      <div className="acciones"><button className="btn">Registrar factura</button></div>
    </form>
  )
}

function VerFactura({ fac, editar, listo }: { fac: Factura; editar: boolean; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const [nc, setNc] = useState<{ numero: string; fecha: string; valor: number; motivo: string | null }[]>([])
  const [aps, setAps] = useState<{ valor: number; cobros: { fecha: string; metodo: string; estado: string; referencia: string | null } }[]>([])
  useEffect(() => {
    supabase.from('notas_credito').select('numero,fecha,valor,motivo').eq('factura_id', fac.id).then(r => setNc((r.data || []) as typeof nc))
    supabase.from('cobro_aplicaciones').select('valor,cobros(fecha,metodo,estado,referencia)').eq('factura_id', fac.id).then(r => setAps((r.data || []) as unknown as typeof aps))
  }, [fac.id])
  async function retenciones(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.from('facturas').update({ retencion_renta: num(fd.get('rr')) || 0, retencion_iva: num(fd.get('ri')) || 0 }).eq('id', fac.id)
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Retenciones guardadas.' })
  }
  async function notaCredito(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget), valor = num(fd.get('valor')) || 0
    if (valor > fac.saldo + 0.004) return setErr('La nota de crédito supera el saldo de la factura.')
    const { error } = await supabase.from('notas_credito').insert({ factura_id: fac.id, numero: txt(fd.get('numero')), valor, motivo: txt(fd.get('motivo')) })
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Nota de crédito registrada.' })
  }
  async function anular(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const motivo = txt(new FormData(e.currentTarget).get('motivo'))
    const { error } = await supabase.from('facturas').update({ anulada: true, motivo_anulacion: motivo }).eq('id', fac.id)
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Factura anulada.' })
  }
  const puedeAnular = editar && !fac.anulada && fac.cobrado === 0 && fac.en_transito === 0
  return (
    <>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="resumen">
        <div><span>Cliente</span>{fac.cadena_nombre}</div><div><span>Emisión</span>{fecha(fac.fecha_emision)}</div><div><span>Vence</span>{fecha(fac.fecha_vencimiento)}</div>
        <div><span>Subtotal</span>{dinero(fac.subtotal)}</div><div><span>IVA</span>{dinero(fac.iva)}</div><div><span>Total</span><b>{dinero(fac.total)}</b></div>
        <div><span>Retenciones</span>{dinero(r2(Number(fac.retencion_renta) + Number(fac.retencion_iva)))}</div><div><span>Notas de crédito</span>{dinero(fac.notas_credito)}</div>
        <div><span>Cobrado</span>{dinero(fac.cobrado)}</div><div><span>Saldo</span><b>{dinero(fac.saldo)}</b></div>
      </div>
      {aps.length > 0 && <><h3>Cobros</h3><ul className="lista">{aps.map((a, i) => <li key={i}><span className="nw">{fecha(a.cobros.fecha)}</span><span style={{ flex: 1 }}>{METODO[a.cobros.metodo]}{a.cobros.referencia ? ` · ${a.cobros.referencia}` : ''}</span><span>{dinero(a.valor)}</span><span className={`estado ${a.cobros.estado === 'acreditado' ? 'ok' : a.cobros.estado === 'pendiente' ? 'aviso' : 'cancelado'}`}>{a.cobros.estado}</span></li>)}</ul></>}
      {nc.length > 0 && <><h3>Notas de crédito</h3><ul className="lista">{nc.map(n => <li key={n.numero}><span className="nw">{fecha(n.fecha)}</span><span style={{ flex: 1 }}>{n.numero}{n.motivo ? ` · ${n.motivo}` : ''}</span><span>{dinero(n.valor)}</span></li>)}</ul></>}
      {editar && !fac.anulada && <>
        <h3>Retenciones del cliente</h3>
        <form className="fila-form" onSubmit={retenciones}>
          <input name="rr" type="number" step="0.01" min="0" placeholder="Retención renta" defaultValue={fac.retencion_renta || ''} aria-label="Retención en la fuente" />
          <input name="ri" type="number" step="0.01" min="0" placeholder="Retención IVA" defaultValue={fac.retencion_iva || ''} aria-label="Retención de IVA" />
          <button className="btn-claro">Guardar</button>
        </form>
        {fac.saldo > 0 && <><h3>Nota de crédito</h3>
          <form className="fila-form" onSubmit={notaCredito}>
            <input name="numero" required placeholder="N.º" /><input name="valor" type="number" step="0.01" min="0.01" required placeholder="Valor" />
            <input name="motivo" placeholder="Motivo (devolución, descuento…)" /><button className="btn-claro">Registrar</button>
          </form></>}
        {puedeAnular && <><h3>Anular factura</h3>
          <form className="fila-form" onSubmit={anular}><input name="motivo" required placeholder="Motivo de anulación" /><button className="btn-claro">Anular</button></form></>}
      </>}
    </>
  )
}

/** Registrar un cobro y repartirlo entre las facturas del cliente (las más antiguas primero) */
function FormCobro({ fac, facs, cadenas, cuentas, listo }: { fac?: Factura; facs: Factura[]; cadenas: Ref[]; cuentas: Cuenta[]; listo: (m: Msg) => void }) {
  const [cad, setCad] = useState(fac?.cadena_id || cadenas[0]?.id || '')
  const [metodo, setMetodo] = useState('transferencia')
  const [valor, setValor] = useState<number>(fac ? Number(fac.saldo) : 0)
  const [ap, setAp] = useState<Record<string, number>>({})
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const delCliente = facs.filter(x => x.cadena_id === cad && x.saldo > 0).sort((a, b) => a.fecha_vencimiento.localeCompare(b.fecha_vencimiento))

  // Reparto automático: primero la factura elegida, luego las más antiguas
  useEffect(() => {
    let resto = valor
    const orden = fac ? [...delCliente.filter(x => x.id === fac.id), ...delCliente.filter(x => x.id !== fac.id)] : delCliente
    const m: Record<string, number> = {}
    for (const x of orden) { const pendiente = r2(Number(x.saldo) - Number(x.en_transito)); if (resto <= 0 || pendiente <= 0) continue; const v = r2(Math.min(resto, pendiente)); m[x.id] = v; resto = r2(resto - v) }
    setAp(m)
  }, [valor, cad]) // eslint-disable-line react-hooks/exhaustive-deps

  const aplicado = suma(Object.values(ap), v => v)
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    if (aplicado > valor + 0.004) return setErr('Lo repartido supera el valor del cobro.')
    const fd = new FormData(e.currentTarget)
    setOcupado(true)
    const p = {
      fecha: fd.get('fecha'), cadena_id: cad, metodo, valor, cuenta_id: metodo === 'cheque' ? '' : fd.get('cuenta_id'), referencia: txt(fd.get('referencia')), notas: txt(fd.get('notas')),
      cheque: metodo === 'cheque' ? { numero: txt(fd.get('ch_numero')), banco: txt(fd.get('ch_banco')), emisor: txt(fd.get('ch_emisor')), fecha_emision: fd.get('ch_emision'), fecha_cobro: fd.get('ch_cobro') } : null,
      aplicaciones: Object.entries(ap).filter(([, v]) => v > 0).map(([factura_id, v]) => ({ factura_id, valor: v }))
    }
    const { error } = await supabase.rpc('cobro_registrar', { p })
    setOcupado(false)
    if (error) return setErr(errorTexto(error))
    listo({ t: 'ok', m: metodo === 'cheque' ? 'Cheque registrado. Se sumará al dinero disponible cuando lo marques como acreditado.' : 'Cobro registrado y sumado a la cuenta.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Cliente"><select value={cad} onChange={e => setCad(e.target.value)} disabled={!!fac}>{cadenas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      <div className="pestanas">{['transferencia', 'cheque', 'deposito', 'efectivo', 'compensacion'].map(m => <button type="button" key={m} className={metodo === m ? 'sel' : ''} onClick={() => setMetodo(m)}>{METODO[m]}</button>)}</div>
      <div className="grid2 compacto">
        <Campo label="Valor recibido (USD)"><input type="number" step="0.01" min="0.01" required value={valor || ''} onChange={e => setValor(Number(e.target.value))} /></Campo>
        {metodo !== 'cheque' ? <Campo label="Entró a la cuenta"><select name="cuenta_id" required>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          : <Campo label="N.º de cheque"><input name="ch_numero" required /></Campo>}
      </div>
      {metodo === 'cheque' && <>
        <div className="grid2 compacto">
          <Campo label="Banco"><input name="ch_banco" required /></Campo>
          <Campo label="Girado por"><input name="ch_emisor" required defaultValue={cadenas.find(c => c.id === cad)?.nombre} /></Campo>
        </div>
        <div className="grid2 compacto">
          <Campo label="Fecha del cheque"><input type="date" name="ch_emision" defaultValue={hoy()} /></Campo>
          <Campo label="Se puede cobrar desde (posfechado)"><input type="date" name="ch_cobro" /></Campo>
        </div>
        <Aviso>Un cheque no es dinero disponible hasta que el banco lo acredite. Lo marcas en «Cheques y transferencias».</Aviso>
      </>}
      <Campo label={metodo === 'cheque' ? 'Notas' : 'Referencia (N.º de transferencia o depósito)'}><input name={metodo === 'cheque' ? 'notas' : 'referencia'} /></Campo>
      <h3>Aplicar a facturas</h3>
      {delCliente.length ? <table className="tabla"><thead><tr><th>Factura</th><th>Vence</th><th className="n">Saldo</th><th className="n">Aplicar</th></tr></thead><tbody>
        {delCliente.map(x => <tr key={x.id}><td>{x.numero}{x.en_transito > 0 && <div className="detalle">{dinero(x.en_transito)} ya en cheque</div>}</td><td className={`nw ${x.estado === 'vencida' ? 'alerta' : ''}`}>{fecha(x.fecha_vencimiento)}</td><td className="n">{dinero(x.saldo)}</td>
          <td className="n"><input className="num" type="number" step="0.01" min="0" max={x.saldo} value={ap[x.id] ?? ''} onChange={e => setAp({ ...ap, [x.id]: Number(e.target.value) })} aria-label={`Aplicar a ${x.numero}`} /></td></tr>)}
      </tbody></table> : <p className="nota">Este cliente no tiene facturas pendientes; el cobro queda como anticipo.</p>}
      <div className="totales"><span>Repartido {dinero(aplicado)}</span>{valor - aplicado > 0.004 && <span>Sin aplicar (anticipo) {dinero(r2(valor - aplicado))}</span>}</div>
      <div className="acciones"><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar cobro'}</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Cheques y transferencias                                            */
/* ------------------------------------------------------------------ */
export function Cheques() {
  const { puede } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [ches, setChes] = useState<Cheque[]>([])
  const [trans, setTrans] = useState<Cobro[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [cadenas, setCadenas] = useState<Ref[]>([])
  const [tab, setTab] = useState<'cheques' | 'transferencias'>('cheques')
  const [filtro, setFiltro] = useState('pendientes')
  const [accion, setAccion] = useState<{ ch: Cheque; estado: string } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [c, t, cu, ca] = await Promise.all([
      supabase.from('cheques').select('*').order('fecha_cobro', { ascending: true, nullsFirst: false }).order('creado', { ascending: false }).limit(500),
      supabase.from('cobros').select('*').neq('metodo', 'cheque').gte('fecha', sumarDias(H, -90)).order('fecha', { ascending: false }),
      cargarCuentas(true), supabase.from('cadenas').select('id,nombre')
    ])
    setChes((c.data || []) as Cheque[]); setTrans((t.data || []) as Cobro[]); setCuentas(cu); setCadenas((ca.data || []) as Ref[])
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const pend = ches.filter(c => ['anunciado', 'recibido', 'depositado'].includes(c.estado))
  const lista = filtro === 'pendientes' ? pend : filtro === 'todos' ? ches : ches.filter(c => c.estado === filtro)
  const porDepositar = pend.filter(c => c.estado !== 'depositado' && (!c.fecha_cobro || c.fecha_cobro <= H))
  const posfechados = pend.filter(c => c.fecha_cobro && c.fecha_cobro > H)
  const nomCta = (id: string | null) => cuentas.find(c => c.id === id)?.nombre || '—'
  const SIG: Record<string, string[]> = { anunciado: ['recibido', 'anulado'], recibido: ['depositado', 'devuelto', 'reemplazado', 'anulado'], depositado: ['acreditado', 'devuelto'] }
  const BOTON: Record<string, string> = { recibido: 'Recibido', depositado: 'Depositar', acreditado: 'Acreditado', devuelto: 'Devuelto', reemplazado: 'Reemplazado', anulado: 'Anular' }

  return (
    <>
      <div className="encabezado"><h1>Cheques y transferencias</h1><Link className="btn" to="/finanzas/cobrar">+ Registrar cobro</Link></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className={`kpi ${porDepositar.length ? 'alerta' : ''}`}><b>{porDepositar.length}</b><span>cheques listos para depositar ({dinero(suma(porDepositar, c => c.valor))})</span></div>
        <div className="kpi"><b>{pend.filter(c => c.estado === 'depositado').length}</b><span>depositados esperando acreditación ({dinero(suma(pend.filter(c => c.estado === 'depositado'), c => c.valor))})</span></div>
        <div className="kpi"><b>{posfechados.length}</b><span>posfechados ({dinero(suma(posfechados, c => c.valor))})</span></div>
        <div className={`kpi ${ches.some(c => c.estado === 'devuelto') ? 'alerta' : ''}`}><b>{ches.filter(c => c.estado === 'devuelto').length}</b><span>devueltos</span></div>
      </div>
      <div className="pestanas">
        <button className={tab === 'cheques' ? 'sel' : ''} onClick={() => setTab('cheques')}>Cheques</button>
        <button className={tab === 'transferencias' ? 'sel' : ''} onClick={() => setTab('transferencias')}>Transferencias y depósitos</button>
      </div>
      {tab === 'cheques' && <>
        <div className="tarjeta filtros"><select aria-label="Estado" value={filtro} onChange={e => setFiltro(e.target.value)}>
          <option value="pendientes">Sin acreditar</option>{Object.entries(ESTADO_CH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="todos">Todos</option></select></div>
        <div className="tarjeta tabla-env">
          {lista.length ? <table className="tabla apilable"><thead><tr><th>Cheque</th><th>Girado por</th><th>Cobrar desde</th><th className="n">Valor</th><th>Estado</th><th></th></tr></thead><tbody>
            {lista.map(c => <tr key={c.id}>
              <td data-l="Cheque"><b>N.º {c.numero}</b><div className="detalle">{c.banco}{c.fecha_emision ? ` · ${fecha(c.fecha_emision)}` : ''}</div></td>
              <td data-l="Girado por">{c.emisor}{c.motivo && <div className="detalle">{c.motivo}</div>}</td>
              <td data-l="Cobrar desde" className={`nw ${c.fecha_cobro && c.fecha_cobro <= H && c.estado === 'recibido' ? 'alerta' : ''}`}>{c.fecha_cobro ? fecha(c.fecha_cobro) : 'a la vista'}</td>
              <td data-l="Valor" className="n"><b>{dinero(c.valor)}</b></td>
              <td data-l="Estado"><span className={`estado ${CLASE_ESTADO[c.estado] || ''}`}>{ESTADO_CH[c.estado]}</span>
                <div className="detalle">{c.fecha_deposito && `Depositado ${fecha(c.fecha_deposito)} en ${nomCta(c.cuenta_id)}`}{c.fecha_acreditado && ` · acreditado ${fecha(c.fecha_acreditado)}`}</div></td>
              <td className="nw">{editar && (SIG[c.estado] || []).map(s => <button key={s} className={s === 'depositado' || s === 'acreditado' ? 'btn chico-b' : 'btn-claro chico'} style={{ marginRight: 4 }}
                disabled={s === 'depositado' && !!c.fecha_cobro && c.fecha_cobro > H} title={s === 'depositado' && c.fecha_cobro && c.fecha_cobro > H ? 'Es posfechado' : ''} onClick={() => setAccion({ ch: c, estado: s })}>{BOTON[s]}</button>)}</td>
            </tr>)}
          </tbody></table> : <Vacio>No hay cheques con este filtro.</Vacio>}
          <p className="nota">El dinero de un cheque sólo se suma a la cuenta cuando lo marcas como «Acreditado». Si vuelve devuelto, la factura queda otra vez pendiente.</p>
        </div>
      </>}
      {tab === 'transferencias' && <div className="tarjeta tabla-env">
        {trans.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Cliente</th><th>Forma</th><th>Referencia</th><th className="n">Valor</th><th>Cuenta</th></tr></thead><tbody>
          {trans.map(t => <tr key={t.id}><td data-l="Fecha" className="nw">{fecha(t.fecha)}</td><td data-l="Cliente">{cadenas.find(c => c.id === t.cadena_id)?.nombre}</td><td data-l="Forma">{METODO[t.metodo]}</td>
            <td data-l="Referencia">{t.referencia || '—'}</td><td data-l="Valor" className="n">{dinero(t.valor)}</td><td data-l="Cuenta">{nomCta(t.cuenta_id)}</td></tr>)}
        </tbody></table> : <Vacio>No hay transferencias en los últimos 3 meses.</Vacio>}
      </div>}
      <Modal titulo={accion ? `Cheque N.º ${accion.ch.numero}: ${BOTON[accion.estado].toLowerCase()}` : ''} abierto={!!accion} cerrar={() => setAccion(null)} ancho={460}>
        {accion && <FormCheque ch={accion.ch} estado={accion.estado} cuentas={cuentas} listo={m => { setAccion(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormCheque({ ch, estado, cuentas, listo }: { ch: Cheque; estado: string; cuentas: Cuenta[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  const pideCuenta = estado === 'depositado' || (estado === 'acreditado' && !ch.cuenta_id)
  const pideMotivo = ['devuelto', 'anulado', 'reemplazado'].includes(estado)
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.rpc('cheque_estado', { p_cheque: ch.id, p_estado: estado, p_fecha: fd.get('fecha'), p_cuenta: pideCuenta ? fd.get('cuenta') : null, p_motivo: txt(fd.get('motivo')) })
    if (error) return setErr(errorTexto(error))
    listo({ t: 'ok', m: estado === 'acreditado' ? `Cheque acreditado: ${dinero(ch.valor)} ya están en la cuenta.` : estado === 'devuelto' ? 'Cheque devuelto: la factura volvió a quedar pendiente.' : 'Cheque actualizado.' })
  }
  return (
    <form onSubmit={enviar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p>{ch.emisor} · {ch.banco} · <b>{dinero(ch.valor)}</b></p>
      <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      {pideCuenta && <Campo label="Cuenta donde se depositó"><select name="cuenta" required defaultValue={ch.cuenta_id || undefined}>{(cuentas.some(c => c.tipo === 'banco') ? cuentas.filter(c => c.tipo === 'banco' || c.tipo === 'otra') : cuentas).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>}
      {pideMotivo && <Campo label="Motivo"><input name="motivo" required placeholder={estado === 'devuelto' ? 'Ej.: fondos insuficientes' : ''} /></Campo>}
      <div className="acciones"><button className="btn">Confirmar</button></div>
    </form>
  )
}
