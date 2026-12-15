import { supabase, hoy, dinero, fecha } from './supabase'
import { sumarDias } from '../pages/Materiales'
import { cargarParametros, pNum } from './produccion'
import { cargarRegistros } from './estabilidad'
import { proximoMant, type Maquina } from '../pages/Maquinaria'
import { finMes, r2 } from './finanzas'

/* Centro de alertas (puntos 3, 9, 17, 19, 22, 23, 25, 26): revisa todos los módulos y
   devuelve una lista priorizada. Cada consulta respeta los permisos del usuario. */

export type Nivel = 'alta' | 'media' | 'info'
export type Alerta = { id: string; nivel: Nivel; area: string; texto: string; detalle?: string; ruta: string }
export const NIVEL_TXT: Record<Nivel, string> = { alta: 'Urgente', media: 'Atención', info: 'Aviso' }
export const NIVEL_CLASE: Record<Nivel, string> = { alta: 'falta', media: 'aviso', info: '' }

type X = Record<string, unknown>
const datos = async <T = X,>(p: PromiseLike<{ data: unknown }>): Promise<T[]> => { try { return ((await p).data as T[]) || [] } catch { return [] } }
const cuenta = async (p: PromiseLike<{ count: number | null }>) => { try { return (await p).count || 0 } catch { return 0 } }
const lista = (xs: string[], n = 4) => xs.slice(0, n).join(', ') + (xs.length > n ? ` y ${xs.length - n} más` : '')

export async function cargarAlertas(puede: (m: string, e?: boolean) => boolean, esAdmin: boolean): Promise<Alerta[]> {
  const H = hoy(), A: Alerta[] = []
  const add = (a: Alerta) => A.push(a)
  const par = await cargarParametros().catch(() => ({} as Record<string, unknown>))
  const tareas: Promise<void>[] = []

  if (puede('inventario')) tareas.push((async () => {
    const [mats, stock, movs, blo] = await Promise.all([
      datos(supabase.from('v_materiales').select('nombre,stock,stock_minimo,bajo_minimo,proximo_vencimiento,unidad').eq('activo', true)),
      datos(supabase.from('v_stock_productos').select('nombre_comercial,por_vencer,no_comercializable,a_fabricar,faltante_pedidos').eq('estado', 'activo')),
      datos(supabase.from('material_movimientos').select('material_id,costo_unitario,fecha,materiales(nombre)').eq('tipo', 'compra').gte('fecha', sumarDias(H, -180)).order('fecha')),
      cuenta(supabase.from('producto_lotes').select('id', { count: 'exact', head: true }).neq('estado', 'disponible').gt('saldo', 0))
    ])
    const bajos = mats.filter(m => m.bajo_minimo)
    if (bajos.length) add({ id: 'mat-min', nivel: bajos.some(m => Number(m.stock) <= 0) ? 'alta' : 'media', area: 'Inventario', texto: `${bajos.length} material(es) bajo el stock mínimo`, detalle: lista(bajos.map(m => `${m.nombre} (${Number(m.stock)} ${m.unidad})`)), ruta: '/compras/sugeridos' })
    const diasMat = pNum(par, 'dias_alerta_vencimiento', 30)
    const venceMat = mats.filter(m => m.proximo_vencimiento && (m.proximo_vencimiento as string) <= sumarDias(H, diasMat))
    if (venceMat.length) add({ id: 'mat-vence', nivel: venceMat.some(m => (m.proximo_vencimiento as string) < H) ? 'alta' : 'media', area: 'Inventario', texto: `${venceMat.length} materia(s) prima(s) vencen pronto`, detalle: lista(venceMat.map(m => `${m.nombre} (${fecha(m.proximo_vencimiento as string)})`)), ruta: '/inventario/materias' })
    const pv = stock.filter(s => Number(s.por_vencer) > 0)
    if (pv.length) add({ id: 'prod-vence', nivel: 'media', area: 'Inventario', texto: `${pv.reduce((a, s) => a + Number(s.por_vencer), 0)} unidades de producto terminado próximas a vencer`, detalle: lista(pv.map(s => `${s.nombre_comercial} (${s.por_vencer})`)) + '. Despáchelas primero (FEFO).', ruta: '/inventario/terminados' })
    const nc = stock.filter(s => Number(s.no_comercializable) > 0)
    if (nc.length || blo) add({ id: 'prod-nc', nivel: 'info', area: 'Calidad', texto: `${nc.reduce((a, s) => a + Number(s.no_comercializable), 0)} unidades no comercializables (vencidas o bloqueadas)`, detalle: lista(nc.map(s => String(s.nombre_comercial))) + '. Defina destino o dé de baja.', ruta: '/calidad/trazabilidad' })
    // Incremento de precio: última compra frente a la anterior
    const pct = pNum(par, 'alerta_precio_pct', 10), porMat = new Map<string, X[]>()
    for (const m of movs) { if (m.costo_unitario == null) continue; const k = m.material_id as string; porMat.set(k, [...(porMat.get(k) || []), m]) }
    const subieron: string[] = []
    for (const ms of porMat.values()) { if (ms.length < 2) continue; const u = Number(ms[ms.length - 1].costo_unitario), a = Number(ms[ms.length - 2].costo_unitario)
      if (a > 0 && (u - a) / a * 100 >= pct) { const mt = ms[0].materiales as X | X[]; subieron.push(`${(Array.isArray(mt) ? mt[0] : mt)?.nombre || '—'} +${Math.round((u - a) / a * 100)} %`) } }
    if (subieron.length) add({ id: 'precio', nivel: 'media', area: 'Compras', texto: `Subió el precio de compra de ${subieron.length} material(es)`, detalle: lista(subieron) + '. Revise costos y precios de venta.', ruta: '/produccion/costos' })
  })())

  if (puede('produccion') || puede('inventario')) tareas.push((async () => {
    const [porAprobar, regs, ords] = await Promise.all([
      cuenta(supabase.from('produccion_registros').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente')),
      cargarRegistros(sumarDias(H, -30), H).catch(() => []),
      datos(supabase.from('produccion_ordenes').select('fecha,estado').lt('fecha', H).in('estado', ['planificada', 'aprobada']))
    ])
    if (porAprobar) add({ id: 'reg-aprobar', nivel: 'media', area: 'Producción', texto: `${porAprobar} registro(s) de producción por aprobar`, detalle: 'Hasta aprobarlos no entran al inventario.', ruta: '/produccion/registro' })
    const lim = pNum(par, 'alerta_consumo_pct', 5)
    const exceso = regs.filter(r => r.consumoPct != null && r.consumoPct > lim)
    if (exceso.length) add({ id: 'consumo', nivel: 'media', area: 'Producción', texto: `Consumo de materia prima mayor a la receta en ${exceso.length} jornada(s) (últimos 30 días)`, detalle: lista(exceso.map(r => `${r.producto} ${fecha(r.fecha)} +${Math.round(r.consumoPct!)} %`)), ruta: '/produccion/estabilidad' })
    const merma = pNum(par, 'merma_alerta_pct', 8), altas = regs.filter(r => r.mermaPct > merma)
    if (altas.length) add({ id: 'merma', nivel: 'media', area: 'Producción', texto: `Merma alta (más de ${merma} %) en ${altas.length} jornada(s)`, detalle: lista(altas.map(r => `${r.producto} ${fecha(r.fecha)} ${Math.round(r.mermaPct)} %`)), ruta: '/produccion/estabilidad' })
    if (ords.length) add({ id: 'ord-atras', nivel: 'media', area: 'Producción', texto: `${ords.length} producción(es) planificada(s) de días pasados sin registrar`, detalle: 'Registre lo producido o cancele la orden para que el plan se recalcule.', ruta: '/produccion/plan' })
  })())

  if (puede('pedidos')) tareas.push((async () => {
    const [peds, falt] = await Promise.all([
      datos(supabase.from('v_pedidos').select('id,numero,fecha_entrega,estado,cadena_nombre,sucursal_nombre').in('estado', ['recibido', 'pendiente_produccion', 'en_preparacion', 'listo_despacho'])),
      datos(supabase.from('v_pedido_items_stock').select('pedido_id,faltante').gt('faltante', 0))
    ])
    const atras = peds.filter(p => p.fecha_entrega && (p.fecha_entrega as string) < H)
    if (atras.length) add({ id: 'ped-atras', nivel: 'alta', area: 'Pedidos', texto: `${atras.length} pedido(s) con fecha de entrega pasada`, detalle: lista(atras.map(p => `${p.numero} · ${p.sucursal_nombre || p.cadena_nombre}`)), ruta: '/pedidos' })
    const sinStock = new Set(falt.map(f => f.pedido_id as string)), pronto = peds.filter(p => sinStock.has(p.id as string) && (p.fecha_entrega as string) <= sumarDias(H, 3))
    if (pronto.length) add({ id: 'ped-stock', nivel: 'alta', area: 'Pedidos', texto: `${pronto.length} pedido(s) a entregar en 3 días sin stock suficiente`, detalle: lista(pronto.map(p => `${p.numero} (${fecha(p.fecha_entrega as string)})`)), ruta: '/produccion/plan' })
    else if (sinStock.size) add({ id: 'ped-stock', nivel: 'media', area: 'Pedidos', texto: `${sinStock.size} pedido(s) sin stock suficiente`, detalle: 'El plan de producción ya los considera.', ruta: '/produccion/plan' })
  })())

  if (puede('clientes') || puede('visitas')) tareas.push((async () => {
    const s = await datos(supabase.from('v_sucursales').select('nombre,cadena_nombre,proximo_perchado').eq('activo', true).not('proximo_perchado', 'is', null).lt('proximo_perchado', H))
    if (s.length) add({ id: 'perchado', nivel: 'media', area: 'Comercial', texto: `${s.length} sucursal(es) con perchado atrasado`, detalle: lista(s.map(x => `${x.cadena_nombre} ${x.nombre}`)), ruta: '/visitas' })
    const inv = await datos(supabase.from('v_sucursales').select('nombre,cadena_nombre,proximo_inventario').eq('activo', true).or(`proximo_inventario.is.null,proximo_inventario.lte.${H}`))
    if (inv.length) add({ id: 'inventario-percha', nivel: 'media', area: 'Comercial', texto: `${inv.length} sucursal(es) necesitan inventario de percha`, detalle: lista(inv.map(x => `${x.cadena_nombre} ${x.nombre}${x.proximo_inventario ? '' : ' (nunca)'}`)), ruta: '/visitas' })
  })())

  if (puede('devoluciones')) tareas.push((async () => {
    const d = await datos(supabase.from('devoluciones').select('cantidad,valor_unitario').eq('nc_estado', 'pendiente'))
    if (d.length) add({ id: 'nc', nivel: 'info', area: 'Comercial', texto: `${d.length} devolución(es) sin nota de crédito registrada`, detalle: `Valor ${dinero(r2(d.reduce((a, x) => a + Number(x.cantidad) * Number(x.valor_unitario), 0)))}.`, ruta: '/devoluciones' })
  })())

  if (puede('compras')) tareas.push((async () => {
    const oc = await datos(supabase.from('ordenes_compra').select('numero,fecha_esperada').in('estado', ['enviada', 'parcial']).lt('fecha_esperada', H))
    if (oc.length) add({ id: 'oc', nivel: 'media', area: 'Compras', texto: `${oc.length} orden(es) de compra atrasada(s)`, detalle: lista(oc.map(o => `OC ${o.numero}`)), ruta: '/compras/recepcion' })
  })())

  if (puede('finanzas')) tareas.push((async () => {
    const [fac, ch, cxp, pg, sal, fon, trab, sue] = await Promise.all([
      datos(supabase.from('v_facturas').select('numero,cadena_nombre,saldo,dias_vencida,estado').in('estado', ['por_cobrar', 'parcial', 'vencida'])),
      datos(supabase.from('cheques').select('numero,emisor,valor,estado,fecha_cobro,actualizado').in('estado', ['devuelto', 'recibido', 'anunciado'])),
      datos(supabase.from('v_cuentas_pagar').select('concepto,saldo,fecha_vencimiento').in('estado', ['por_pagar', 'parcial', 'vencida'])),
      cuenta(supabase.from('pagos').select('id', { count: 'exact', head: true }).eq('estado', 'por_aprobar')),
      datos(supabase.from('v_saldos').select('saldo').eq('activo', true)),
      datos(supabase.from('v_fondos').select('reservado')),
      datos(supabase.from('trabajadores').select('id').eq('activo', true).eq('es_prueba', false)),
      datos(supabase.from('trabajador_sueldos').select('trabajador_id,sueldo_mensual,vigente_desde').order('vigente_desde'))
    ])
    const venc = fac.filter(f => f.estado === 'vencida')
    if (venc.length) add({ id: 'fac-venc', nivel: venc.some(f => Number(f.dias_vencida) > 30) ? 'alta' : 'media', area: 'Finanzas', texto: `${venc.length} factura(s) vencida(s) por ${dinero(r2(venc.reduce((a, f) => a + Number(f.saldo), 0)))}`, detalle: lista(venc.map(f => `${f.numero} · ${f.cadena_nombre} (${f.dias_vencida} días)`)), ruta: '/finanzas/cobrar' })
    const dev = ch.filter(c => c.estado === 'devuelto' && String(c.actualizado || '').slice(0, 10) >= sumarDias(H, -60))
    if (dev.length) add({ id: 'ch-dev', nivel: 'alta', area: 'Finanzas', texto: `${dev.length} cheque(s) devuelto(s) en los últimos 60 días`, detalle: lista(dev.map(c => `N° ${c.numero} · ${c.emisor} · ${dinero(Number(c.valor))}`)) + '. Gestione el reemplazo.', ruta: '/finanzas/cheques' })
    const depositar = ch.filter(c => c.estado === 'recibido' && (!c.fecha_cobro || (c.fecha_cobro as string) <= H))
    if (depositar.length) add({ id: 'ch-dep', nivel: 'info', area: 'Finanzas', texto: `${depositar.length} cheque(s) listo(s) para depositar`, detalle: lista(depositar.map(c => `N° ${c.numero} · ${dinero(Number(c.valor))}`)), ruta: '/finanzas/cheques' })
    const cxpV = cxp.filter(c => (c.fecha_vencimiento as string) < H), cxp7 = cxp.filter(c => (c.fecha_vencimiento as string) >= H && (c.fecha_vencimiento as string) <= sumarDias(H, 7))
    if (cxpV.length) add({ id: 'cxp-venc', nivel: 'alta', area: 'Finanzas', texto: `${cxpV.length} pago(s) vencido(s) por ${dinero(r2(cxpV.reduce((a, c) => a + Number(c.saldo), 0)))}`, detalle: lista(cxpV.map(c => String(c.concepto))), ruta: '/finanzas/pagar' })
    if (cxp7.length) add({ id: 'cxp-7', nivel: 'media', area: 'Finanzas', texto: `${cxp7.length} pago(s) vencen en los próximos 7 días`, detalle: `Total ${dinero(r2(cxp7.reduce((a, c) => a + Number(c.saldo), 0)))}.`, ruta: '/finanzas/pagar' })
    if (pg) add({ id: 'pg-aprobar', nivel: esAdmin ? 'media' : 'info', area: 'Finanzas', texto: `${pg} pago(s) esperando aprobación de la administradora`, ruta: '/finanzas/pagar' })
    // Riesgo de liquidez: dinero libre frente a lo que vence en los próximos días
    const dias = pNum(par, 'dias_liquidez_minima', 30)
    const disponible = sal.reduce((a, s) => a + Number(s.saldo), 0)
    const sueldos = trab.reduce((a, t) => { const s = [...sue].reverse().find(x => x.trabajador_id === t.id); return a + (s ? Number(s.sueldo_mensual) : 0) }, 0)
    const vence = cxp.filter(c => (c.fecha_vencimiento as string) <= sumarDias(H, dias)).reduce((a, c) => a + Number(c.saldo), 0)
    const cobrosEsperados = fac.filter(f => f.estado !== 'vencida').reduce((a, f) => a + Number(f.saldo), 0)
    const necesidad = vence + (finMes(H.slice(0, 7)) <= sumarDias(H, dias) ? sueldos + pNum(par, 'remuneracion_propietaria', 0) : 0)
    if (sal.length && disponible < necesidad) add({ id: 'liquidez', nivel: disponible + cobrosEsperados < necesidad ? 'alta' : 'media', area: 'Finanzas', texto: `Riesgo de liquidez en los próximos ${dias} días`,
      detalle: `Disponible ${dinero(r2(disponible))} frente a ${dinero(r2(necesidad))} por pagar (proveedores, sueldos y remuneración). Por cobrar a tiempo: ${dinero(r2(cobrosEsperados))}. Los cheques no acreditados no cuentan.`, ruta: '/finanzas/flujo' })
    const reservado = fon.reduce((a, f) => a + Number(f.reservado), 0)
    if (sal.length && reservado > disponible + 0.01) add({ id: 'fondos', nivel: 'media', area: 'Finanzas', texto: 'Los fondos reservados superan el dinero disponible', detalle: `Reservado ${dinero(r2(reservado))}, disponible ${dinero(r2(disponible))}.`, ruta: '/finanzas/fondos' })
  })())

  if (puede('personal')) tareas.push((async () => {
    const mes = H.slice(0, 7)
    const [trab, jor, roles] = await Promise.all([
      datos(supabase.from('trabajadores').select('id,nombre,horas_mes_ref').eq('activo', true)),
      datos(supabase.from('v_jornadas').select('trabajador_id,minutos').gte('fecha', `${mes}-01`).lte('fecha', finMes(mes))),
      puede('finanzas') ? datos(supabase.from('roles_pago').select('trabajador_id,estado').eq('mes', `${sumarDias(`${mes}-01`, -1).slice(0, 7)}-01`)) : Promise.resolve([] as X[])
    ])
    for (const t of trab) {
      const h = jor.filter(j => j.trabajador_id === t.id).reduce((a, j) => a + Number(j.minutos), 0) / 60, ref = Number(t.horas_mes_ref)
      if (!ref) continue; const p = h / ref * 100
      if (p >= 75) add({ id: `horas-${t.id}`, nivel: p >= 100 ? 'alta' : p >= 90 ? 'media' : 'info', area: 'Personal', texto: `${t.nombre} lleva ${Math.round(p)} % de sus horas del mes`, detalle: `${r2(h)} de ${ref} horas planificadas. Las horas trabajadas siempre se registran.`, ruta: '/personal/asistencia' })
    }
    if (puede('finanzas') && H.slice(8) >= '05') {
      const sin = trab.filter(t => !roles.some(r => r.trabajador_id === t.id && r.estado !== 'borrador'))
      if (sin.length) add({ id: 'roles', nivel: 'media', area: 'Personal', texto: `Faltan roles de pago aprobados del mes anterior`, detalle: lista(sin.map(t => String(t.nombre))), ruta: '/personal/roles' })
      if (H.slice(8) >= '10' && H.slice(8) <= '15') add({ id: 'iess', nivel: 'media', area: 'Personal', texto: 'La planilla del IESS vence el 15 de este mes', ruta: '/personal/obligaciones' })
    }
  })())

  if (puede('calidad')) tareas.push((async () => {
    const dias = pNum(par, 'dias_alerta_documentos', 60)
    const [docs, acc, nc] = await Promise.all([
      datos(supabase.from('documentos_sanitarios').select('nombre,vencimiento').eq('activo', true).not('vencimiento', 'is', null).lte('vencimiento', sumarDias(H, dias))),
      datos(supabase.from('acciones_correctivas').select('descripcion,fecha_limite').neq('estado', 'cerrada')),
      cuenta(supabase.from('controles_calidad').select('id', { count: 'exact', head: true }).eq('resultado', 'no_conforme').gte('fecha', sumarDias(H, -30)))
    ])
    const vencidos = docs.filter(d => (d.vencimiento as string) < H)
    if (vencidos.length) add({ id: 'doc-venc', nivel: 'alta', area: 'Calidad', texto: `${vencidos.length} documento(s) sanitario(s) vencido(s)`, detalle: lista(vencidos.map(d => String(d.nombre))), ruta: '/calidad/documentos' })
    const pronto = docs.filter(d => (d.vencimiento as string) >= H)
    if (pronto.length) add({ id: 'doc-pronto', nivel: 'media', area: 'Calidad', texto: `${pronto.length} documento(s) por renovar en ${dias} días`, detalle: lista(pronto.map(d => `${d.nombre} (${fecha(d.vencimiento as string)})`)), ruta: '/calidad/documentos' })
    const accV = acc.filter(a => a.fecha_limite && (a.fecha_limite as string) < H)
    if (accV.length) add({ id: 'acc-venc', nivel: 'media', area: 'Calidad', texto: `${accV.length} acción(es) correctiva(s) con plazo vencido`, detalle: lista(accV.map(a => String(a.descripcion))), ruta: '/calidad/acciones' })
    else if (acc.length) add({ id: 'acc', nivel: 'info', area: 'Calidad', texto: `${acc.length} acción(es) correctiva(s) abierta(s)`, ruta: '/calidad/acciones' })
    if (nc) add({ id: 'nc-ctrl', nivel: 'info', area: 'Calidad', texto: `${nc} control(es) no conforme(s) en los últimos 30 días`, ruta: '/calidad/controles' })
  })())

  if (puede('maquinaria')) tareas.push((async () => {
    const [maqs, mants] = await Promise.all([datos<Maquina>(supabase.from('maquinas').select('*').neq('estado', 'baja')), datos(supabase.from('mantenimientos').select('*'))])
    const prox = maqs.map(m => ({ m, p: proximoMant(m, mants as Parameters<typeof proximoMant>[1]) })).filter(x => x.p && x.p.fecha <= sumarDias(H, 7))
    const atras = prox.filter(x => x.p!.fecha < H)
    if (atras.length) add({ id: 'mant-atras', nivel: 'alta', area: 'Maquinaria', texto: `${atras.length} mantenimiento(s) atrasado(s)`, detalle: lista(atras.map(x => `${x.m.nombre} (${fecha(x.p!.fecha)})`)), ruta: '/produccion/maquinaria' })
    const sem = prox.filter(x => x.p!.fecha >= H)
    if (sem.length) add({ id: 'mant-sem', nivel: 'info', area: 'Maquinaria', texto: `${sem.length} mantenimiento(s) esta semana`, detalle: lista(sem.map(x => `${x.m.nombre} (${fecha(x.p!.fecha)})`)), ruta: '/produccion/maquinaria' })
  })())

  if (esAdmin) tareas.push((async () => {
    const n = await cuenta(supabase.from('perfiles').select('id', { count: 'exact', head: true }).eq('rol', 'sin_rol'))
    if (n) add({ id: 'usuarios', nivel: 'info', area: 'Configuración', texto: `${n} usuario(s) esperando que les asignes un rol`, ruta: '/config/usuarios' })
  })())

  await Promise.all(tareas)
  const orden: Record<Nivel, number> = { alta: 0, media: 1, info: 2 }
  return A.sort((a, b) => orden[a.nivel] - orden[b.nivel] || a.area.localeCompare(b.area))
}
