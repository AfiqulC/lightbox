// Measurements and annotations, stored in patient space when geometry exists
// so they appear on any view (stack or MPR) cutting through the same place.
import { V3 } from './math';

export type AnnKind = 'length' | 'angle' | 'cobb' | 'ellipse' | 'rect' | 'probe' | 'arrow' | 'text' | 'freehand' | 'calibrate';
export interface Ann {
  id: string;
  kind: AnnKind;
  pts: V3[]; // patient mm, or image px [x,y,0] when imgKey is set
  series: string;
  imgKey?: string; // set when the image has no geometry
  text?: string;
  stats?: string[]; // last computed readout lines
}

type Listener = () => void;
class Store {
  list: Ann[] = [];
  private ls = new Set<Listener>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  on(f: Listener) { this.ls.add(f); return () => this.ls.delete(f); }
  emit() { for (const f of this.ls) f(); }
  snapshot() { this.undoStack.push(JSON.stringify(this.list)); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = []; }
  undo() { const s = this.undoStack.pop(); if (s == null) return; this.redoStack.push(JSON.stringify(this.list)); this.list = JSON.parse(s); this.emit(); }
  redo() { const s = this.redoStack.pop(); if (s == null) return; this.undoStack.push(JSON.stringify(this.list)); this.list = JSON.parse(s); this.emit(); }
  add(a: Ann) { this.snapshot(); this.list.push(a); this.emit(); }
  remove(id: string) { this.snapshot(); this.list = this.list.filter((a) => a.id !== id); this.emit(); }
  clearSeries(uid?: string) { this.snapshot(); this.list = uid ? this.list.filter((a) => a.series !== uid) : []; this.emit(); }
}
export const annotations = new Store();
let n = 0;
export const newId = () => `a${Date.now().toString(36)}${(n++).toString(36)}`;

export const KIND_LABEL: Record<AnnKind, string> = {
  length: 'Length', angle: 'Angle', cobb: 'Cobb angle', ellipse: 'Ellipse ROI', rect: 'Rectangle ROI',
  probe: 'Point value', arrow: 'Arrow', text: 'Text', freehand: 'Freehand ROI', calibrate: 'Calibration',
};
export const POINTS_NEEDED: Record<AnnKind, number> = {
  length: 2, angle: 3, cobb: 4, ellipse: 2, rect: 2, probe: 1, arrow: 2, text: 1, freehand: 3, calibrate: 2,
};
