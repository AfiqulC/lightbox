import { V3 } from './math';
import { Volume, SlabMode } from './volume';

export type Tool = 'wl' | 'pan' | 'zoom' | 'scroll' | 'crosshair' | 'length' | 'angle' | 'cobb' | 'ellipse' | 'rect' | 'probe' | 'arrow' | 'text' | 'magnify' | 'freehand' | 'calibrate' | 'grow';

export interface MprState {
  vol: Volume;
  center: V3;
  /** Screen axes (right, down) of the axial, coronal and sagittal panes. Rotating the lines in one pane
   *  tilts the other two panes; the pane being dragged keeps its own orientation. */
  P: { u: V3; v: V3 }[];
  slab: number; // mm, 0 = thin
  mode: SlabMode;
  version: number;
}

export const app = {
  tool: 'scroll' as Tool,
  refLines: true,
  syncScroll: false,
  syncWL: false,
  overlays: true,
  hidePHI: false, // teaching mode: hide names, IDs and dates
  smooth: true,
  /** Settings: mouse wheel direction, drag-to-scroll speed (multiplier) and starting cine speed. */
  wheelReverse: false,
  dragSpeed: 1,
  cineFps: 15,
  mpr: null as MprState | null,
  /** One-off click handler (quiz answers): takes over the next left click on an image. */
  pick: null as null | ((v: any, p: V3) => void),
  listeners: new Set<(what: string) => void>(),
  emit(what: string) { for (const l of this.listeners) l(what); },
};

/** Standard CT windows (width / level in HU). Keys 1–8 are keyboard shortcuts. */
export interface Preset { key?: string; name: string; ww: number; wc: number; group: string; quick?: boolean }
export const PRESETS: Preset[] = [
  { key: '1', name: 'Soft tissue', ww: 400, wc: 40, group: 'Body', quick: true },
  { key: '2', name: 'Lung', ww: 1500, wc: -600, group: 'Chest', quick: true },
  { key: '3', name: 'Bone', ww: 1800, wc: 400, group: 'Bone', quick: true },
  { key: '4', name: 'Brain', ww: 80, wc: 40, group: 'Head', quick: true },
  { key: '5', name: 'Subdural', ww: 200, wc: 80, group: 'Head' },
  { key: '6', name: 'Stroke', ww: 40, wc: 40, group: 'Head' },
  { key: '7', name: 'Liver', ww: 150, wc: 30, group: 'Body' },
  { key: '8', name: 'Mediastinum', ww: 350, wc: 50, group: 'Chest' },
  { name: 'Posterior fossa', ww: 150, wc: 40, group: 'Head' },
  { name: 'Head & neck soft tissue', ww: 350, wc: 40, group: 'Head' },
  { name: 'Temporal bone', ww: 2800, wc: 600, group: 'Bone' },
  { name: 'Spine soft tissue', ww: 250, wc: 50, group: 'Bone' },
  { name: 'Abdomen', ww: 350, wc: 50, group: 'Body' },
  { name: 'Angio (CTA)', ww: 600, wc: 170, group: 'Body' },
  { name: 'Lung (high contrast)', ww: 1000, wc: -700, group: 'Chest' },
];
export const PRESET_GROUPS = ['Head', 'Chest', 'Body', 'Bone'];
export const matchPreset = (ww: number, wc: number) => PRESETS.find((p) => Math.abs(p.ww - ww) < 0.5 && Math.abs(p.wc - wc) < 0.5);
