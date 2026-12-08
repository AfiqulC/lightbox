// Real teaching cases bundled with the app. All come from public, de-identified research
// collections (The Cancer Imaging Archive, via NCI Imaging Data Commons) under CC BY licences.
// Each was re-encoded losslessly (JPEG-LS), private tags removed and, where noted, trimmed.
import type { V3 } from './math';

export interface CasePane {
  /** Match on the series description (first match wins). */
  series: RegExp;
  /** CT preset key (see PRESETS) or explicit window. */
  preset?: string;
  window?: [number, number];
  cmap?: string;
  invert?: boolean;
  /** Blend the PET series of the same scan over this pane. */
  fuse?: boolean;
  /** Only series from a study whose description matches. */
  study?: RegExp;
  /** Do not jump to the focus point (e.g. a scan in a different position). */
  nofocus?: boolean;
}

export interface TeachingCase {
  id: string;
  file: string;
  title: string;
  modality: string;
  region: string;
  size: string;
  history: string;
  findings: string[];
  look: string[];
  /** Point of interest in patient coordinates (mm); panes open on the nearest slice. */
  focus?: V3;
  rows: number; cols: number;
  panes: CasePane[];
  compare?: boolean;
  source: string;
  doi: string;
  licence: string;
  changes: string;
}

export const CASES: TeachingCase[] = [
  {
    id: 'lung-pet-ct',
    file: 'cases/lung-cancer-pet-ct.js',
    title: 'Lung adenocarcinoma on PET/CT',
    modality: 'PET/CT', region: 'Chest', size: '22 MB',
    history: '58-year-old woman. Biopsy-proven adenocarcinoma of the lung. FDG PET/CT for staging.',
    findings: [
      'Irregular soft-tissue nodule, about 2 cm, at the left lung apex (left upper lobe), posteriorly.',
      'The nodule takes up FDG on PET; uptake is modest (roughly SUV 2), as can happen with adenocarcinoma.',
      'Normal physiological uptake in the brain, heart, kidneys and bladder on the whole-body PET.',
    ],
    look: [
      'Left: CT in lung window. Middle: CT with PET fused in colour. Right: PET in SUV.',
      'Scrolling is linked. Hover over the nodule on the PET to read its SUV.',
      'Right-click the fused pane to change fusion opacity or scale; press U to toggle it.',
      'Try MPR (Shift+M) on the PET for a coronal whole-body view.',
    ],
    focus: [58, -99, -236],
    rows: 1, cols: 3,
    panes: [
      { series: /^CT/i, preset: '2' },
      { series: /^CT/i, preset: '8', fuse: true },
      { series: /PET/i, window: [0, 7], invert: true },
    ],
    source: 'Lung-PET-CT-Dx (patient Lung_Dx-A0218)',
    doi: '10.7937/TCIA.2020.NNC2-0461',
    licence: 'CC BY 4.0',
    changes: 'CT reduced to every third 1 mm slice; lossless re-encoding; private tags removed.',
  },
  {
    id: 'kidney',
    file: 'cases/kidney-mass-ct.js',
    title: 'Solid renal mass on multiphase CT',
    modality: 'CT', region: 'Abdomen',
    size: '26 MB',
    history: '70-year-old woman with a renal mass, imaged before surgery (nephrectomy).',
    findings: [
      'Rounded, solid, enhancing mass about 3 cm arising from the anteromedial left kidney.',
      'It enhances avidly in the arterial (corticomedullary) phase (around 175 HU) and is lower in density than the surrounding kidney on the late phase.',
      'Solid enhancing renal masses like this are treated as renal cell carcinoma until proven otherwise.',
    ],
    look: [
      'Left: arterial phase. Right: late phase. Scrolling is linked.',
      'Draw an oval (E) on the mass in each phase and compare the mean HU to measure enhancement.',
      'Try 3D (Contrast vessels preset) to see the renal artery and the mass.',
    ],
    focus: [54, -144, 915],
    rows: 1, cols: 2,
    panes: [{ series: /arterial/i, preset: '1' }, { series: /late/i, preset: '1' }],
    source: 'C4KC-KiTS (patient KiTS-00010)',
    doi: '10.7937/TCIA.2019.IX49E8NX',
    licence: 'CC BY 3.0',
    changes: 'Two of the three phases included; lossless re-encoding; private tags removed.',
  },
  {
    id: 'glioma',
    file: 'cases/brain-glioma-mri.js',
    title: 'Frontal glioma: before and during surgery',
    modality: 'MRI', region: 'Brain', size: '22 MB',
    history: 'Adult with a glioma. MRI before surgery, and intra-operative MRI after resection.',
    findings: [
      'Right frontal mass, about 3–4 cm, close to the midline: high signal on T2, low signal on T1, with little or no enhancement.',
      'This pattern (T2 bright, non-enhancing) is typical of a lower-grade glioma, although grade cannot be decided on imaging alone.',
      'The intra-operative scan shows the resection cavity where the tumour was.',
    ],
    look: [
      'Left: T1 after contrast. Middle: T2. Right: intra-operative T1 after resection.',
      'Scrolling is linked. The intra-operative scan was taken with the head in a different position (note the head frame), so it lines up only roughly.',
      'The faces were removed from these scans (defacing) to protect privacy.',
    ],
    focus: [4, -165, 3],
    rows: 1, cols: 3,
    panes: [{ series: /T1_postcontrast/i, study: /pre/i }, { series: /T2_SPACE/i, study: /pre/i }, { series: /T1_postcontrast/i, study: /intra/i, nofocus: true }],
    source: 'ReMIND (patient ReMIND-002)',
    doi: '10.7937/3RAG-D070',
    licence: 'CC BY 4.0',
    changes: 'Three of the series included; lossless re-encoding; private tags removed.',
  },
  {
    id: 'hcc',
    file: 'cases/liver-hcc-ct.js',
    title: 'Hepatocellular carcinoma on liver CT',
    modality: 'CT', region: 'Abdomen', size: '18 MB',
    history: 'Adult with hepatocellular carcinoma (primary liver cancer), scanned about a month after diagnosis, before treatment with chemoembolisation (TACE).',
    findings: [
      'Large mass, about 5 cm, in the left lobe of the liver.',
      'It is heterogeneous and mostly lower in density than the surrounding liver on the contrast-enhanced (portal venous) scan.',
      'It is hard to see on the scan without contrast, which is why liver CT is done in several phases.',
    ],
    look: [
      'Left: without contrast (thick 10 mm slices). Right: after IV contrast (2.5 mm). Scrolling is linked.',
      'The contrast scan opens with a narrow window (W 250 L 105) so the mass stands out; right-drag to fine-tune it.',
      'Draw an oval (E) inside the mass and in normal liver and compare their HU.',
    ],
    focus: [32, -48, -118],
    rows: 1, cols: 2,
    panes: [{ series: /PRE/i, preset: '1' }, { series: /3 PHASE/i, window: [-20, 230] }],
    source: 'HCC-TACE-Seg (patient HCC_015)',
    doi: '10.7937/TCIA.5FNA-0924',
    licence: 'CC BY 4.0',
    changes: 'Two series from the pre-treatment scan; lossless re-encoding; private tags removed.',
  },
  {
    id: 'adrenal',
    file: 'cases/adrenal-carcinoma-ct.js',
    title: 'Adrenocortical carcinoma',
    modality: 'CT', region: 'Abdomen', size: '10 MB',
    history: '33-year-old woman with an abdominal mass. Contrast-enhanced CT before surgery; the tumour was an adrenocortical carcinoma.',
    findings: [
      'Very large (about 9 cm) mass in the left adrenal region, above the left kidney.',
      'It is heterogeneous, with lower density centrally, a pattern that often means necrosis inside the tumour.',
      'It pushes the neighbouring organs aside. Adrenal masses this size are suspicious for cancer, while small, uniform, low-density ones are usually benign adenomas.',
    ],
    look: [
      'Scroll up and down to see how far the mass extends, and which organs it touches.',
      'Measure its largest diameter with Length (L), then try MPR (Shift+M) to measure it in the coronal plane.',
      'Try 3D with the Contrast vessels preset to see the blood supply around it.',
    ],
    focus: [32, 29, -129],
    rows: 1, cols: 1,
    panes: [{ series: /.*/, preset: '1' }],
    source: 'Adrenal-ACC-Ki67-Seg (patient Adrenal_Ki67_Seg_023)',
    doi: '10.7937/1FPG-VM46',
    licence: 'CC BY 4.0',
    changes: 'Lossless re-encoding; private tags removed.',
  },
  {
    id: 'crlm',
    file: 'cases/liver-metastases-ct.js',
    title: 'Colorectal cancer metastases in the liver',
    modality: 'CT', region: 'Abdomen', size: '4 MB',
    history: '72-year-old woman with colorectal (bowel) cancer that has spread to the liver. CT before liver surgery.',
    findings: [
      'Three low-density lesions in the liver: the largest, about 27 mm, in the right lobe, with two smaller ones (about 15 mm and 9 mm) further forward and closer to the middle.',
      'Metastases from bowel cancer typically look darker than the enhancing liver on portal venous phase CT.',
      'Counting lesions and where they sit in the liver decides whether they can be removed surgically.',
    ],
    look: [
      'It opens with a narrow window (W 250 L 105) to show small lesions; compare with Soft tissue (key 1) to see why window choice matters.',
      'Measure each lesion and note its position, as you would in a report.',
      'The slices are thick (7.5 mm), so small lesions appear on only one or two images.',
    ],
    focus: [-43, 8, -254],
    rows: 1, cols: 1,
    panes: [{ series: /.*/, window: [-20, 230] }],
    source: 'Colorectal-Liver-Metastases (patient CRLM-CT-1085)',
    doi: '10.7937/QXK2-QG03',
    licence: 'CC BY 4.0',
    changes: 'Lossless re-encoding; private tags removed.',
  },
  {
    id: 'covid-cxr',
    file: 'cases/covid-chest-xray.js',
    title: 'COVID-19 pneumonia: chest X-rays 9 days apart',
    modality: 'X-ray', region: 'Chest', size: '5 MB',
    history: '57-year-old woman admitted with COVID-19. Portable AP chest radiographs on day 0 and day 9.',
    findings: [
      'Day 0: patchy, reticular and hazy opacities in both lungs, most obvious in the mid and lower zones.',
      'Day 9: lower lung volumes, with hazier opacities spread more widely through both lungs, especially the bases.',
      'Both are portable AP films with different rotation and inspiration: always allow for technique before calling a change.',
    ],
    look: [
      'Opens side by side as a comparison with the earlier film on the right.',
      'Use the magnifier (M) and windowing (right-drag) to compare the lung zones.',
    ],
    rows: 1, cols: 2, panes: [], compare: true,
    source: 'COVID-19-NY-SBU (patient A876694)',
    doi: '10.7937/TCIA.BBAG-2923',
    licence: 'CC BY 4.0',
    changes: 'Downsampled to half resolution; lossless re-encoding; private tags removed.',
  },
];
