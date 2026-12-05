import {readFileSync} from 'node:fs';
import {defineConfig, type Plugin} from 'vite';

// `vite build --mode pages` (npm run build:pages) makes the GitHub Pages build in dist-pages/:
// readable, unminified code, with the images as separate files instead of data URIs.
function imagesAsFiles(): Plugin {
    return {
        name: 'images-as-files',
        enforce: 'pre',
        async resolveId(source, importer) {
            if (!/\.(webp|png)\?inline$/.test(source)) return null;
            return this.resolve(source.replace(/\?inline$/, '?url'), importer, {skipSelf: true});
        },
    };
}

// `vite build --mode artifact` (npm run build:artifact) makes the shared-artifact build in dist-artifact/.
// Each image stays a data URI, but they move out of the game script into a few classic scripts
// (images-1.js, ...) that fill globalThis.__GW_IMG before the game module runs. One file holding
// hundreds of data URIs can't be reviewed for sharing outside the organization.
const IMAGES_PER_FILE = 150;
function imagesInScripts(): Plugin {
    const ids = new Map<string, number>();
    return {
        name: 'images-in-scripts',
        enforce: 'pre',
        async resolveId(source, importer) {
            if (!/\.(webp|png)\?inline$/.test(source)) return null;
            const r = await this.resolve(source.replace(/\?inline$/, ''), importer, {skipSelf: true});
            return r ? '\0gwimg:' + r.id : null;
        },
        load(id) {
            if (!id.startsWith('\0gwimg:')) return null;
            const file = id.slice('\0gwimg:'.length);
            if (!ids.has(file)) ids.set(file, ids.size);
            return `export default globalThis.__GW_IMG[${ids.get(file)}];`;
        },
        generateBundle() {
            const entries = [...ids].sort((a, b) => a[1] - b[1]);
            for (let i = 0; i * IMAGES_PER_FILE < entries.length; i++) {
                const lines = entries.slice(i * IMAGES_PER_FILE, (i + 1) * IMAGES_PER_FILE).map(([file, n]) => {
                    const mime = file.endsWith('.png') ? 'image/png' : 'image/webp';
                    return `g[${n}]=${JSON.stringify(`data:${mime};base64,${readFileSync(file).toString('base64')}`)};`;
                });
                this.emitFile({type: 'asset', fileName: `images-${i + 1}.js`, source: `(function(){var g=globalThis.__GW_IMG||(globalThis.__GW_IMG={});\n${lines.join('\n')}\n})();\n`});
            }
        },
    };
}

// Relative base so the built game works from any folder or static host.
export default defineConfig(({mode}) => mode === 'pages' ? {
    base: './',
    plugins: [imagesAsFiles()],
    build: {outDir: 'dist-pages', minify: false, cssMinify: false, assetsInlineLimit: 0, sourcemap: false},
} : mode === 'artifact' ? {
    base: './',
    plugins: [imagesInScripts()],
    build: {outDir: 'dist-artifact'},
} : {base: './'});
