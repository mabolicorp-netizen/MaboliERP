import { useState, type FormEvent } from 'react'
import { supabase, errorTexto } from '../lib/supabase'
import { Aviso, Campo } from '../components/ui'

export default function Login() {
  const [modo, setModo] = useState<'entrar' | 'crear' | 'olvido'>('entrar')
  const [msg, setMsg] = useState<{ t: 'error' | 'ok'; m: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email')).trim(), clave = String(f.get('clave') || '')
    setOcupado(true); setMsg(null)
    try {
      if (modo === 'entrar') {
        const { error } = await supabase.auth.signInWithPassword({ email, password: clave })
        if (error) throw error
      } else if (modo === 'crear') {
        if (clave.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.')
        const { error } = await supabase.auth.signUp({ email, password: clave, options: { emailRedirectTo: location.origin, data: { nombre: String(f.get('nombre')).trim() } } })
        if (error) throw error
        setMsg({ t: 'ok', m: 'Cuenta creada. Revisa tu correo para confirmarla; luego la administradora te asigna un rol.' })
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
        if (error) throw error
        setMsg({ t: 'ok', m: 'Te enviamos un correo para cambiar la contraseña.' })
      }
    } catch (err) { setMsg({ t: 'error', m: errorTexto(err) }) }
    setOcupado(false)
  }

  return (
    <div className="centro login">
      <form className="tarjeta" onSubmit={enviar} style={{ width: 'min(400px, 92vw)' }}>
        <div className="marca grande"><img src="/favicon.svg" alt="" /> <b>Maboli</b> <span>ERP</span></div>
        <h1>{modo === 'entrar' ? 'Iniciar sesión' : modo === 'crear' ? 'Crear cuenta' : 'Recuperar contraseña'}</h1>
        {modo === 'crear' && <Campo label="Nombre"><input name="nombre" required autoComplete="name" /></Campo>}
        <Campo label="Correo"><input name="email" type="email" required autoComplete="email" /></Campo>
        {modo !== 'olvido' && <Campo label="Contraseña"><input name="clave" type="password" required autoComplete={modo === 'crear' ? 'new-password' : 'current-password'} /></Campo>}
        {msg && <Aviso tipo={msg.t}>{msg.m}</Aviso>}
        <button className="btn ancho" disabled={ocupado}>{ocupado ? 'Un momento…' : modo === 'entrar' ? 'Entrar' : modo === 'crear' ? 'Crear cuenta' : 'Enviar correo'}</button>
        <div className="enlaces">
          {modo !== 'entrar' && <button type="button" className="link" onClick={() => setModo('entrar')}>Ya tengo cuenta</button>}
          {modo !== 'crear' && <button type="button" className="link" onClick={() => setModo('crear')}>Crear cuenta</button>}
          {modo !== 'olvido' && <button type="button" className="link" onClick={() => setModo('olvido')}>Olvidé mi contraseña</button>}
        </div>
      </form>
    </div>
  )
}
