export default function Respaldos() {
  return (
    <div className="tarjeta texto">
      <h1>Copias de seguridad</h1>
      <p>Cada noche, a las 2:00 (hora de Ecuador), una tarea automática de GitHub copia toda la base de datos y la guarda 30 días en el repositorio privado de Maboli, en la pestaña <b>Actions</b>. Esa misma tarea mantiene activa la base de datos gratuita.</p>
      <h2>Para recuperar datos</h2>
      <ol>
        <li>En GitHub, abre <b>Actions → Respaldo diario</b> y elige el día.</li>
        <li>Descarga el archivo <code>respaldo-AAAA-MM-DD</code>.</li>
        <li>Pide ayuda para restaurarlo: se carga en un proyecto nuevo de Supabase para no pisar los datos actuales.</li>
      </ol>
      <p>Las fotos del catálogo no entran en este respaldo; guarda también los originales en una carpeta propia.</p>
    </div>
  )
}
