import { useEffect, useRef, type ReactNode } from 'react'

export function Modal({ titulo, abierto, cerrar, children, ancho = 640 }:
  { titulo: string; abierto: boolean; cerrar: () => void; children: ReactNode; ancho?: number }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (abierto && !d.open) d.showModal()
    if (!abierto && d.open) d.close()
  }, [abierto])
  return (
    <dialog ref={ref} className="modal" style={{ width: `min(${ancho}px, 96vw)` }} onClose={cerrar}>
      <header><h2>{titulo}</h2><button className="x" onClick={cerrar} aria-label="Cerrar">×</button></header>
      <div className="modal-body">{abierto && children}</div>
    </dialog>
  )
}

export function Campo({ label, children, ayuda }: { label: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="campo">
      <span>{label}</span>
      {children}
      {ayuda && <small>{ayuda}</small>}
    </label>
  )
}

export function Vacio({ children }: { children: ReactNode }) {
  return <div className="vacio">{children}</div>
}

export function Aviso({ tipo = 'info', children }: { tipo?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  return <div className={`aviso ${tipo}`} role={tipo === 'error' ? 'alert' : 'status'}>{children}</div>
}

/** Convierte "" en null y números de texto en number para guardar en la base */
export const num = (v: FormDataEntryValue | null) => (v === null || v === '' ? null : Number(v))
export const txt = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === '' ? null : String(v).trim())
