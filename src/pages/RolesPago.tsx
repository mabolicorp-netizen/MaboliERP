import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errorTexto, dinero, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Aviso, Campo, Confirmar, Modal, Vacio, num, txt } from '../components/ui'
import { cargarParametros, pNum } from '../lib/produccion'
import { sumarDias } from './Materiales'
import { FormMovimiento } from './Tesoreria'
import { type Categoria, type Cuenta, type Mov, cargarCategorias, cargarCuentas, esc, finMes, imprimir, nombreMes, r2, suma } from '../lib/finanzas'

type Msg = { t: 'ok' | 'error'; m: string } | null
type Trab = { id: string; nombre: string; cedula: string | null; cargo: string | null; fecha_ingreso: string | null; horas_mes_ref: number; activo: boolean }
export type Rol = {
  id: string; trabajador_id: string; mes: string; horas_trabajadas: number; horas_referencia: number; sueldo: number; horas_extra: number; decimo_tercero: number
  decimo_cuarto: number; fondos_reserva: number; otros_ingresos: number; aporte_personal: number; anticipos: number; otros_descuentos: number; liquido: number
  aporte_patronal: number; provision_decimos: number; costo_total: number; detalle: Detalle | null; estado: string; cuenta_id: string | null; pagado_en: string | null
}
type Detalle = { sueldo_mensual: number; valor_hora: number; proporcional: boolean; d13_prov: number; d14_prov: number; fr_prov: number; pct_personal: number; pct_patronal: number; sbu: number; nota?: string }
type Par = { sbu: number; personal: number; patronal: number; decMens: boolean; frMens: boolean; jornada: number; artesanal: boolean }

const ESTADO_ROL: Record<string, string> = { borrador: 'Borrador', aprobado: 'Aprobado', pagado: 'Pagado' }
const CL: Record<string, string> = { borrador: 'aviso', aprobado: 'listo_despacho', pagado: 'ok' }

async function leerPar(): Promise<Par> {
  const p = await cargarParametros()
  const b = (k: string, d: boolean) => p[k] == null ? d : String(p[k]) === 'true'
  return { sbu: pNum(p, 'sbu', 482), personal: pNum(p, 'aporte_personal_pct', 9.45), patronal: pNum(p, 'aporte_patronal_pct', 11.15),
    decMens: b('decimos_mensualizados', true), frMens: b('fondos_reserva_mensualizado', true), jornada: pNum(p, 'horas_jornada_completa', 240), artesanal: b('regimen_artesanal', false) }
}

/** Cálculo del rol (valores de referencia editables; verificar con el contador) */
export function calcularRol(base: { sueldoMensual: number; horasRef: number; horas: number; proporcional: boolean; horasExtra: number; otrosIng: number; anticipos: number; otrosDesc: number; fechaIngreso: string | null; mes: string }, par: Par) {
  const valorHora = base.horasRef ? base.sueldoMensual / base.horasRef : 0
  const sueldo = r2(base.proporcional && base.horas < base.horasRef ? valorHora * base.horas : base.sueldoMensual)
  const gravable = r2(sueldo + base.horasExtra + base.otrosIng)
  const d13 = par.artesanal ? 0 : r2(gravable / 12)
  const d14 = par.artesanal ? 0 : r2(par.sbu / 12 * Math.min(1, base.horasRef / par.jornada))
  // Fondos de reserva: desde el segundo año de trabajo
  const unAnio = base.fechaIngreso ? sumarDias(base.fechaIngreso, 365) <= finMes(base.mes) : false
  const fr = unAnio && !par.artesanal ? r2(gravable * 0.0833) : 0
  const aportePersonal = r2(gravable * par.personal / 100)
  const aportePatronal = r2(gravable * par.patronal / 100)
  const enRol = { d13: par.decMens ? d13 : 0, d14: par.decMens ? d14 : 0, fr: par.frMens ? fr : 0 }
  const liquido = r2(gravable + enRol.d13 + enRol.d14 + enRol.fr - aportePersonal - base.anticipos - base.otrosDesc)
  const provision = r2((par.decMens ? 0 : d13 + d14) + (par.frMens ? 0 : fr))
  return {
    sueldo, horas_extra: r2(base.horasExtra), otros_ingresos: r2(base.otrosIng), decimo_tercero: enRol.d13, decimo_cuarto: enRol.d14, fondos_reserva: enRol.fr,
    aporte_personal: aportePersonal, anticipos: r2(base.anticipos), otros_descuentos: r2(base.otrosDesc), liquido, aporte_patronal: aportePatronal, provision_decimos: provision,
    costo_total: r2(gravable + d13 + d14 + fr + aportePatronal), horas_trabajadas: r2(base.horas), horas_referencia: base.horasRef,
    detalle: { sueldo_mensual: base.sueldoMensual, valor_hora: r2(valorHora), proporcional: base.proporcional, d13_prov: par.decMens ? 0 : d13, d14_prov: par.decMens ? 0 : d14, fr_prov: par.frMens ? 0 : fr, pct_personal: par.personal, pct_patronal: par.patronal, sbu: par.sbu } as Detalle
  }
}

export function imprimirRol(r: Rol, t: { nombre: string; cedula: string | null; cargo: string | null }, empresa = 'Maboli') {
  const fila = (a: string, v: number) => v ? `<tr><td>${a}</td><td class="n">${dinero(v)}</td></tr>` : ''
  const ing = r2(Number(r.sueldo) + Number(r.horas_extra) + Number(r.otros_ingresos) + Number(r.decimo_tercero) + Number(r.decimo_cuarto) + Number(r.fondos_reserva))
  const des = r2(Number(r.aporte_personal) + Number(r.anticipos) + Number(r.otros_descuentos))
  imprimir(`Rol ${t.nombre} ${r.mes.slice(0, 7)}`, `
    <h1>${esc(empresa)} · Rol de pagos</h1><p>${esc(nombreMes(r.mes.slice(0, 7)))}</p>
    <p><b>${esc(t.nombre)}</b>${t.cedula ? ` · C.I. ${esc(t.cedula)}` : ''}${t.cargo ? ` · ${esc(t.cargo)}` : ''}<br>Horas trabajadas: ${r.horas_trabajadas} de ${r.horas_referencia}</p>
    <h2>Ingresos</h2><table>${fila('Sueldo', r.sueldo)}${fila('Horas adicionales', r.horas_extra)}${fila('Otros ingresos', r.otros_ingresos)}${fila('Décimo tercero (mensualizado)', r.decimo_tercero)}${fila('Décimo cuarto (mensualizado)', r.decimo_cuarto)}${fila('Fondos de reserva', r.fondos_reserva)}
      <tr class="total"><td>Total ingresos</td><td class="n">${dinero(ing)}</td></tr></table>
    <h2>Descuentos</h2><table>${fila(`Aporte personal IESS (${r.detalle?.pct_personal ?? ''} %)`, r.aporte_personal)}${fila('Anticipos', r.anticipos)}${fila('Otros descuentos', r.otros_descuentos)}
      <tr class="total"><td>Total descuentos</td><td class="n">${dinero(des)}</td></tr></table>
    <table><tr class="total"><td>LÍQUIDO A RECIBIR</td><td class="n">${dinero(r.liquido)}</td></tr></table>
    ${r.pagado_en ? `<p>Pagado el ${fecha(r.pagado_en)}</p>` : ''}
    <div class="firma"><div>Empleador</div><div>Recibí conforme: ${esc(t.nombre)}</div></div>
    <p class="nota">Valores calculados con parámetros de referencia; sujetos a verificación contractual y normativa vigente.</p>`)
}

/* ------------------------------------------------------------------ */
/* Roles de pago                                                       */
/* ------------------------------------------------------------------ */
export default function RolesPago() {
  const { puede, esAdmin, perfil } = useAuth()
  const finanzas = puede('finanzas'), editar = puede('finanzas', true)
  const H = hoy()
  const [mes, setMes] = useState(H.slice(0, 7))
  const [trabs, setTrabs] = useState<Trab[]>([])
  const [roles, setRoles] = useState<Rol[]>([])
  const [sueldos, setSueldos] = useState<{ trabajador_id: string; sueldo_mensual: number; vigente_desde: string }[]>([])
  const [horas, setHoras] = useState<Record<string, number>>({})
  const [antic, setAntic] = useState<{ id: string; trabajador_id: string; valor: number; fecha: string; rol_id: string | null }[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [par, setPar] = useState<Par | null>(null)
  const [modal, setModal] = useState<{ t: 'editar'; r: Rol } | { t: 'pagar'; r: Rol } | { t: 'anticipo' } | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const fin = finMes(mes)
    const [t, r, s, j, a, c, p] = await Promise.all([
      supabase.from('trabajadores').select('id,nombre,cedula,cargo,fecha_ingreso,horas_mes_ref,activo').order('nombre'),
      finanzas ? supabase.from('roles_pago').select('*').eq('mes', `${mes}-01`) : supabase.from('roles_pago').select('*').order('mes', { ascending: false }).limit(24),
      supabase.from('trabajador_sueldos').select('trabajador_id,sueldo_mensual,vigente_desde').lte('vigente_desde', fin).order('vigente_desde'),
      supabase.from('v_jornadas').select('trabajador_id,minutos').gte('fecha', `${mes}-01`).lte('fecha', fin),
      supabase.from('anticipos').select('id,trabajador_id,valor,fecha,rol_id').lte('fecha', fin).gte('fecha', sumarDias(`${mes}-01`, -62)),
      finanzas ? cargarCuentas(true) : Promise.resolve([] as Cuenta[]), leerPar()
    ])
    setTrabs((t.data || []) as Trab[]); setRoles((r.data || []) as Rol[]); setSueldos((s.data || []) as typeof sueldos)
    const h: Record<string, number> = {}; for (const x of j.data || []) h[x.trabajador_id] = (h[x.trabajador_id] || 0) + Number(x.minutos) / 60
    setHoras(h); setAntic((a.data || []) as typeof antic); setCuentas(c); setPar(p)
  }, [mes, finanzas])
  useEffect(() => { cargar() }, [cargar])

  const sueldoDe = (id: string) => [...sueldos].reverse().find(s => s.trabajador_id === id)?.sueldo_mensual ?? 0
  const anticiposDe = (id: string, rolId?: string) => suma(antic.filter(a => a.trabajador_id === id && (a.rol_id == null || a.rol_id === rolId)), a => a.valor)
  const activos = trabs.filter(t => t.activo)
  const sinRol = activos.filter(t => !roles.some(r => r.trabajador_id === t.id))

  async function generar() {
    if (!par) return
    const filas = sinRol.map(t => ({ trabajador_id: t.id, mes: `${mes}-01`, estado: 'borrador',
      ...calcularRol({ sueldoMensual: sueldoDe(t.id), horasRef: t.horas_mes_ref, horas: horas[t.id] || 0, proporcional: false, horasExtra: 0, otrosIng: 0, anticipos: anticiposDe(t.id), otrosDesc: 0, fechaIngreso: t.fecha_ingreso, mes }, par) }))
    const { error } = await supabase.from('roles_pago').insert(filas)
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: `Se generaron ${filas.length} roles en borrador. Revísalos y apruébalos.` }); cargar()
  }
  async function aprobar(r: Rol) {
    const { error } = await supabase.from('roles_pago').update({ estado: 'aprobado' }).eq('id', r.id)
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: 'Rol aprobado. Ya lo puede ver el trabajador.' }); cargar()
  }
  async function borrar(r: Rol) {
    const { error } = await supabase.from('roles_pago').delete().eq('id', r.id)
    setMsg(error ? { t: 'error', m: errorTexto(error) } : { t: 'ok', m: 'Rol en borrador eliminado.' }); cargar()
  }
  const nomT = (id: string) => trabs.find(t => t.id === id)

  // Vista del trabajador: sólo sus roles aprobados o pagados
  if (!finanzas) {
    const mios = roles
    return (
      <>
        <div className="encabezado"><h1>Mis roles de pago</h1></div>
        <div className="tarjeta tabla-env">
          {mios.length ? <table className="tabla apilable"><thead><tr><th>Mes</th><th className="n">Líquido</th><th>Estado</th><th></th></tr></thead><tbody>
            {mios.map(r => <tr key={r.id}><td data-l="Mes">{nombreMes(r.mes.slice(0, 7))}</td><td data-l="Líquido" className="n"><b>{dinero(r.liquido)}</b></td>
              <td data-l="Estado"><span className={`estado ${CL[r.estado]}`}>{ESTADO_ROL[r.estado]}</span></td>
              <td><button className="btn-claro chico" onClick={() => imprimirRol(r, nomT(r.trabajador_id) || { nombre: perfil?.nombre || '', cedula: null, cargo: null })}>Ver / imprimir</button></td></tr>)}
          </tbody></table> : <Vacio>Aún no tienes roles de pago aprobados.</Vacio>}
        </div>
      </>
    )
  }

  const tot = { liq: suma(roles, r => r.liquido), costo: suma(roles, r => r.costo_total), iess: suma(roles, r => Number(r.aporte_personal) + Number(r.aporte_patronal)) }
  return (
    <>
      <div className="encabezado"><h1>Roles de pago</h1>
        <div className="fila">
          <input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} aria-label="Mes" />
          {editar && <button className="btn-claro" onClick={() => setModal({ t: 'anticipo' })}>+ Anticipo</button>}
          {editar && sinRol.length > 0 && <button className="btn" onClick={generar} disabled={!par}>Generar roles ({sinRol.length})</button>}
        </div>
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      {par && <p className="nota">Parámetros: SBU {dinero(par.sbu)} · aporte personal {par.personal} % · patronal {par.patronal} % · décimos y fondos de reserva {par.artesanal ? 'no se calculan (artesano calificado: operarios y aprendices)' : par.decMens ? 'mensualizados' : 'acumulados'}. Se cambian en Configuración → Parámetros. Verifícalos con tu contador.</p>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.liq)}</b><span>líquido a pagar</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.iess)}</b><span>IESS del mes (personal + patronal)</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(tot.costo)}</b><span>costo total de personal</span></div>
      </div>
      <div className="tarjeta tabla-env">
        {roles.length ? <table className="tabla apilable"><thead><tr><th>Trabajador</th><th className="n">Horas</th><th className="n">Ingresos</th><th className="n">Descuentos</th><th className="n">Líquido</th><th>Estado</th><th></th></tr></thead><tbody>
          {roles.map(r => { const t = nomT(r.trabajador_id)
            const ing = r2(Number(r.sueldo) + Number(r.horas_extra) + Number(r.otros_ingresos) + Number(r.decimo_tercero) + Number(r.decimo_cuarto) + Number(r.fondos_reserva))
            return <tr key={r.id}>
              <td data-l="Trabajador"><b>{t?.nombre}</b><div className="detalle">{t?.cargo}</div></td>
              <td data-l="Horas" className={`n ${r.horas_trabajadas < r.horas_referencia ? 'alerta' : ''}`}>{r.horas_trabajadas} / {r.horas_referencia}</td>
              <td data-l="Ingresos" className="n">{dinero(ing)}</td>
              <td data-l="Descuentos" className="n">{dinero(r2(Number(r.aporte_personal) + Number(r.anticipos) + Number(r.otros_descuentos)))}</td>
              <td data-l="Líquido" className="n"><b>{dinero(r.liquido)}</b></td>
              <td data-l="Estado"><span className={`estado ${CL[r.estado]}`}>{ESTADO_ROL[r.estado]}</span>{r.pagado_en && <div className="detalle">{fecha(r.pagado_en)}</div>}</td>
              <td className="nw">
                {r.estado === 'borrador' && editar && <><button className="btn-claro chico" onClick={() => setModal({ t: 'editar', r })}>Revisar</button> <button className="btn chico-b" onClick={() => aprobar(r)}>Aprobar</button> <Confirmar texto="Borrar" pregunta="¿Borrar?" accion={() => borrar(r)} clase="btn-claro chico" /></>}
                {r.estado === 'aprobado' && esAdmin && <button className="btn chico-b" onClick={() => setModal({ t: 'pagar', r })}>Pagar</button>}
                {r.estado !== 'borrador' && t && <> <button className="btn-claro chico" onClick={() => imprimirRol(r, t)}>Imprimir</button></>}
              </td></tr> })}
        </tbody></table> : <Vacio>{activos.length ? `No hay roles de ${nombreMes(mes)}. Pulsa «Generar roles».` : 'Primero registra a los trabajadores y su sueldo en Personal → Trabajadores.'}</Vacio>}
        <p className="nota">Las horas salen de las marcaciones del celular. Un rol aprobado lo ve el trabajador; sólo la administradora lo paga. Un rol pagado ya no se modifica.</p>
      </div>
      <Modal titulo={modal?.t === 'editar' ? `Rol de ${nomT(modal.r.trabajador_id)?.nombre}` : modal?.t === 'pagar' ? `Pagar rol de ${nomT(modal.r.trabajador_id)?.nombre}` : 'Anticipo de sueldo'} abierto={!!modal} cerrar={() => setModal(null)} ancho={600}>
        {modal?.t === 'editar' && par && <FormRol r={modal.r} t={nomT(modal.r.trabajador_id)!} par={par} sueldoMensual={sueldoDe(modal.r.trabajador_id)} horas={horas[modal.r.trabajador_id] || 0}
          anticipos={anticiposDe(modal.r.trabajador_id, modal.r.id)} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'pagar' && <FormPagarRol r={modal.r} cuentas={cuentas} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal?.t === 'anticipo' && <FormAnticipo trabs={activos} cuentas={cuentas} listo={m => { setModal(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function FormRol({ r, t, par, sueldoMensual, horas, anticipos, listo }: { r: Rol; t: Trab; par: Par; sueldoMensual: number; horas: number; anticipos: number; listo: (m: Msg) => void }) {
  const [v, setV] = useState({ proporcional: r.detalle?.proporcional ?? false, horasExtra: Number(r.horas_extra), otrosIng: Number(r.otros_ingresos), otrosDesc: Number(r.otros_descuentos), nota: r.detalle?.nota || '' })
  const [err, setErr] = useState('')
  const c = useMemo(() => calcularRol({ sueldoMensual, horasRef: t.horas_mes_ref, horas, proporcional: v.proporcional, horasExtra: v.horasExtra, otrosIng: v.otrosIng, anticipos, otrosDesc: v.otrosDesc, fechaIngreso: t.fecha_ingreso, mes: r.mes.slice(0, 7) }, par),
    [v, sueldoMensual, t, horas, anticipos, par, r.mes])
  const adicionales = Math.max(0, r2(horas - t.horas_mes_ref))
  async function guardar(e: FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('roles_pago').update({ ...c, detalle: { ...c.detalle, nota: v.nota || undefined } }).eq('id', r.id)
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Rol actualizado.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      {!sueldoMensual && <Aviso tipo="error">Este trabajador no tiene sueldo registrado. Agrégalo en Personal → Trabajadores.</Aviso>}
      <div className="resumen">
        <div><span>Sueldo mensual</span>{dinero(sueldoMensual)}</div><div><span>Horas del mes</span>{r2(horas)} de {t.horas_mes_ref}</div>
        <div><span>Valor hora</span>{dinero(c.detalle.valor_hora)}</div>
      </div>
      <label className="fila"><input type="checkbox" checked={v.proporcional} onChange={e => setV({ ...v, proporcional: e.target.checked })} /> Pagar proporcional a las horas trabajadas (si trabajó menos)</label>
      <div className="grid2 compacto">
        <Campo label="Horas adicionales (USD)" ayuda={adicionales ? `Trabajó ${adicionales} h sobre su jornada: ${dinero(r2(adicionales * c.detalle.valor_hora))} sin recargo` : undefined}><input type="number" step="0.01" min="0" value={v.horasExtra || ''} onChange={e => setV({ ...v, horasExtra: Number(e.target.value) })} /></Campo>
        <Campo label="Otros ingresos (USD)"><input type="number" step="0.01" min="0" value={v.otrosIng || ''} onChange={e => setV({ ...v, otrosIng: Number(e.target.value) })} /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Otros descuentos (USD)"><input type="number" step="0.01" min="0" value={v.otrosDesc || ''} onChange={e => setV({ ...v, otrosDesc: Number(e.target.value) })} /></Campo>
        <Campo label="Nota"><input value={v.nota} onChange={e => setV({ ...v, nota: e.target.value })} /></Campo>
      </div>
      <table className="tabla"><tbody>
        <tr><td>Sueldo</td><td className="n">{dinero(c.sueldo)}</td></tr>
        {c.decimo_tercero > 0 && <tr><td>Décimo tercero</td><td className="n">{dinero(c.decimo_tercero)}</td></tr>}
        {c.decimo_cuarto > 0 && <tr><td>Décimo cuarto</td><td className="n">{dinero(c.decimo_cuarto)}</td></tr>}
        {c.fondos_reserva > 0 && <tr><td>Fondos de reserva</td><td className="n">{dinero(c.fondos_reserva)}</td></tr>}
        <tr><td>− Aporte personal IESS ({par.personal} %)</td><td className="n">{dinero(c.aporte_personal)}</td></tr>
        {c.anticipos > 0 && <tr><td>− Anticipos</td><td className="n">{dinero(c.anticipos)}</td></tr>}
        <tr><td><b>Líquido a recibir</b></td><td className="n"><b>{dinero(c.liquido)}</b></td></tr>
        <tr><td className="detalle">Aporte patronal ({par.patronal} %) · provisiones</td><td className="n detalle">{dinero(c.aporte_patronal)} · {dinero(c.provision_decimos)}</td></tr>
        <tr><td className="detalle">Costo total para la empresa</td><td className="n detalle">{dinero(c.costo_total)}</td></tr>
      </tbody></table>
      <div className="acciones"><button className="btn">Guardar</button></div>
    </form>
  )
}

function FormPagarRol({ r, cuentas, listo }: { r: Rol; cuentas: Cuenta[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function pagar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.rpc('rol_pagar', { p_rol: r.id, p_cuenta: fd.get('cuenta'), p_fecha: fd.get('fecha'), p_metodo: fd.get('metodo') })
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Rol pagado y registrado como egreso de sueldos.' })
  }
  return (
    <form onSubmit={pagar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <p>Líquido a pagar: <b>{dinero(r.liquido)}</b></p>
      <div className="grid2 compacto">
        <Campo label="Sale de la cuenta"><select name="cuenta" required>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre} ({dinero(c.saldo)})</option>)}</select></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      <Campo label="Forma"><select name="metodo"><option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option><option value="cheque">Cheque</option></select></Campo>
      <p className="nota">Si hay dinero reservado en el fondo «Sueldos del personal», se descuenta de ahí.</p>
      <div className="acciones"><button className="btn" disabled={!cuentas.length}>Pagar</button></div>
    </form>
  )
}

function FormAnticipo({ trabs, cuentas, listo }: { trabs: Trab[]; cuentas: Cuenta[]; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.rpc('anticipo_registrar', { p_trabajador: fd.get('t'), p_valor: num(fd.get('valor')), p_cuenta: fd.get('cuenta'), p_fecha: fd.get('fecha'), p_nota: txt(fd.get('nota')) })
    if (error) return setErr(errorTexto(error)); listo({ t: 'ok', m: 'Anticipo registrado. Se descontará en el próximo rol.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <Campo label="Trabajador"><select name="t" required>{trabs.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></Campo>
      <div className="grid2 compacto">
        <Campo label="Valor"><input name="valor" type="number" step="0.01" min="0.01" required /></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      <Campo label="Sale de la cuenta"><select name="cuenta" required>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
      <Campo label="Nota"><input name="nota" /></Campo>
      <div className="acciones"><button className="btn" disabled={!cuentas.length}>Registrar</button></div>
    </form>
  )
}

/* ------------------------------------------------------------------ */
/* Remuneración de la propietaria (separada de sus gastos personales)  */
/* ------------------------------------------------------------------ */
export function Propietaria() {
  const { puede, esAdmin } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [movs, setMovs] = useState<Mov[]>([])
  const [cats, setCats] = useState<Categoria[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [fondo, setFondo] = useState<{ id: string; reservado: number } | null>(null)
  const [obj, setObj] = useState({ valor: 0, dia: 30 })
  const [modal, setModal] = useState<'remuneracion' | 'retiro' | 'meta' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const [ca, cu, p, f] = await Promise.all([cargarCategorias(), cargarCuentas(true), cargarParametros(), supabase.from('v_fondos').select('id,reservado').eq('nombre', 'Remuneración de la propietaria').maybeSingle()])
    setCats(ca); setCuentas(cu); setObj({ valor: pNum(p, 'remuneracion_propietaria', 0), dia: pNum(p, 'dia_pago_propietaria', 30) }); setFondo(f.data as typeof fondo)
    const ids = ca.filter(c => c.grupo === 'propietaria' || c.grupo === 'personal_propietaria').map(c => c.id)
    const { data } = await supabase.from('movimientos').select('*').gte('fecha', `${Number(H.slice(0, 4)) - 1}${H.slice(4, 8)}01`).or(`es_personal.eq.true,categoria_id.in.(${ids.join(',') || '00000000-0000-0000-0000-000000000000'})`).order('fecha', { ascending: false })
    setMovs((data || []) as Mov[])
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const cat = (n: string, t = 'egreso') => cats.find(c => c.nombre === n && c.tipo === t)
  const catRem = cat('Remuneración de la propietaria'), catRet = cat('Retiro personal de la propietaria')
  const vivos = movs.filter(m => !m.reversado && !m.reverso_de)
  const grupoDe = (m: Mov) => cats.find(c => c.id === m.categoria_id)?.grupo
  const esRem = (m: Mov) => m.categoria_id === catRem?.id
  const esPersonal = (m: Mov) => m.es_personal || grupoDe(m) === 'personal_propietaria'
  const mes = H.slice(0, 7), anio = H.slice(0, 4)
  const remMes = suma(vivos.filter(m => esRem(m) && m.fecha.startsWith(mes)), m => m.valor)
  const remAnio = suma(vivos.filter(m => esRem(m) && m.fecha.startsWith(anio)), m => m.valor)
  const perMes = suma(vivos.filter(m => esPersonal(m) && m.tipo === 'egreso' && m.fecha.startsWith(mes)), m => m.valor)
  const perAnio = suma(vivos.filter(m => esPersonal(m) && m.tipo === 'egreso' && m.fecha.startsWith(anio)), m => m.valor)
  const pendiente = r2(Math.max(0, obj.valor - remMes))
  const diaPago = `${mes}-${String(Math.min(obj.dia, Number(finMes(mes).slice(8)))).padStart(2, '0')}`

  async function usarFondo(movId: string, valor: number, f: string) {
    if (!fondo || fondo.reservado <= 0 || !esAdmin) return
    await supabase.from('fondo_movimientos').insert({ fondo_id: fondo.id, fecha: f, tipo: 'uso', valor: Math.min(valor, fondo.reservado), movimiento_id: movId, nota: 'Remuneración de la propietaria' })
  }
  async function guardarMeta(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const r = await supabase.from('parametros').upsert([{ clave: 'remuneracion_propietaria', valor: num(fd.get('valor')) || 0 }, { clave: 'dia_pago_propietaria', valor: num(fd.get('dia')) || 30 }])
    setModal(null); setMsg(r.error ? { t: 'error', m: errorTexto(r.error) } : { t: 'ok', m: 'Remuneración actualizada.' }); cargar()
  }

  return (
    <>
      <div className="encabezado"><h1>Remuneración de la propietaria</h1>
        {editar && <div className="fila"><button className="btn-claro" onClick={() => setModal('retiro')}>+ Retiro o gasto personal</button><button className="btn" onClick={() => setModal('remuneracion')} disabled={!catRem}>Registrar pago de remuneración</button></div>}
      </div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(obj.valor)}</b><span>remuneración mensual fijada · se paga el día {obj.dia}{esAdmin && <> · <button className="btn-claro chico" onClick={() => setModal('meta')}>Cambiar</button></>}</span></div>
        <div className={`kpi ${pendiente && H >= diaPago ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(remMes)}</b><span>pagado este mes{pendiente ? ` · faltan ${dinero(pendiente)}` : ''}</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(remAnio)}</b><span>remuneración en {anio}</span></div>
        <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(perMes)}</b><span>retiros y gastos personales este mes ({dinero(perAnio)} en el año)</span></div>
        {fondo && <div className="kpi"><b style={{ fontSize: 24 }}>{dinero(fondo.reservado)}</b><span>reservado en su fondo</span></div>}
      </div>
      <Aviso>La remuneración es un gasto de la empresa. Los retiros y gastos personales se registran aparte para no mezclar las cuentas; no reducen la utilidad del negocio.</Aviso>
      <div className="tarjeta tabla-env">
        {movs.length ? <table className="tabla apilable"><thead><tr><th>Fecha</th><th>Concepto</th><th>Tipo</th><th className="n">Valor</th></tr></thead><tbody>
          {movs.map(m => <tr key={m.id} style={{ opacity: m.reversado ? .5 : 1 }}><td data-l="Fecha" className="nw">{fecha(m.fecha)}</td>
            <td data-l="Concepto"><span style={{ textDecoration: m.reversado ? 'line-through' : undefined }}>{m.concepto}</span>{m.reverso_de && <em className="chip">reverso</em>}<div className="detalle">{cats.find(c => c.id === m.categoria_id)?.nombre}</div></td>
            <td data-l="Tipo">{esRem(m) ? <span className="estado ok">Remuneración</span> : esPersonal(m) ? <span className="estado aviso">Personal</span> : <span className="estado">Empresa</span>}</td>
            <td data-l="Valor" className="n">{m.tipo === 'ingreso' ? '+' : '−'}{dinero(m.valor)}</td></tr>)}
        </tbody></table> : <Vacio>Aún no hay pagos ni retiros registrados.</Vacio>}
      </div>
      <Modal titulo={modal === 'remuneracion' ? 'Pago de remuneración' : modal === 'retiro' ? 'Retiro o gasto personal' : 'Remuneración mensual'} abierto={!!modal} cerrar={() => setModal(null)} ancho={560}>
        {modal === 'remuneracion' && catRem && <FormMovimiento cuentas={cuentas} cats={cats} tipoFijo="egreso" categoriaFija={catRem.id} conceptoInicial={`Remuneración ${nombreMes(mes)}`} valorInicial={pendiente || obj.valor}
          alGuardar={usarFondo} listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal === 'retiro' && catRet && <FormMovimiento cuentas={cuentas} cats={cats} tipoFijo="egreso" categoriaFija={catRet.id} conceptoInicial="Retiro personal" listo={m => { setModal(null); setMsg(m); cargar() }} />}
        {modal === 'meta' && <form onSubmit={guardarMeta}>
          <div className="grid2 compacto">
            <Campo label="Remuneración mensual (USD)"><input name="valor" type="number" step="0.01" min="0" defaultValue={obj.valor} /></Campo>
            <Campo label="Día de pago"><input name="dia" type="number" min="1" max="31" defaultValue={obj.dia} /></Campo>
          </div>
          <div className="acciones"><button className="btn">Guardar</button></div>
        </form>}
      </Modal>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Obligaciones laborales: IESS mensual y décimos acumulados           */
/* ------------------------------------------------------------------ */
type Obl = { clave: string; nombre: string; detalle: string; vence: string; valor: number; pagado: number }

export function Obligaciones() {
  const { puede } = useAuth()
  const editar = puede('finanzas', true)
  const H = hoy()
  const [roles, setRoles] = useState<Rol[]>([])
  const [movs, setMovs] = useState<Mov[]>([])
  const [cats, setCats] = useState<Categoria[]>([])
  const [cuentas, setCuentas] = useState<Cuenta[]>([])
  const [pagar, setPagar] = useState<Obl | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  const cargar = useCallback(async () => {
    const desde = `${Number(H.slice(0, 4)) - 1}-08-01`
    const [r, ca, cu] = await Promise.all([supabase.from('roles_pago').select('*').gte('mes', desde).neq('estado', 'borrador'), cargarCategorias(), cargarCuentas(true)])
    setRoles((r.data || []) as Rol[]); setCats(ca); setCuentas(cu)
    const cat = ca.find(c => c.nombre === 'IESS y beneficios' && c.tipo === 'egreso')
    if (cat) { const { data } = await supabase.from('movimientos').select('*').eq('categoria_id', cat.id).gte('fecha', desde); setMovs((data || []) as Mov[]) }
  }, [H])
  useEffect(() => { cargar() }, [cargar])

  const catIess = cats.find(c => c.nombre === 'IESS y beneficios' && c.tipo === 'egreso')
  const pagadoCon = (clave: string) => suma(movs.filter(m => !m.reversado && !m.reverso_de && m.comprobante === clave), m => m.valor)
  const obligaciones = useMemo(() => {
    const o: Obl[] = []
    const meses = [...new Set(roles.map(r => r.mes.slice(0, 7)))].sort()
    for (const m of meses) {
      const del = roles.filter(r => r.mes.startsWith(m))
      const sig = sumarDias(finMes(m), 15)
      const iess = suma(del, r => Number(r.aporte_personal) + Number(r.aporte_patronal) + Number(r.detalle?.fr_prov || 0))
      if (iess > 0) o.push({ clave: `IESS ${m}`, nombre: `Planilla IESS ${nombreMes(m)}`, detalle: `Aporte personal y patronal${del.some(r => r.detalle?.fr_prov) ? ' y fondos de reserva' : ''} de ${del.length} trabajador(es)`, vence: sig, valor: iess, pagado: pagadoCon(`IESS ${m}`) })
    }
    // Décimo tercero: diciembre a noviembre, se paga hasta el 20 de diciembre
    const y = Number(H.slice(0, 4))
    for (const anio of [y - 1, y]) {
      const d13 = suma(roles.filter(r => r.mes >= `${anio - 1}-12-01` && r.mes <= `${anio}-11-01`), r => r.detalle?.d13_prov || 0)
      if (d13 > 0) o.push({ clave: `D13 ${anio}`, nombre: `Décimo tercero ${anio}`, detalle: `Acumulado de diciembre ${anio - 1} a noviembre ${anio}`, vence: `${anio}-12-20`, valor: d13, pagado: pagadoCon(`D13 ${anio}`) })
      // Décimo cuarto Sierra: agosto a julio, se paga hasta el 15 de agosto
      const d14 = suma(roles.filter(r => r.mes >= `${anio - 1}-08-01` && r.mes <= `${anio}-07-01`), r => r.detalle?.d14_prov || 0)
      if (d14 > 0) o.push({ clave: `D14 ${anio}`, nombre: `Décimo cuarto ${anio} (Sierra)`, detalle: `Acumulado de agosto ${anio - 1} a julio ${anio}`, vence: `${anio}-08-15`, valor: d14, pagado: pagadoCon(`D14 ${anio}`) })
    }
    return o.sort((a, b) => a.vence.localeCompare(b.vence))
  }, [roles, movs, H]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!puede('finanzas')) return <div className="tarjeta"><h1>Sin acceso</h1><p>Esta sección es de la administradora y el contador.</p></div>
  const pendientes = obligaciones.filter(o => o.valor - o.pagado > 0.004)
  return (
    <>
      <div className="encabezado"><h1>Obligaciones laborales</h1></div>
      {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
      <div className="kpis">
        <div className={`kpi ${pendientes.some(o => o.vence < H) ? 'alerta' : ''}`}><b style={{ fontSize: 24 }}>{dinero(suma(pendientes, o => o.valor - o.pagado))}</b><span>pendiente de pagar ({pendientes.filter(o => o.vence < H).length} vencidas)</span></div>
        <div className="kpi"><b style={{ fontSize: 20 }}>{pendientes[0] ? fecha(pendientes[0].vence) : '—'}</b><span>próximo vencimiento{pendientes[0] ? `: ${pendientes[0].nombre}` : ''}</span></div>
      </div>
      <div className="tarjeta tabla-env">
        {obligaciones.length ? <table className="tabla apilable"><thead><tr><th>Obligación</th><th>Vence</th><th className="n">Valor</th><th className="n">Pagado</th><th></th></tr></thead><tbody>
          {obligaciones.map(o => { const falta = r2(o.valor - o.pagado)
            return <tr key={o.clave}><td data-l="Obligación"><b>{o.nombre}</b><div className="detalle">{o.detalle}</div></td>
              <td data-l="Vence" className={`nw ${falta > 0 && o.vence < H ? 'alerta' : ''}`}>{fecha(o.vence)}</td>
              <td data-l="Valor" className="n">{dinero(o.valor)}</td><td data-l="Pagado" className="n">{o.pagado ? dinero(o.pagado) : '—'}</td>
              <td>{falta > 0.004 ? (editar && catIess && <button className="btn chico-b" onClick={() => setPagar(o)}>Registrar pago</button>) : <span className="estado ok">Pagado</span>}</td></tr> })}
        </tbody></table> : <Vacio>Aparecerán aquí cuando apruebes roles de pago.</Vacio>}
        <p className="nota">Fechas y valores de referencia según la normativa ecuatoriana (planilla IESS hasta el 15 del mes siguiente; décimo tercero hasta el 20 de diciembre; décimo cuarto en la Sierra hasta el 15 de agosto). Verifícalos con tu contador. Si los décimos se pagan cada mes en el rol, no se acumulan aquí.</p>
      </div>
      <Modal titulo={pagar ? `Pagar: ${pagar.nombre}` : ''} abierto={!!pagar} cerrar={() => setPagar(null)} ancho={560}>
        {pagar && catIess && <PagoObligacion o={pagar} cuentas={cuentas} cat={catIess.id} listo={m => { setPagar(null); setMsg(m); cargar() }} />}
      </Modal>
    </>
  )
}

function PagoObligacion({ o, cuentas, cat, listo }: { o: Obl; cuentas: Cuenta[]; cat: string; listo: (m: Msg) => void }) {
  const [err, setErr] = useState('')
  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const { error } = await supabase.from('movimientos').insert({ fecha: fd.get('fecha'), tipo: 'egreso', cuenta_id: fd.get('cuenta'), categoria_id: cat, concepto: o.nombre, valor: num(fd.get('valor')),
      metodo: fd.get('metodo'), comprobante: o.clave, responsable: txt(fd.get('ref')) })
    if (error) return setErr(errorTexto(error).replace('Ya existe un registro con ese código o nombre.', 'Ya hay un pago registrado para esta obligación en esa cuenta.'))
    listo({ t: 'ok', m: 'Pago registrado.' })
  }
  return (
    <form onSubmit={guardar}>
      {err && <Aviso tipo="error">{err}</Aviso>}
      <div className="grid2 compacto">
        <Campo label="Valor"><input name="valor" type="number" step="0.01" min="0.01" defaultValue={r2(o.valor - o.pagado)} required /></Campo>
        <Campo label="Fecha"><input type="date" name="fecha" defaultValue={hoy()} required /></Campo>
      </div>
      <div className="grid2 compacto">
        <Campo label="Sale de la cuenta"><select name="cuenta" required>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
        <Campo label="Forma"><select name="metodo"><option value="transferencia">Transferencia</option><option value="deposito">Depósito</option><option value="efectivo">Efectivo</option></select></Campo>
      </div>
      <Campo label="Responsable o referencia"><input name="ref" /></Campo>
      <div className="acciones"><button className="btn" disabled={!cuentas.length}>Registrar pago</button></div>
    </form>
  )
}
