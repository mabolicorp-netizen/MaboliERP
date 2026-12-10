import { useCallback, useEffect, useState } from 'react'
import { supabase, errorTexto } from '../lib/supabase'
import { useAuth, type Perfil } from '../lib/auth'
import { Aviso, Modal } from '../components/ui'

type Rol = { id: string; nombre: string; sistema: boolean }
type Modulo = { id: string; nombre: string; fase: number }
type Perm = { leer: boolean; escribir: boolean }

const nivel = (p?: Perm) => (!p ? 'rol' : p.escribir ? 'escribir' : p.leer ? 'leer' : 'ninguno')

export default function Usuarios() {
  const { esAdmin, perfil: yo, recargar } = useAuth()
  const [usuarios, setUsuarios] = useState<Perfil[]>([])
  const [roles, setRoles] = useState<Rol[]>([])
  const [modulos, setModulos] = useState<Modulo[]>([])
  const [matriz, setMatriz] = useState<Record<string, Perm>>({})
  const [rolSel, setRolSel] = useState('comercial')
  const [indiv, setIndiv] = useState<Perfil | null>(null)
  const [msg, setMsg] = useState('')

  const cargar = useCallback(async () => {
    const [u, r, m, rp] = await Promise.all([
      supabase.from('perfiles').select('id,nombre,email,rol,activo').order('nombre'),
      supabase.from('roles').select('id,nombre,sistema').order('nombre'),
      supabase.from('modulos').select('*').order('fase'),
      supabase.from('rol_permisos').select('*')
    ])
    const e = u.error || r.error || m.error || rp.error
    if (e) { setMsg(errorTexto(e)); return }
    setUsuarios(u.data as Perfil[]); setRoles(r.data as Rol[]); setModulos(m.data as Modulo[])
    setMatriz(Object.fromEntries((rp.data || []).map(x => [`${x.rol}|${x.modulo}`, { leer: x.leer, escribir: x.escribir }])))
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function cambiarUsuario(u: Perfil, cambio: Partial<Perfil>) {
    if (u.id === yo?.id && (cambio.rol && cambio.rol !== 'admin' || cambio.activo === false)) { setMsg('No puedes quitarte a ti misma el acceso de administradora.'); return }
    const { error } = await supabase.from('perfiles').update(cambio).eq('id', u.id)
    if (error) setMsg(errorTexto(error)); else { setMsg(''); cargar() }
  }
  async function cambiarPermiso(modulo: string, valor: string) {
    const p = { leer: valor !== 'ninguno', escribir: valor === 'escribir' }
    const { error } = await supabase.from('rol_permisos').upsert({ rol: rolSel, modulo, ...p })
    if (error) setMsg(errorTexto(error)); else { setMatriz(m => ({ ...m, [`${rolSel}|${modulo}`]: p })); recargar() }
  }
  async function nuevoRol() {
    const nombre = (document.getElementById('nuevo-rol') as HTMLInputElement).value.trim()
    if (!nombre) return
    const id = nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    const { error } = await supabase.from('roles').insert({ id, nombre })
    if (error) setMsg(errorTexto(error)); else { setRolSel(id); cargar() }
  }

  if (!esAdmin) return <div className="tarjeta"><h1>Usuarios y permisos</h1><p>Sólo la administradora general administra usuarios.</p></div>
  const pendientes = usuarios.filter(u => u.rol === 'sin_rol')

  return (
    <>
      <div className="encabezado"><h1>Usuarios y permisos</h1></div>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      {pendientes.length > 0 && <Aviso>Hay {pendientes.length} cuenta(s) esperando que les asignes un rol.</Aviso>}
      <div className="tarjeta texto"><p className="nota">Cada persona crea su cuenta desde la pantalla de inicio con su correo. Luego aparece aquí y tú le asignas el rol. Los permisos se aplican en la base de datos, no sólo en la pantalla.</p></div>
      <div className="tarjeta tabla-env">
        <table className="tabla apilable"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th></th></tr></thead><tbody>
          {usuarios.map(u => <tr key={u.id} className={u.activo ? '' : 'apagado'}>
            <td data-l="Nombre"><b>{u.nombre}</b></td><td data-l="Correo">{u.email}</td>
            <td data-l="Rol"><select value={u.rol} onChange={e => cambiarUsuario(u, { rol: e.target.value })} aria-label={`Rol de ${u.nombre}`}>{roles.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}</select></td>
            <td data-l="Estado"><button className="btn-claro chico" onClick={() => cambiarUsuario(u, { activo: !u.activo })}>{u.activo ? 'Activo' : 'Desactivado'}</button></td>
            <td><button className="btn-claro chico" onClick={() => setIndiv(u)}>Permisos individuales</button></td>
          </tr>)}
        </tbody></table>
      </div>

      <div className="tarjeta">
        <div className="encabezado"><h2>Permisos por rol</h2>
          <div className="fila">
            <select value={rolSel} onChange={e => setRolSel(e.target.value)} aria-label="Rol">{roles.filter(r => r.id !== 'admin' && r.id !== 'sin_rol').map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}</select>
            <input id="nuevo-rol" placeholder="Nuevo rol" aria-label="Nombre del nuevo rol" /><button className="btn-claro" onClick={nuevoRol}>Crear rol</button>
          </div>
        </div>
        <div className="tabla-env"><table className="tabla"><thead><tr><th>Módulo</th><th>Fase</th><th>Acceso</th></tr></thead><tbody>
          {modulos.map(m => {
            const p = matriz[`${rolSel}|${m.id}`]
            return <tr key={m.id}><td>{m.nombre}</td><td>{m.fase}</td><td>
              <select value={p ? nivel(p) : 'ninguno'} onChange={e => cambiarPermiso(m.id, e.target.value)} aria-label={`Acceso a ${m.nombre}`}>
                <option value="ninguno">Sin acceso</option><option value="leer">Ver</option><option value="escribir">Ver y editar</option>
              </select></td></tr>
          })}
        </tbody></table></div>
      </div>

      <Modal titulo={indiv ? `Permisos de ${indiv.nombre}` : ''} abierto={!!indiv} cerrar={() => setIndiv(null)}>
        {indiv && <Individuales u={indiv} modulos={modulos} />}
      </Modal>
    </>
  )
}

function Individuales({ u, modulos }: { u: Perfil; modulos: Modulo[] }) {
  const [p, setP] = useState<Record<string, Perm>>({})
  const [msg, setMsg] = useState('')
  useEffect(() => {
    supabase.from('usuario_permisos').select('*').eq('usuario', u.id).then(({ data }) =>
      setP(Object.fromEntries((data || []).map(x => [x.modulo, { leer: x.leer, escribir: x.escribir }]))))
  }, [u.id])
  async function cambiar(modulo: string, v: string) {
    const r = v === 'rol'
      ? await supabase.from('usuario_permisos').delete().eq('usuario', u.id).eq('modulo', modulo)
      : await supabase.from('usuario_permisos').upsert({ usuario: u.id, modulo, leer: v !== 'ninguno', escribir: v === 'escribir' })
    if (r.error) { setMsg(errorTexto(r.error)); return }
    setP(x => { const n = { ...x }; if (v === 'rol') delete n[modulo]; else n[modulo] = { leer: v !== 'ninguno', escribir: v === 'escribir' }; return n })
  }
  return (
    <>
      <p className="nota">"Según su rol" usa los permisos del rol. Las otras opciones mandan sobre el rol sólo para esta persona.</p>
      {msg && <Aviso tipo="error">{msg}</Aviso>}
      <table className="tabla"><tbody>{modulos.map(m => <tr key={m.id}><td>{m.nombre}</td><td>
        <select value={nivel(p[m.id])} onChange={e => cambiar(m.id, e.target.value)} aria-label={m.nombre}>
          <option value="rol">Según su rol</option><option value="ninguno">Sin acceso</option><option value="leer">Ver</option><option value="escribir">Ver y editar</option>
        </select></td></tr>)}</tbody></table>
    </>
  )
}
