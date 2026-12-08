// Renders non-image objects: Structured Reports as readable text, PDFs as download.
import { Series } from './model';
import { DataSet } from './dicom/parser';
import { T, uidName } from './dicom/dict';
import { saveFile } from './platform';

function codeMeaning(ds: DataSet, tag: number) { return ds.seq(tag)[0]?.str(T.CodeMeaning) ?? ''; }

function item(ds: DataSet, depth: number, out: HTMLElement) {
  const name = codeMeaning(ds, T.ConceptNameCodeSequence);
  const type = ds.str(T.ValueType);
  let value = '';
  switch (type) {
    case 'TEXT': value = ds.str(T.TextValue); break;
    case 'NUM': {
      const mv = ds.seq(T.MeasuredValueSequence)[0];
      if (mv) value = `${mv.str(T.NumericValue)} ${mv.seq(T.MeasurementUnitsCodeSequence)[0]?.str(T.CodeValue) ?? ''}`;
      break;
    }
    case 'CODE': value = codeMeaning(ds, T.ConceptCodeSequence); break;
    case 'PNAME': value = ds.str(T.PersonName).replace(/\^/g, ' '); break;
    case 'DATE': value = ds.str(T.Date); break;
    case 'DATETIME': value = ds.str(T.DateTime); break;
    case 'UIDREF': value = ds.str(0x0040a124); break;
    default: break;
  }
  const kids = ds.seq(T.ContentSequence);
  if (type === 'CONTAINER') {
    const h = document.createElement(depth === 0 ? 'h2' : 'h3');
    h.textContent = name || 'Section';
    out.appendChild(h);
  } else if (name || value) {
    const p = document.createElement('p');
    const b = document.createElement('b'); b.textContent = name ? name + ': ' : '';
    p.append(b, document.createTextNode(value));
    p.style.marginLeft = `${Math.max(0, depth - 1) * 16}px`;
    out.appendChild(p);
  }
  for (const k of kids) item(k, depth + 1, out);
}

export function renderDoc(el: HTMLElement, s: Series) {
  el.textContent = '';
  const inst = s.instances[0];
  const ds = inst.ds;
  const head = document.createElement('div');
  head.className = 'doc-head';
  head.textContent = `${s.modality} · ${uidName(inst.sopClass) || inst.sopClass}`;
  el.appendChild(head);
  if (s.kind === 'sr') {
    for (const i of s.instances) item(i.ds, 0, el);
    return;
  }
  if (s.kind === 'pdf') {
    const p = document.createElement('p');
    p.textContent = `${ds.str(T.DocumentTitle) || 'Encapsulated document'} (${ds.str(T.MIMETypeOfEncapsulatedDocument) || 'application/pdf'})`;
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Save document';
    b.onclick = () => {
      const bytes = ds.get(T.EncapsulatedDocument)?.bytes;
      if (bytes) saveFile('document.pdf', bytes.slice());
    };
    el.append(p, b);
    return;
  }
  const p = document.createElement('p');
  p.textContent = 'This object has no images to display. Use the tag viewer (T) to inspect its contents.';
  el.appendChild(p);
}
