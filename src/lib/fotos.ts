import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** Reduce la foto a máx. 900 px y la convierte a WebP (≈100 KB) para cuidar el espacio gratuito. */
export async function comprimir(file: File, max = 900): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/webp', 0.82))
  if (!blob) throw new Error('No se pudo procesar la foto.')
  return blob
}

/** URLs temporales (1 hora) para mostrar fotos del bucket privado "catalogo". */
export function useFotos(paths: (string | null | undefined)[]) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const clave = paths.filter(Boolean).sort().join('|')
  useEffect(() => {
    const lista = clave ? clave.split('|') : []
    if (!lista.length) return
    supabase.storage.from('catalogo').createSignedUrls(lista, 3600).then(({ data }) => {
      const m: Record<string, string> = {}
      for (const d of data || []) if (d.path && d.signedUrl) m[d.path] = d.signedUrl
      setUrls(u => ({ ...u, ...m }))
    })
  }, [clave])
  return urls
}
