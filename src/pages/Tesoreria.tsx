import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, num, txt } from '../components/ui'
import { sumarDias } from './Materiales'
import {
  type Categoria, type Cuenta, type Mov, GRUPO, METODO, TIPO_CUENTA, abrirComprobante, cargarCategorias, cargarCuentas, descargarCSV,
  finMes, nombreMes, r2, subirComprobante, suma
} from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null

/* ------------------------------------------------------------------ */
/* Tesorería: saldos, flujo mensual, transferencias y cierre de mes    */
/* ------------------------------------------------------------------ */
export default function Tesoreria() {
  const { puede, esAdmin } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [movs, setMovs] = useState<Pick<Mov, 'fecha' | 'tipo' | 'valor' | 'categoria_id' | 'es_personal'>[]>([])
  const [cats, setCats] = useState<Categoria[]>([])
  const [k, setK] = useState({ reservado: 0, transito: 0, porCobrar: 0, vencido: 0, porPagar7: 0, porAprobar: 0 })
  const [cierres, setCierres] = useState<string[]>([])
  const [sel, setSel] = useState<Cuenta | 'nueva' | null>(null)
  const [transf, setTransf] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const desde = sumarDias(H.slice(0, 8) + '01', -160).slice(0, 8) + '01'
    const [c, m, ca, f, ch, fa, cp, pg, ci] = await Promise.all([
      cargarCuentas(),
      supabase.from('movimientos').select('fecha,tipo,valor,categoria_id,es_personal').gte('fecha', desde).neq('tipo', 'transferencia').eq('reversado', false).is('reverso_de', null),
      cargarCategorias(),
      supabase.from('v_fondos').select('reservado'),
      supabase.from('cheques').select('valor').in('estado', ['anunciado', 'recibido', 'depositado']),
      supabase.from('v_facturas').select('saldo,estado').in('estado', ['por_cobrar', 'parcial', 'vencida']),
      supabase.from('v_cuentas_pagar').select('saldo,fecha_vencimiento').in('estado', ['por_pagar', 'parcial', 'vencida']).lte('fecha_vencimiento', sumarDias(H, 7)),
      supabase.from('pagos').select('valor').eq('estado', 'por_aprobar'),
      supabase.from('cierres_mensuales').select('mes').order('mes', { ascending: false }).limit(12)
    ])
    setCuentas(c); setMovs((m.data || []) as typeof movs); setCats(ca); setCierres((ci.data || []).map(x => x.mes.slice(0, 7)))
    const facs = (fa.data || []) as { saldo: number; estado: string }[]
    setK({
      reservado: suma(f.data || [], x => x.reservado), transito: suma(ch.data || [], x => x.valor),
      porCobrar: suma(facs, x => x.saldo), vencido: suma(facs.filter(x => x.estado === 'vencida'), x => x.saldo),
      porPagar7: suma(cp.data || [], x => x.saldo), porAprobar: suma(pg.data || [], x => x.valor)
    })
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const activas = cuentas.filter(c => c.activo)
  const disponible = suma(activas, c => c.saldo)
  const libre = r2(disponible - k.reservado)
  const grupoDe = (id: string | null) => cats.find(c => c.id === id)?.grupo
  const flujo = useMemo(() => {
    const meses: string[] = []
    for (let i = 5; i >= 0; i--) { const d = new Date(Number(H.slice(0, 4)), Number(H.slice(5, 7)) - 1 - i, 15); meses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
    return meses.map(mes => {
      const del = movs.filter(m => m.fecha.startsWith(mes))
      const personal = (m: typeof del[0]) => m.es_personal || grupoDe(m.categoria_id) === 'personal_propietaria'
      const ing = suma(del.filter(m => m.tipo === 'ingreso'), m => m.valor)
      const egEmp = suma(del.filter(m => m.tipo === 'egreso' && !personal(m)), m => m.valor)
      const egPer = suma(del.filter(m => m.tipo === 'egreso' && personal(m)), m => m.valor)
      return { mes, ing, egEmp, egPer, res: r2(ing - egEmp - egPer) }
    })
  }, [movs, cats, H]) // eslint-disable-line react-hooks/exhaustive-deps

  const mesAnterior = sumarDias(H.slice(0, 8) + '01', -1).slice(0, 7)
  async function cerrarMes() {
    const f = flujo.find(x => x.mes === mesAnterior)
    const { error } = await supabase.from('cierres_mensuales').insert({ mes: `${mesAnterior}-01`, resumen: f ? { ingresos: f.ing, egresos: f.egEmp, personales: f.egPer, saldos: cuentas.map(c => ({ cuenta: c.nombre, saldo: c.saldo })) } : null })
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: `Se cerró ${nombreMes(mesAnterior)}. Ya no se pueden registrar movimientos en ese mes.` })
    cargar()
  }

  return (
    <>
      <div className="encabezado"><h1>Tesorería</h1>
        <div className="fila">
          {editar && activas.length > 1 && <button className="btn-claro" onClick={() => setTransf(true)}>Transferir entre cuentas</button>}
          {esAdmin && <button className="btn" onClick={() => setSel('nueva')}>+ Cuenta</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 26 }}>{dinero(disponible)}</b><span>dinero en cuentas (sólo lo acreditado)</span></div>
        <Link to="/finanzas/fondos" className="kpi"><b style={{ fontSize: 26 }}>{dinero(k.reservado)}</b><span>reservado en fondos</span></Link>
        <div className={`kpi ${libre < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 26 }}>{dinero(libre)}</b><span>libre para usar</span></div>
        <Link to="/finanzas/cheques" className="kpi"><b style={{ fontSize: 26 }}>{dinero(k.transito)}</b><span>cheques en tránsito (aún no es dinero)</span></Link>
        <Link to="/finanzas/cobrar" className={`kpi ${k.vencido ? 'alerta' : ''}`}><b style={{ fontSize: 26 }}>{dinero(k.porCobrar)}</b><span>por cobrar{k.vencido ? ` (${dinero(k.vencido)} vencido)` : ''}</span></Link>
        <Link to="/finanzas/pagar" className={`kpi ${k.porPagar7 ? 'alerta' : ''}`}><b style={{ fontSize: 26 }}>{dinero(k.porPagar7)}</b><span>por pagar en 7 días{k.porAprobar ? ` · ${dinero(k.porAprobar)} por aprobar` : ''}</span></Link>
      </div>

      <section className="tarjeta tabla-env">
        <h2>Cuentas</h2>
        {cuentas.length ? <table className="tabla apilable"><thead><tr><th>Cuenta</th><th>Tipo</th><th className="n">Saldo</th><th className="n">Saldo conciliado</th><th></th></tr></thead><tbody>
          {cuentas.map(c => <tr key={c.id} style={{ opacity: c.activo ? 1 : .55 }}>
            <td data-l="Cuenta"><b>{c.nombre}</b><div className="detalle">{[c.banco, c.numero && `…${c.numero}`, !c.activo && 'inactiva'].filter(Boolean).join(' · ')}</div></td>
            <td data-l="Tipo">{TIPO_CUENTA[c.tipo]}</td>
            <td data-l="Saldo" className={`n ${c.saldo < 0 ? 'alerta' : ''}`}><b>{dinero(c.saldo)}</b></td>
            <td data-l="Conciliado" className="n">{dinero(c.saldo_conciliado)}</td>
            <td className="nw"><Link className="btn-claro chico" to={`/finanzas/movimientos?cuenta=${c.id}`}>Movimientos</Link>{esAdmin && <> <button className="btn-claro chico" onClick={() => setSel(c)}>Editar</button></>}</td>
          </tr>)}
        </tbody></table> : <Vacio>{esAdmin ? 'Crea tu primera cuenta (por ejemplo, tu cuenta del banco y la caja de efectivo) con su saldo actual.' : 'Aún no hay cuentas.'}</Vacio>}
        <p className="nota">El saldo conciliado sólo cuenta los movimientos que ya comparaste con el estado de cuenta del banco.</p>
      </section>

      <section className="tarjeta tabla-env">
        <h2>Flujo de los últimos 6 meses</h2>
        <table className="tabla apilable"><thead><tr><th>Mes</th><th className="n">Ingresos</th><th className="n">Gastos de la empresa</th><th className="n">Gastos personales</th><th className="n">Resultado</th></tr></thead><tbody>
          {flujo.map(f => <tr key={f.mes}><td data-l="Mes" className="nw">{nombreMes(f.mes)}{cierres.includes(f.mes) && <em className="chip">cerrado</em>}</td>
            <td data-l="Ingresos" className="n">{dinero(f.ing)}</td><td data-l="Gastos empresa" className="n">{dinero(f.egEmp)}</td>
            <td data-l="Gastos personales" className="n">{f.egPer ? dinero(f.egPer) : '—'}</td>
            <td data-l="Resultado" className={`n ${f.res < 0 ? 'alerta' : ''}`}><b>{dinero(f.res)}</b></td></tr>)}
        </tbody></table>
        <p className="nota">Los gastos personales de la propietaria se muestran aparte para no mezclarlos con los de la empresa.</p>
        {esAdmin && !cierres.includes(mesAnterior) && <div className="acciones"><Confirmar texto={`Cerrar ${nombreMes(mesAnterior)}`} pregunta="¿Ya revisaste todo ese mes? Después no se podrá registrar nada en él." accion={cerrarMes} /></div>}
      </section>

      <Modal titulo={sel === 'nueva' ? 'Nueva cuenta' : 'Editar cuenta'} abierto={!!sel} cerrar={() => setSel(null)} ancho={520}>
        {sel && <FormCuenta c={sel === 'nueva' ? null : sel} listo={m => { setSel(null); setMsg(m); cargar() }} />}
      </Modal>
      <Modal titulo="Transferir entre cuentas" abierto={transf} cerrar={() => setTransf(false)} ancho={520}>
        {transf && <FormMovimiento cuentas={activas} cats={cats} tipoFijo="transferencia" listo={m => { setTransf(false); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormCuenta({ c, listo }: { c: Cuenta | null; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const fila = { nombre: txt(fd.get('nombre')), tipo: fd.get('tipo'), banco: txt(fd.get('banco')), numero: txt(fd.get('numero')), activo: fd.get('activo') === 'on' }
    const r = c ? await supabase.from('cuentas_financieras').update(fila).eq('id', c.id)
      : await supabase.from('cuentas_financieras').insert({ ...fila, saldo_inicial: num(fd.get('saldo_inicial')) || 0, fecha_saldo_inicial: fd.get('fecha_saldo_inicial') })
    if (r.error) return setErr(errorTexto(r.error))
    listo({ t: 'ok', m: c ? 'Cuenta actualizada.' : 'Cuenta creada.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <Campo label="Nombre"><input name="nombre" required defaultValue={c?.nombre} placeholder="Ej.: Banco del Austro corriente" /></Campo>
      <div className="grid2 compacto">
        <Campo label="Tipo"><select name="tipo" defaultValue={c?.tipo || 'banco'}>{Object.entries(TIPO_CUENTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="Banco"><input name="banco" defaultValue={c?.banco || ''} /></Campo>
      </div>
      <Campo label="Últimos 4 dígitos (opcional)" ayuda="No escribas el número completo de la cuenta."><input name="numero" maxLength={4} inputMode="numeric" defaultValue={c?.numero || ''} /></Campo>
      {!c && <div className="grid2 compacto">
        <Campo label="Saldo actual"><input name="saldo_inicial" type="number" step="0.01" defaultValue="0" /></Campo>
        <Campo label="A la fecha"><input name="fecha_saldo_inicial" type="date" defaultValue={hoy()} required /></Campo>
      </div>}
      {c && <p className="nota">El saldo no se edita: se corrige con un movimiento o un reverso.</p>}
      <label className="fila"><input type="checkbox" name="activo" defaultChecked={c?.activo ?? true} /> Cuenta activa</label>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Formulario de ingreso, egreso o transferencia                       */
/* ------------------------------------------------------------------ */
export function FormMovimiento({ cuentas, cats, tipoFijo, categoriaFija, conceptoInicial, valorInicial, alGuardar, listo }:
  { cuentas: Cuenta[]; cats: Categoria[]; tipoFijo?: 'ingreso' | 'egreso' | 'transferencia'; categoriaFija?: string; conceptoInicial?: string; valorInicial?: number
    alGuardar?: (movId: string, valor: number, fecha: string) => Promise<void>; listo: (m: Msg) => void }) {
  const [tipo, setTipo] = useState<'ingreso' | 'egreso' | 'transferencia'>(tipoFijo || 'egreso')
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const opciones = cats.filter(c => c.tipo === tipo && (c.activo || c.id === categoriaFija))
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const fd = new FormData(e.currentTarget)
    const valor = num(fd.get('valor'))
    if (!valor || valor <= 0) return setErr('Escribe un valor mayor que cero.')
    setOcupado(true)
    try {
      const archivo = fd.get('archivo') as File | null
      const path = archivo && archivo.size ? await subirComprobante(archivo, 'movimientos') : null
      const cat = categoriaFija || txt(fd.get('categoria_id'))
      const id = crypto.randomUUID()
      const { error } = await supabase.from('movimientos').insert({
        id, fecha: fd.get('fecha'), tipo, cuenta_id: fd.get('cuenta_id'), cuenta_destino_id: tipo === 'transferencia' ? fd.get('cuenta_destino_id') : null,
        categoria_id: tipo === 'transferencia' ? null : cat, concepto: txt(fd.get('concepto')), valor, metodo: fd.get('metodo'),
        comprobante: txt(fd.get('comprobante')), comprobante_path: path, responsable: txt(fd.get('responsable')),
        es_personal: fd.get('es_personal') === 'on' || cats.find(c => c.id === cat)?.grupo === 'personal_propietaria'
      })
      if (error) throw error
      if (alGuardar) await alGuardar(id, valor, String(fd.get('fecha')))
      listo({ t: 'ok', m: 'Movimiento registrado.' })
    } catch (e) { setErr(errorTexto(e)) } finally { setOcupado(false) }
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      {!tipoFijo && <div className="pestanas">
        {(['ingreso', 'egreso', 'transferencia'] as const).map(t => <button type="button" key={t} className={tipo === t ? 'sel' : ''} onClick={() => setTipo(t)}>{t === 'ingreso' ? 'Ingreso' : t === 'egreso' ? 'Egreso' : 'Transferencia'}</button>)}
      </div>}
      <div className="grid2 compacto">
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
        <Campo label="Valor (USD)"><input type="number" name="valor" step="0.01" min="0.01" required defaultValue={valorInicial || ''} /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label={tipo === 'transferencia' ? 'Sale de' : tipo === 'ingreso' ? 'Entra a la cuenta' : 'Sale de la cuenta'}>
          <select name="cuenta_id" required>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre} ({dinero(c.saldo)})</option>)}</select></Campo>
        {tipo === 'transferencia' ? <Campo label="Entra a"><select name="cuenta_destino_id" required defaultValue={cuentas[1]?.id}>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
          : categoriaFija ? <Campo label="Categoría"><input disabled value={cats.find(c => c.id === categoriaFija)?.nombre || ''} /></Campo>
          : <Campo label="Categoría"><select name="categoria_id" required>{opciones.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>}
      </div>
      <Campo label="Concepto"><input name="concepto" required defaultValue={conceptoInicial || (tipo === 'transferencia' ? 'Transferencia entre cuentas' : '')} /></Campo>
      <div className="grid2 compacto">
        <Campo label="Forma"><select name="metodo" defaultValue={tipo === 'transferencia' ? 'transferencia' : 'efectivo'}>{Object.entries(METODO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        <Campo label="N.º de comprobante"><input name="comprobante" placeholder="Factura, recibo o referencia" /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Responsable"><input name="responsable" /></Campo>
        <Campo label="Comprobante (PDF o foto)"><input type="file" name="archivo" accept="application/pdf,image/*" /></Campo>
      </div>
      {tipo === 'egreso' && !categoriaFija && <label className="fila"><input type="checkbox" name="es_personal" /> Es un gasto personal (no de la empresa)</label>}
      <div className="acciones"><button className="btn" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Registrar'}</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Ingresos y egresos: registro, reversos, conciliación, categorías    */
/* ------------------------------------------------------------------ */
export function MovimientosFin() {
  const { puede } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const params = new URLSearchParams(location.search)
  const [f, setF] = useState({ desde: H.slice(0, 8) + '01', hasta: finMes(H.slice(0, 7)), cuenta: params.get('cuenta') || '', tipo: '', categoria: '', texto: '', personal: '' })
  const [movs, setMovs] = useState<Mov[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [cats, setCats] = useState<Categoria[]>([])
  const [nuevo, setNuevo] = useState(false)
  const [verCats, setVerCats] = useState(false)
  const [rev, setRev] = useState<Mov | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    let q = supabase.from('movimientos').select('*').gte('fecha', f.desde).lte('fecha', f.hasta).order('fecha', { ascending: false }).order('creado', { ascending: false }).limit(1000)
    if (f.cuenta) q = q.or(`cuenta_id.eq.${f.cuenta},cuenta_destino_id.eq.${f.cuenta}`)
    const [m, c, ca] = await Promise.all([q, cargarCuentas(), cargarCategorias()])
    if (m.error) setMsg({ t: 'error', m: errorTexto(m.error) })
    setMovs((m.data || []) as Mov[]); setCuentas(c); setCats(ca)
  }, [f.desde, f.hasta, f.cuenta])
  useEffect(() => { cargar() }, [cargar])

  const nomC = (id: string | null) => cuentas.find(c => c.id === id)?.nombre || '—'
  const cat = (id: string | null) => cats.find(c => c.id === id)
  const lista = movs.filter(m => (!f.tipo || m.tipo === f.tipo) && (!f.categoria || m.categoria_id === f.categoria)
    && (!f.personal || (f.personal === 'si') === (m.es_personal || cat(m.categoria_id)?.grupo === 'personal_propietaria'))
    && (!f.texto || `${m.concepto} ${m.comprobante || ''} ${m.responsable || ''}`.toLowerCase().includes(f.texto.toLowerCase())))
  const signo = (m: Mov) => m.tipo === 'ingreso' ? 1 : m.tipo === 'egreso' ? -1 : f.cuenta ? (m.cuenta_destino_id === f.cuenta ? 1 : -1) : 0
  const ingresos = suma(lista.filter(m => signo(m) > 0), m => m.valor), egresos = suma(lista.filter(m => signo(m) < 0), m => m.valor)

  async function conciliar(m: Mov) {
    const { error } = await supabase.from('movimientos').update({ conciliado: !m.conciliado, conciliado_en: m.conciliado ? null : H }).eq('id', m.id)
    if (error) setMsg({ t: 'error', m: errorTexto(error) }); else setMovs(ms => ms.map(x => x.id === m.id ? { ...x, conciliado: !m.conciliado } : x))
  }
  function exportar() {
    descargarCSV(`movimientos_${f.desde}_${f.hasta}.csv`, [['Fecha', 'Tipo', 'Cuenta', 'Destino', 'Categoría', 'Concepto', 'Valor', 'Forma', 'Comprobante', 'Personal', 'Reversado', 'Conciliado'],
      ...lista.map(m => [m.fecha, m.tipo, nomC(m.cuenta_id), m.cuenta_destino_id ? nomC(m.cuenta_destino_id) : '', cat(m.categoria_id)?.nombre || '', m.concepto, Number(m.valor) * (m.tipo === 'egreso' ? -1 : 1),
        METODO[m.metodo], m.comprobante, m.es_personal ? 'sí' : '', m.reversado ? 'sí' : '', m.conciliado ? 'sí' : ''])])
  }

  return (
    <>
      <div className="encabezado"><h1>Ingresos y egresos</h1>
        <div className="fila">
          <button className="btn-claro" onClick={exportar} disabled={!lista.length}>Descargar Excel</button>
          {editar && <button className="btn-claro" onClick={() => setVerCats(true)}>Categorías</button>}
          {editar && <button className="btn" onClick={() => setNuevo(true)} disabled={!cuentas.length}>+ Movimiento</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {!cuentas.length && <Aviso>Primero crea tus cuentas en <Link to="/finanzas/tesoreria">Tesorería</Link>.</Aviso>}
      <div className="tarjeta filtros">
        <Campo label="Desde"><input type="date" value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} /></Campo>
        <Campo label="Hasta"><input type="date" value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></Campo>
        <select aria-label="Cuenta" value={f.cuenta} onChange={e => setF({ ...f, cuenta: e.target.value })}><option value="">Todas las cuentas</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <select aria-label="Tipo" value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}><option value="">Ingresos y egresos</option><option value="ingreso">Ingresos</option><option value="egreso">Egresos</option><option value="transferencia">Transferencias</option></select>
        <select aria-label="Categoría" value={f.categoria} onChange={e => setF({ ...f, categoria: e.target.value })}><option value="">Todas las categorías</option>{cats.filter(c => c.activo).map(c => <option key={c.id} value={c.id}>{c.nombre} ({c.tipo})</option>)}</select>
        <select aria-label="Personales" value={f.personal} onChange={e => setF({ ...f, personal: e.target.value })}><option value="">Empresa y personales</option><option value="no">Sólo de la empresa</option><option value="si">Sólo personales</option></select>
        <input type="search" placeholder="Buscar concepto o comprobante" value={f.texto} onChange={e => setF({ ...f, texto: e.target.value })} />
      </div>
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(ingresos)}</b><span>entradas</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(egresos)}</b><span>salidas</span></div>
        <div className={`kpi ${ingresos - egresos < 0 ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(r2(ingresos - egresos))}</b><span>diferencia</span></div>
      </div>
      <div className="tarjeta tabla-env">
        {lista.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Concepto</th><th>Cuenta</th><th className="n">Entra</th><th className="n">Sale</th><th>Banco</th><th></th></tr></thead><tbody>
          {lista.map(m => {
            const s = signo(m), c = cat(m.categoria_id)
            return <tr key={m.id} style={{ opacity: m.reversado ? .55 : 1 }}>
              <td data-l="Fecha" className="nw">{fecha(m.fecha)}</td>
              <td data-l="Concepto"><span style={{ textDecoration: m.reversado ? 'line-through' : undefined }}>{m.concepto}</span>
                {(m.es_personal || c?.grupo === 'personal_propietaria') && <em className="chip prueba">PERSONAL</em>}
                {m.reverso_de && <em className="chip">reverso</em>}{m.reversado && <em className="chip">reversado</em>}
                <div className="detalle">{[m.tipo === 'transferencia' ? `Transferencia → ${nomC(m.cuenta_destino_id)}` : c?.nombre, METODO[m.metodo], m.comprobante, m.motivo_reverso && `Motivo: ${m.motivo_reverso}`, m.origen !== 'manual' && m.origen !== 'reverso' && `automático (${m.origen})`].filter(Boolean).join(' · ')}</div>
                {m.comprobante_path && <button className="btn-claro chico" onClick={() => abrirComprobante(m.comprobante_path!)}>Ver comprobante</button>}
              </td>
              <td data-l="Cuenta">{nomC(m.cuenta_id)}</td>
              <td data-l="Entra" className="n">{s > 0 || (m.tipo === 'transferencia' && !f.cuenta) ? dinero(m.valor) : ''}</td>
              <td data-l="Sale" className="n">{s < 0 ? dinero(m.valor) : ''}</td>
              <td data-l="Conciliado"><label className="fila" title="Marca cuando ya lo viste en el estado de cuenta"><input type="checkbox" checked={m.conciliado} disabled={!editar} onChange={() => conciliar(m)} /> {m.conciliado ? 'Conciliado' : ''}</label></td>
              <td>{editar && !m.reversado && !m.reverso_de && <button className="btn-claro chico" onClick={() => setRev(m)}>Reversar</button>}</td>
            </tr>
          })}
        </tbody></table> : <Vacio>No hay movimientos con estos filtros.</Vacio>}
        <p className="nota">Los movimientos no se borran ni se editan. Si hay un error, usa «Reversar» (queda el registro y el motivo) y registra el correcto.</p>
      </div>
      <Modal titulo="Nuevo movimiento" abierto={nuevo} cerrar={() => setNuevo(false)} ancho={560}>
        {nuevo && <FormMovimiento cuentas={cuentas.filter(c => c.activo)} cats={cats} listo={m => { setNuevo(false); setMsg(m); cargar() }} />}
      </Modal>
      <Modal titulo="Reversar movimiento" abierto={!!rev} cerrar={() => setRev(null)} ancho={480}>
        {rev && <FormReverso m={rev} listo={m => { setRev(null); setMsg(m); cargar() }} />}
      </Modal>
      <Modal titulo="Categorías de ingresos y egresos" abierto={verCats} cerrar={() => setVerCats(false)} ancho={620}>
        {verCats && <Categorias cats={cats} recargar={cargar} />}
      </Modal>
    </>
  )
}

function FormReverso({ m, listo }: { m: Mov; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const motivo = txt(new FormData(e.currentTarget).get('motivo'))
    const { error } = await supabase.rpc('movimiento_reversar', { p_mov: m.id, p_motivo: motivo })
    if (error) return setErr(errorTexto(error))
    listo({ t: 'ok', m: 'Movimiento reversado. Si hacía falta, registra ahora el correcto.' })
  }
  return (
    <form onSubmit={enviar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p><b>{m.concepto}</b> · {dinero(m.valor)} · {fecha(m.fecha)}</p>
      <p className="nota">Se crea un movimiento contrario por el mismo valor. El original queda tachado, con el motivo.</p>
      <Campo label="Motivo del reverso"><input name="motivo" required placeholder="Ej.: valor mal digitado" /></Campo>
      <div className="acciones"><button className="btn">Reversar</button></div>
    </form>
  )
}

function Categorias({ cats, recargar }: { cats: Categoria[]; recargar: () => void }) {
  const [err, setErr] = useState('')
  async function crear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget), nombre = txt(fd.get('nombre')), tipo = String(fd.get('tipo')), grupo = String(fd.get('grupo'))
    // Se crea también la categoría contraria (inactiva) para que los reversos siempre tengan categoría
    const { error } = await supabase.from('categorias_financieras').insert([{ nombre, tipo, grupo }, { nombre, tipo: tipo === 'ingreso' ? 'egreso' : 'ingreso', grupo, activo: false }])
    if (error) return setErr(errorTexto(error))
    e.currentTarget.reset(); setErr(''); recargar()
  }
  async function alternar(c: Categoria) {
    const { error } = await supabase.from('categorias_financieras').update({ activo: !c.activo }).eq('id', c.id)
    if (error) setErr(errorTexto(error)); else recargar()
  }
  return (
    <>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <form className="fila-form" onSubmit={crear}>
        <input name="nombre" placeholder="Nueva categoría" required />
        <select name="tipo"><option value="egreso">Egreso</option><option value="ingreso">Ingreso</option></select>
        <select name="grupo">{Object.entries(GRUPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn">Agregar</button>
      </form>
      {(['ingreso', 'egreso'] as const).map(t => <div key={t}><h3>{t === 'ingreso' ? 'Ingresos' : 'Egresos'}</h3><ul className="lista">
        {cats.filter(c => c.tipo === t).map(c => <li key={c.id} style={{ opacity: c.activo ? 1 : .5 }}><span style={{ flex: 1 }}>{c.nombre} <span className="detalle">· {GRUPO[c.grupo]}</span></span>
          <button className="btn-claro chico" onClick={() => alternar(c)}>{c.activo ? 'Ocultar' : 'Mostrar'}</button></li>)}
      </ul></div>)}
    </>
  )
}
