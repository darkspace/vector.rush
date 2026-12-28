import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const STANDALONE_EDITION = fileURLToPath(new URL('./src/client/editionStandalone.ts', import.meta.url));

export default defineConfig(({ mode }) => ({
	root: 'src',
	base: './',
	publicDir: false,
	resolve: {
		// `--mode standalone` builds the game without a server by swapping this one module
		alias: mode === 'standalone' ? [{ find: /^.*\/edition\.js$/, replacement: STANDALONE_EDITION }] : []
	},
	build: {
		outDir: mode === 'standalone' ? '../public-standalone' : '../public',
		emptyOutDir: true,
		assetsDir: 'js',
		target: 'es2022',
		sourcemap: false,
		chunkSizeWarningLimit: 900,
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{
							name: 'three',
							test: /node_modules[\\/]three[\\/]/
						}
					]
				}
			}
		}
	}
}));
