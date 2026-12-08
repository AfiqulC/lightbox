// Teaching helpers: report templates and a self-contained slideshow of key images.

export const TEMPLATES: Record<string, string> = {
  'CT head': `CT HEAD (NON-CONTRAST)

Clinical details:

Technique: Axial CT head without contrast.

Findings:
- Brain parenchyma: grey-white differentiation; any infarct, haemorrhage or mass.
- Extra-axial spaces: no subdural or extradural collection.
- Ventricles and sulci: size appropriate for age; no hydrocephalus.
- Midline: no shift. Basal cisterns patent.
- Posterior fossa:
- Bones and sinuses: no fracture; paranasal sinuses and mastoids clear.

Impression:
`,
  'CT chest': `CT CHEST

Clinical details:

Technique:

Findings:
- Lungs: nodules, consolidation, interstitial change, emphysema.
- Airways: patent.
- Pleura: no effusion or pneumothorax.
- Mediastinum and hila: lymph nodes, heart size, pericardium, great vessels.
- Chest wall and bones:
- Upper abdomen (limited):

Impression:
`,
  'CT abdomen & pelvis': `CT ABDOMEN AND PELVIS

Clinical details:

Technique:

Findings:
- Liver, gallbladder and biliary tree:
- Pancreas:
- Spleen:
- Adrenal glands:
- Kidneys and ureters:
- Bowel and mesentery: no obstruction or collection.
- Bladder and pelvic organs:
- Lymph nodes:
- Vessels:
- Lung bases:
- Bones:

Impression:
`,
  'Chest X-ray': `CHEST RADIOGRAPH

Clinical details:

Projection: PA / AP. Rotation, inspiration and penetration adequate.

Findings:
- Airway: central trachea.
- Breathing: lungs clear; no consolidation, effusion or pneumothorax.
- Cardiac: heart size within normal limits (CTR < 0.5 on PA).
- Diaphragm: normal contours; no free gas.
- Everything else: bones, soft tissues, lines and tubes.

Impression:
`,
  'MRI brain': `MRI BRAIN

Clinical details:

Sequences:

Findings:
- Parenchyma: signal abnormality, diffusion restriction, enhancement.
- Extra-axial spaces:
- Ventricles:
- Posterior fossa and craniocervical junction:
- Vascular flow voids:
- Orbits, sinuses and mastoids:

Impression:
`,
  'Teaching case': `TEACHING CASE

Title:
History:
Key images: (see Keys tab)

Findings:

Diagnosis:

Teaching points:
1.
2.
3.

Differential diagnosis:
`,
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** A single HTML file that plays the key images full screen, with arrow-key navigation. */
export function slideshowHTML(title: string, slides: { src: string; caption: string; label: string }[]) {
  const items = slides.map((s, i) => `<figure class="s${i ? '' : ' on'}"><img src="${s.src}" alt="${esc(s.caption || s.label)}"><figcaption><b>${esc(s.caption || '')}</b><span>${esc(s.label)}</span></figcaption></figure>`).join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
html,body{margin:0;height:100%;background:#000;color:#e7eaee;font:16px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden}
figure{position:absolute;inset:0;margin:0;display:none;flex-direction:column}
figure.on{display:flex}
img{flex:1;min-height:0;object-fit:contain;width:100%}
figcaption{padding:14px 22px 18px;display:flex;justify-content:space-between;gap:20px;background:#0b0d0f;border-top:1px solid #262b31}
figcaption b{font-size:20px;font-weight:600}figcaption span{color:#9aa4ae;font-size:14px;align-self:end}
nav{position:fixed;top:12px;right:14px;display:flex;gap:6px;align-items:center;color:#9aa4ae;font-size:14px}
button{background:#1b1f23;color:#e7eaee;border:1px solid #333b44;border-radius:8px;padding:6px 12px;font:inherit;cursor:pointer}
</style></head><body>
${items}
<nav><span id="n"></span><button id="p" aria-label="Previous">&#8592;</button><button id="x" aria-label="Next">&#8594;</button></nav>
<script>
var f=document.querySelectorAll('figure'),i=0,n=document.getElementById('n');
function go(d){f[i].classList.remove('on');i=(i+d+f.length)%f.length;f[i].classList.add('on');n.textContent=(i+1)+' / '+f.length;}
go(0);document.getElementById('p').onclick=function(){go(-1)};document.getElementById('x').onclick=function(){go(1)};
addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown')go(1);if(e.key==='ArrowLeft'||e.key==='PageUp')go(-1);});
</script></body></html>`;
}
