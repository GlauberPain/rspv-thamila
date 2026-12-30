import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { galleryManifestPlugin } from './vite-plugin-gallery.ts'

const configDir = path.dirname(fileURLToPath(import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
	const env = loadEnv(mode, configDir, '')
	const useExternalMedia = Boolean((env.VITE_MEDIA_BASE_URL ?? '').trim())
	const skipPublicCopy = command === 'build' && useExternalMedia

	return {
		plugins: [
			tailwindcss(),
			react(),
			galleryManifestPlugin({
				useExternalMedia,
				copyNonMediaPublicFiles: skipPublicCopy,
			}),
		],
		// Caminhos relativos no build de produção para funcionar corretamente
		// ao publicar em um subdiretório (ex.: GitHub Pages de projeto).
		base: command === 'build' ? './' : '/',
		// Quando usamos Cloudflare R2 em produção, não copiamos public/img/ (1,61 GB) para dist/.
		build: {
			copyPublicDir: !skipPublicCopy,
		},
		server: {
			proxy: {
				'/api': {
					target: 'http://localhost:3001',
					changeOrigin: true,
				},
			},
		},
	}
})
