import { readFileSync, readdirSync } from 'fs';
import { parseDicom } from '../src/dicom/parser';
import { decodeFrame } from '../src/dicom/pixels';
import { writeDicom } from '../src/dicom/writer';
const dir = process.argv[2];
const exp = JSON.parse(readFileSync('test/expected.json', 'utf8'));
let ok = 0, bad = 0;
(async () => {
for (const f of readdirSync(dir).filter((x) => x.endsWith('.dcm')).sort()) {
  let msg = '';
  try {
    const d = parseDicom(readFileSync(dir + '/' + f), f);
    // round trip through writer
    const d2 = parseDicom(writeDicom(d.ds, d.ts), f);
    if (d2.ds.el.size !== d.ds.el.size) msg += ` [roundtrip el ${d.ds.el.size}->${d2.ds.el.size}]`;
    if (!d.ds.has(0x7fe00010)) { console.log('  --', f, 'no pixels', d.ts, msg); continue; }
    const fr = await decodeFrame(d2.ds, d2.ts, 0);
    let sum = 0, mn = Infinity, mx = -Infinity;
    for (const v of fr.data as any) { sum += v; if (v < mn) mn = v; if (v > mx) mx = v; }
    const mean = sum / fr.data.length;
    const e = exp[f];
    let status = '??';
    if (Array.isArray(e)) {
      const scale = fr.color && e[4] > 255 ? 255 / e[4] : 1;
      status = Math.abs(mean - e[2] * scale) < Math.max(1, Math.abs(e[2] * scale) * 0.02) ? 'OK' : 'MISMATCH';
      status === 'OK' ? ok++ : bad++;
    }
    console.log(status.padEnd(8), f, fr.w + 'x' + fr.h, fr.color ? 'rgb' : 'gray', mean.toFixed(2), mn, mx, 'exp', JSON.stringify(e), msg);
  } catch (err: any) { console.log('ERR     ', f, err.message, msg); }
}
console.log('ok', ok, 'bad', bad);
})();
