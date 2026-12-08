import { V3 } from './math';
import { Volume, SlabMode } from './volume';

export type Tool = 'wl' | 'pan' | 'zoom' | 'scroll' | 'crosshair' | 'length' | 'angle' | 'cobb' | 'ellipse' | 'rect' | 'probe' | 'arrow' | 'text' | 'magnify';

export interface MprState {
  vol: Volume;
  center: V3;
  X: V3; Y: V3; Z: V3; // rotated patient axes
  slab: number; // mm, 0 = thin
  mode: SlabMode;
  version: number;
}

export const app = {
  tool: 'wl' as Tool,
  refLines: true,
  syncScroll: false,
  syncWL: false,
  overlays: true,
  smooth: true,
  mpr: null as MprState | null,
  listeners: new Set<(what: string) => void>(),
  emit(what: string) { for (const l of this.listeners) l(what); },
};

export const PRESETS: { key: string; name: string; ww: number; wc: number }[] = [
  { key: '1', name: 'Soft tissue', ww: 400, wc: 40 },
  { key: '2', name: 'Lung', ww: 1500, wc: -600 },
  { key: '3', name: 'Bone', ww: 1800, wc: 400 },
  { key: '4', name: 'Brain', ww: 80, wc: 40 },
  { key: '5', name: 'Subdural', ww: 200, wc: 80 },
  { key: '6', name: 'Stroke', ww: 40, wc: 40 },
  { key: '7', name: 'Liver', ww: 150, wc: 30 },
  { key: '8', name: 'Mediastinum', ww: 350, wc: 50 },
];
