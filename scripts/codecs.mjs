// Copies the JPEG 2000 / JPEG-LS decoders into public/codecs, embedding their
// binary parts as base64 JavaScript so the app ships only .js files.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'fs';
const out = 'public/codecs';
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const src = { openjpeg: 'node_modules/@cornerstonejs/codec-openjpeg/dist/', charls: 'node_modules/@cornerstonejs/codec-charls/dist/' };
for (const [name, dir] of Object.entries(src)) {
  for (const kind of ['wasm', 'js']) copyFileSync(`${dir}${name}${kind}_decode.js`, `${out}/${name}${kind}_decode.js`);
  const wasm = readFileSync(`${dir}${name}wasm_decode.wasm`).toString('base64');
  writeFileSync(`${out}/${name}wasm_bin.js`, `(self.__lbBin=self.__lbBin||{})['${name}wasm']='${wasm}';\n`);
  const mem = readFileSync(`${dir}${name}js_decode.js.mem`).toString('base64');
  writeFileSync(`${out}/${name}js_mem.js`, `(self.__lbBin=self.__lbBin||{})['${name}js']='${mem}';\n`);
}
console.log('codecs ready');
