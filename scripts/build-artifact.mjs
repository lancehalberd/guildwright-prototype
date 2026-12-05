// Turns a Vite build into the page that is shared as an artifact.
//   node scripts/build-artifact.mjs           dist/ -> dist/guildwright.html, one self-contained file
//                                             (images inlined; handy for opening locally).
//   node scripts/build-artifact.mjs --split   dist-artifact/ -> dist-artifact/index.html plus the
//                                             images-N.js files beside it, publish them together.
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';

const split = process.argv.includes('--split');
const dir = split ? 'dist-artifact' : 'dist';
const assets = readdirSync(dir + '/assets');
const css = readFileSync(dir + '/assets/' + assets.find(f => f.endsWith('.css')), 'utf8');
const js = readFileSync(dir + '/assets/' + assets.find(f => f.endsWith('.js')), 'utf8');
if (js.includes('</script')) {
    throw new Error('Script contains a closing script tag');
}
// Classic scripts run before the module script, so the images are ready when the game starts.
const imageFiles = split ? readdirSync(dir).filter(f => /^images-\d+\.js$/.test(f))
    .sort((a, b) => parseInt(a.slice(7)) - parseInt(b.slice(7))) : [];
const page = `<title>Guildwright</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya+SC:wght@500;700&family=Alegreya+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&display=swap">
<style>${css}</style>
<div id="app"></div>
${imageFiles.map(f => `<script src="${f}"></script>\n`).join('')}<script type="module">${js}</script>
`;
const out = split ? dir + '/index.html' : dir + '/guildwright.html';
writeFileSync(out, page);
console.log('Wrote', out, page.length, 'bytes', split ? `with ${imageFiles.length} image scripts` : '');
