import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Maboli ERP',
        short_name: 'Maboli',
        description: 'Sistema de gestión de Maboli',
        lang: 'es-EC',
        theme_color: '#5B3A29',
        background_color: '#FBF6EE',
        display: 'standalone',
        start_url: '/',
        // Accesos directos al mantener presionado el ícono en el celular
        shortcuts: [
          { name: 'Visitas y sugeridos', short_name: 'Visitas', url: '/visitas', icons: [{ src: 'icon-192.png', sizes: '192x192' }] },
          { name: 'Sugeridos de pedido', short_name: 'Sugeridos', url: '/sugeridos/formulario', icons: [{ src: 'icon-192.png', sizes: '192x192' }] },
          { name: 'Pedidos', short_name: 'Pedidos', url: '/pedidos', icons: [{ src: 'icon-192.png', sizes: '192x192' }] }
        ],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        // La página principal se pide siempre a internet (así nunca queda una versión vieja);
        // sin señal se usa la última copia guardada.
        navigateFallback: null,
        globIgnores: ['**/index.html'],
        // Para trabajar sin internet se guarda una copia SÓLO de datos operativos (producción, personal, visitas).
        // Nada de finanzas, precios, facturas ni cheques se guarda en el equipo.
        runtimeCaching: [{
          urlPattern: ({ request }) => request.mode === 'navigate',
          handler: 'NetworkFirst',
          options: { cacheName: 'maboli-pagina', networkTimeoutSeconds: 5, plugins: [{ cacheKeyWillBeUsed: async () => '/index.html' }] }
        }, {
          urlPattern: ({ url, request }) => request.method === 'GET' && url.hostname.endsWith('.supabase.co') &&
            /^\/rest\/v1\/(productos|sabores|categorias|recetas|receta_versiones|receta_ingredientes|producto_empaques|materiales|produccion_ordenes|produccion_registros|registro_maquinas|maquinas|trabajadores|horarios|marcaciones|v_jornadas|v_sucursales|sucursales|cadenas|visitas|visita_items|visita_fotos|percha_capacidad|parametros|feriados|perfiles|rol_permisos|usuario_permisos)$/.test(url.pathname),
          handler: 'NetworkFirst',
          options: { cacheName: 'maboli-datos', networkTimeoutSeconds: 6, expiration: { maxEntries: 400, maxAgeSeconds: 7 * 24 * 3600 }, cacheableResponse: { statuses: [200] } }
        }]
      }
    })
  ]
})
