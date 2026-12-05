// Builds public/index.html from the files in ui/.
//   ui/template.html        page markup and JS (/*CSS*/ and /*DICT*/ are filled in here)
//   ui/styles.css           stylesheet (from the earlier khoon prototype)
//   ui/strings-khoon.json   English/Urdu strings from khoon
//   ui/strings-softcom.json softcom strings; these win over khoon's when a key is in both
// The server only serves index.html, so everything is inlined into that one file.
// Run: node scripts/build-ui.mjs
import fs from 'node:fs';

const ui = (f) => new URL(`../ui/${f}`, import.meta.url);
const tpl = fs.readFileSync(ui('template.html'), 'utf8');
const css = fs.readFileSync(ui('styles.css'), 'utf8');
const base = JSON.parse(fs.readFileSync(ui('strings-khoon.json'), 'utf8'));
const extra = JSON.parse(fs.readFileSync(ui('strings-softcom.json'), 'utf8'));

// Ship only the strings the page uses. Keys built at runtime (e.g. 'gender.' + g) are kept by prefix.
const dynamic = ['home.s', 'gender.', 'rhPos', 'rhNeg'];
const used = (k) => tpl.includes(`'${k}'`) || tpl.includes(`"${k}"`) || dynamic.some((p) => k.startsWith(p));
const dict = {};
for (const lang of ['en', 'ur']) {
  dict[lang] = Object.fromEntries(Object.entries({ ...base[lang], ...extra[lang] }).filter(([k]) => used(k)));
}
const missingUr = Object.keys(dict.en).filter((k) => !(k in dict.ur));
if (missingUr.length) console.warn('No Urdu for:', missingUr.join(', '));

// Function replacements so '$' sequences in the CSS or strings are inserted literally.
let out = tpl.replace('/*CSS*/', () => css).replace('/*DICT*/', () => JSON.stringify(dict));

// The server only serves index.html, so images referenced as src="/file.jpg" (files in public/)
// are embedded as data URIs.
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' };
out = out.replace(/src="\/([\w.-]+\.(jpe?g|png|webp|svg))"/g, (m, file, ext) => {
  const p = new URL(`../public/${file}`, import.meta.url);
  if (!fs.existsSync(p)) { console.warn('Missing image:', file); return m; }
  return `src="data:${MIME[ext]};base64,${fs.readFileSync(p).toString('base64')}"`;
});
fs.writeFileSync(new URL('../public/index.html', import.meta.url), out);
console.log(`public/index.html written (${(Buffer.byteLength(out) / 1024).toFixed(1)} KB, ${Object.keys(dict.en).length} strings)`);
