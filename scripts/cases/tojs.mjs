// Wraps each case zip as a JS module holding base64 text, since the artifact host serves scripts but not .zip.
import { readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
const dir = process.argv[2] ?? 'public/cases';
for (const f of readdirSync(dir).filter((n) => n.endsWith('.zip'))) {
  const b64 = readFileSync(`${dir}/${f}`).toString('base64');
  writeFileSync(`${dir}/${f.replace(/\.zip$/, '.js')}`, `// Lightbox teaching case (zip of DICOM files, base64). See scripts/cases/README.md for source and licence.\nexport default "${b64}";\n`);
  unlinkSync(`${dir}/${f}`);
  console.log(f, '->', f.replace(/\.zip$/, '.js'));
}
