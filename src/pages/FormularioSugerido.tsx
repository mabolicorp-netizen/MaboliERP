import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, errorTexto, fecha, hoy } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFotos } from '../lib/fotos'
import { sumarDias } from './Materiales'
import { Aviso } from '../components/ui'

// Formulario de sugerido para el celular: como un formulario de Google, pero con fotos.
// Paso 1: sucursal · Paso 2: cantidades por producto · Paso 3: revisar y enviar (crea el pedido).
type Suc = { id: string; nombre: string; cadena_id: string; cadena_nombre: string; ciudad: string | null }
type Prod = { id: string; nombre_comercial: string; codigo_interno: string; gramaje_g: number | null; foto_path: string | null; categoria: string; sabor: string; color: string | null }

const ORDEN_CAT = ['Merengues', 'Galletas', 'Packs']
const ordenCat = (c: string) => { const i = ORDEN_CAT.indexOf(c); return i < 0 ? 9 : i }
const corto = (p: Prod) => { const t = p.nombre_comercial.replace(/^(Merengue|Galleta)s? de /i, '').replace(/\s+\d+(\.\d+)?\s*g$/i, ''); return t.charAt(0).toUpperCase() + t.slice(1) }

export default function FormularioSugerido() {
  const { puede } = useAuth()
  const [paso, setPaso] = useState(1)
  const [sucs, setSucs] = useState<Suc[]>([])
  const [prods, setProds] = useState<Prod[]>([])
  const [buscar, setBuscar] = useState('')
  const [suc, setSuc] = useState<Suc | null>(null)
  const [cant, setCant] = useState<Record<string, number>>({})
  const [anterior, setAnterior] = useState<Record<string, number>>({})
  const [ultimaFecha, setUltimaFecha] = useState<string | null>(null)
  const [obs, setObs] = useState('')
  const [novedades, setNovedades] = useState('')
  const [fPedido, setFPedido] = useState(hoy())
  const [fEntrega, setFEntrega] = useState(sumarDias(hoy(), 1))
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')
  const [hecho, setHecho] = useState<{ numero: string; texto: string } | null>(null)

  useEffect(() => {
    Promise.all([
      supabase.from('v_sucursales').select('id,nombre,cadena_id,ciudad,cadena_nombre').eq('activo', true).eq('es_prueba', false).order('nombre'),
      supabase.from('productos').select('id,nombre_comercial,codigo_interno,gramaje_g,foto_path,categorias(nombre),sabores(nombre,color)').eq('estado', 'activo').eq('es_prueba', false)
    ]).then(([s, p]) => {
      if (s.error || p.error) setError(errorTexto(s.error || p.error!))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setSucs(((s.data || []) as any[]).map(x => ({ id: x.id, nombre: x.nombre, cadena_id: x.cadena_id, ciudad: x.ciudad, cadena_nombre: x.cadena_nombre || '' })))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lista = ((p.data || []) as any[]).map(x => ({ id: x.id, nombre_comercial: x.nombre_comercial, codigo_interno: x.codigo_interno, gramaje_g: x.gramaje_g == null ? null : Number(x.gramaje_g), foto_path: x.foto_path,
        categoria: x.categorias?.nombre || (/^merengue/i.test(x.nombre_comercial) ? 'Merengues' : /^galleta/i.test(x.nombre_comercial) ? 'Galletas' : 'Otros'), sabor: x.sabores?.nombre || '', color: x.sabores?.color || null }))
      lista.sort((a, b) => ordenCat(a.categoria) - ordenCat(b.categoria) || (a.gramaje_g ?? 999) - (b.gramaje_g ?? 999) || a.sabor.localeCompare(b.sabor))
      setProds(lista)
    })
  }, [])
  const fotos = useFotos(prods.map(p => p.foto_path))

  // Al elegir sucursal: trae su último pedido como referencia
  useEffect(() => {
    if (!suc) return
    setAnterior({}); setUltimaFecha(null)
    supabase.from('pedidos').select('fecha_pedido,pedido_items(producto_id,cantidad)').eq('sucursal_id', suc.id).neq('estado', 'cancelado').order('fecha_pedido', { ascending: false }).limit(1)
      .then(({ data }) => {
        const u = (data || [])[0] as { fecha_pedido: string; pedido_items: { producto_id: string; cantidad: number }[] } | undefined
        if (!u) return
        setUltimaFecha(u.fecha_pedido)
        const m: Record<string, number> = {}
        for (const i of u.pedido_items || []) m[i.producto_id] = (m[i.producto_id] || 0) + Number(i.cantidad)
        setAnterior(m)
      })
  }, [suc])

  const cadenas = useMemo(() => {
    const q = buscar.trim().toLowerCase()
    const g: Record<string, Suc[]> = {}
    for (const s of sucs) if (!q || `${s.nombre} ${s.cadena_nombre} ${s.ciudad || ''}`.toLowerCase().includes(q)) (g[s.cadena_nombre] ||= []).push(s)
    return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0]))
  }, [sucs, buscar])
  const grupos = useMemo(() => {
    const g: [string, Prod[]][] = []
    for (const p of prods) { const k = p.categoria; const last = g[g.length - 1]; if (last && last[0] === k) last[1].push(p); else g.push([k, [p]]) }
    return g
  }, [prods])
  const elegidos = prods.filter(p => (cant[p.id] || 0) > 0)
  const total = elegidos.reduce((s, p) => s + cant[p.id], 0)
  const poner = (id: string, v: number) => setCant(c => ({ ...c, [id]: Math.max(0, Math.min(9999, Math.round(v) || 0)) }))

  const resumen = () => [`*Pedido Maboli* · ${suc?.cadena_nombre} · ${suc?.nombre}`, `Fecha: ${fecha(fPedido)} · Entrega: ${fecha(fEntrega)}`, '',
    ...elegidos.map(p => `• ${p.nombre_comercial}: ${cant[p.id]}`), '', `Total: ${total} unidades`, obs ? `Observación: ${obs}` : '', novedades ? `Novedades: ${novedades}` : ''].filter((l, i, a) => l || a[i - 1]).join('\n')

  async function enviar() {
    if (!suc || !elegidos.length) return
    setEnviando(true); setError('')
    const [{ data: iv }, { data: pc }] = await Promise.all([
      supabase.from('parametros').select('valor').eq('clave', 'iva_porcentaje').maybeSingle(),
      supabase.from('producto_cliente').select('producto_id,sucursal_id,codigo_comercial,precio,vigente_desde').eq('cadena_id', suc.cadena_id).eq('activo', true).order('vigente_desde', { ascending: false })
    ])
    const precio = (pid: string) => (pc || []).find(x => x.producto_id === pid && x.sucursal_id === suc.id) || (pc || []).find(x => x.producto_id === pid && !x.sucursal_id)
    const numero = `SUG-${fPedido.replace(/-/g, '').slice(2)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
    const notas = [obs && `Observación: ${obs}`, novedades && `Novedades: ${novedades}`].filter(Boolean).join(' · ')
    const { error } = await supabase.rpc('pedido_guardar', { p: {
      numero, origen: 'sugerido', cadena_id: suc.cadena_id, sucursal_id: suc.id, fecha_pedido: fPedido, fecha_entrega: fEntrega, iva_pct: Number(iv?.valor ?? 15),
      observaciones: notas ? `Formulario de sugerido · ${notas}` : 'Formulario de sugerido', es_prueba: false,
      items: elegidos.map(p => ({ producto_id: p.id, codigo_comercial: precio(p.id)?.codigo_comercial || null, cantidad: cant[p.id], precio_unitario: Number(precio(p.id)?.precio || 0), descuento_pct: 0 }))
    } })
    setEnviando(false)
    if (error) { setError(!navigator.onLine ? 'No hay internet. Tus cantidades siguen aquí: vuelve a tocar "Enviar" cuando tengas señal.' : errorTexto(error)); return }
    setHecho({ numero, texto: resumen() }); window.scrollTo(0, 0)
  }
  function compartir() {
    if (!hecho) return
    if (navigator.share) navigator.share({ text: hecho.texto }).catch(() => {})
    else window.open(`https://wa.me/?text=${encodeURIComponent(hecho.texto)}`, '_blank')
  }
  function otro() { setHecho(null); setSuc(null); setCant({}); setObs(''); setNovedades(''); setPaso(1); setFPedido(hoy()); setFEntrega(sumarDias(hoy(), 1)) }

  if (!puede('pedidos', true)) return <Aviso tipo="error">Tu usuario no tiene permiso para crear pedidos.</Aviso>

  if (hecho) return (
    <div className="form-g">
      <div className="fg-cabecera"><h1>Pedido enviado</h1><p>Quedó guardado como <b>{hecho.numero}</b> en Pedidos y ya entra al plan de producción.</p></div>
      <section className="fg-tarjeta"><pre className="fg-resumen">{hecho.texto}</pre></section>
      <div className="fg-botones">
        <button className="btn-claro" onClick={compartir}>Compartir por WhatsApp</button>
        <button className="btn" onClick={otro}>Llenar otro</button>
      </div>
      <p className="nota" style={{ textAlign: 'center' }}><Link to="/pedidos">Ver en Pedidos</Link></p>
    </div>
  )

  return (
    <div className="form-g">
      <div className="fg-cabecera">
        <h1>Pedido sugerido</h1>
        <p>{paso === 1 ? 'Elige la sucursal.' : paso === 2 ? `${suc?.cadena_nombre} · ${suc?.nombre}` : 'Revisa y envía.'}</p>
        <div className="fg-pasos" aria-label={`Paso ${paso} de 3`}>{[1, 2, 3].map(n => <i key={n} className={n <= paso ? 'on' : ''} />)}</div>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}

      {paso === 1 && <>
        <section className="fg-tarjeta">
          <label className="fg-pregunta">Fecha del pedido</label>
          <input type="date" value={fPedido} max={hoy()} onChange={e => { setFPedido(e.target.value); if (fEntrega < e.target.value) setFEntrega(e.target.value) }} />
        </section>
        <section className="fg-tarjeta">
          <label className="fg-pregunta">¿Para qué sucursal? <span className="req">*</span></label>
          <input placeholder="Buscar sucursal…" value={buscar} onChange={e => setBuscar(e.target.value)} />
          {cadenas.map(([c, ss]) => <div key={c} className="fg-grupo"><small>{c}</small>
            {ss.map(s => <button key={s.id} className={`fg-opcion ${suc?.id === s.id ? 'sel' : ''}`} onClick={() => { setSuc(s); setPaso(2); window.scrollTo(0, 0) }}>
              <i className="fg-radio" /><span>{s.nombre}{s.ciudad ? <small> · {s.ciudad}</small> : null}</span></button>)}
          </div>)}
          {!cadenas.length && <p className="nota">No hay sucursales que coincidan.</p>}
        </section>
      </>}

      {paso === 2 && <>
        {ultimaFecha && <p className="nota fg-nota">Debajo de cada producto ves lo que pediste la última vez ({fecha(ultimaFecha)}).</p>}
        {grupos.map(([g, ps]) => <section key={g} className="fg-tarjeta">
          <h2 className="fg-seccion">{g}</h2>
          <div className="fg-productos">
            {ps.map(p => { const n = cant[p.id] || 0; return <div key={p.id} className={`fg-prod ${n ? 'con' : ''}`}>
              <div className="fg-foto" style={{ background: p.color || '#EEE' }}>{p.foto_path && fotos[p.foto_path] ? <img src={fotos[p.foto_path]} alt="" /> : <b>{corto(p).slice(0, 2).toUpperCase()}</b>}
                {p.gramaje_g ? <em>{p.gramaje_g} g</em> : null}</div>
              <div className="fg-nombre"><b>{corto(p)}</b><small>{g === 'Packs' ? p.nombre_comercial : `${g.replace(/s$/, '')} ${p.gramaje_g ?? ''} g`}</small>
                {anterior[p.id] ? <small className="fg-ant">Última vez: {anterior[p.id]}</small> : null}</div>
              <div className="fg-contador">
                <button onClick={() => poner(p.id, n - 1)} disabled={!n} aria-label={`Quitar ${p.nombre_comercial}`}>−</button>
                <input type="number" inputMode="numeric" min="0" value={n || ''} placeholder="0" onChange={e => poner(p.id, Number(e.target.value))} aria-label={`Cantidad de ${p.nombre_comercial}`} />
                <button onClick={() => poner(p.id, n + 1)} aria-label={`Agregar ${p.nombre_comercial}`}>+</button>
              </div>
            </div> })}
          </div>
        </section>)}
        <section className="fg-tarjeta"><label className="fg-pregunta">Observación</label><textarea value={obs} onChange={e => setObs(e.target.value)} placeholder="Tu respuesta" /></section>
        <section className="fg-tarjeta"><label className="fg-pregunta">Novedades</label><textarea value={novedades} onChange={e => setNovedades(e.target.value)} placeholder="Ej.: percha desordenada, producto golpeado…" /></section>
        <div className="fg-barra">
          <button className="btn-claro" onClick={() => { setPaso(1); window.scrollTo(0, 0) }}>Atrás</button>
          <span><b>{total}</b> unidades</span>
          <button className="btn" disabled={!total} onClick={() => { setPaso(3); window.scrollTo(0, 0) }}>Siguiente</button>
        </div>
      </>}

      {paso === 3 && suc && <>
        <section className="fg-tarjeta">
          <h2 className="fg-seccion">{suc.cadena_nombre} · {suc.nombre}</h2>
          <ul className="fg-lista">{elegidos.map(p => <li key={p.id}><span>{p.nombre_comercial}</span><b>{cant[p.id]}</b></li>)}
            <li className="tot"><span>Total</span><b>{total} unidades</b></li></ul>
          {obs && <p><b>Observación:</b> {obs}</p>}
          {novedades && <p><b>Novedades:</b> {novedades}</p>}
        </section>
        <section className="fg-tarjeta">
          <label className="fg-pregunta">Fecha de entrega</label>
          <input type="date" value={fEntrega} min={fPedido} onChange={e => setFEntrega(e.target.value)} />
        </section>
        <div className="fg-barra">
          <button className="btn-claro" onClick={() => { setPaso(2); window.scrollTo(0, 0) }}>Atrás</button>
          <span />
          <button className="btn" disabled={enviando} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar'}</button>
        </div>
      </>}
    </div>
  )
}
