// DICOM data dictionary: tag -> [VR, keyword]; UID -> name.
import data from './dictdata.json';

const tags = (data as any).tags as Record<string, [string, string]>;
const uids = (data as any).uids as Record<string, string>;

export const hex = (n: number, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');
export const tagKey = (tag: number) => hex(tag >>> 0, 8);
export const tagStr = (tag: number) => `(${hex(tag >>> 16)},${hex(tag & 0xffff)})`;

function lookup(tag: number): [string, string] | undefined {
  const k = tagKey(tag);
  let r = tags[k];
  if (r) return r;
  const g = tag >>> 16;
  // repeating groups 50xx / 60xx
  if ((g & 0xff00) === 0x5000 || (g & 0xff00) === 0x6000) {
    const base = ((g & 0xff00) << 16) | (tag & 0xffff);
    r = tags[tagKey(base)];
  }
  return r;
}

export function vrOf(tag: number): string {
  const g = tag >>> 16;
  if ((tag & 0xffff) === 0) return 'UL';
  if (g & 1) {
    // private: creator elements are LO
    const e = tag & 0xffff;
    if (e >= 0x10 && e <= 0xff) return 'LO';
    return 'UN';
  }
  return lookup(tag)?.[0] ?? 'UN';
}

export function nameOf(tag: number): string {
  if ((tag & 0xffff) === 0) return 'GroupLength';
  const g = tag >>> 16;
  if (g & 1) {
    const e = tag & 0xffff;
    return e >= 0x10 && e <= 0xff ? 'PrivateCreator' : 'Private';
  }
  return lookup(tag)?.[1] ?? 'Unknown';
}

export const uidName = (uid: string) => uids[uid] ?? '';

/** Tag constants used across the app. */
export const T = {
  TransferSyntaxUID: 0x00020010,
  MediaStorageSOPClassUID: 0x00020002,
  MediaStorageSOPInstanceUID: 0x00020003,
  SpecificCharacterSet: 0x00080005,
  ImageType: 0x00080008,
  SOPClassUID: 0x00080016,
  SOPInstanceUID: 0x00080018,
  StudyDate: 0x00080020,
  SeriesDate: 0x00080021,
  AcquisitionDate: 0x00080022,
  ContentDate: 0x00080023,
  StudyTime: 0x00080030,
  SeriesTime: 0x00080031,
  ContentTime: 0x00080033,
  AccessionNumber: 0x00080050,
  Modality: 0x00080060,
  Manufacturer: 0x00080070,
  InstitutionName: 0x00080080,
  ReferringPhysicianName: 0x00080090,
  StudyDescription: 0x00081030,
  SeriesDescription: 0x0008103e,
  ManufacturerModelName: 0x00081090,
  PatientName: 0x00100010,
  PatientID: 0x00100020,
  PatientBirthDate: 0x00100030,
  PatientSex: 0x00100040,
  PatientAge: 0x00101010,
  BodyPartExamined: 0x00180015,
  SliceThickness: 0x00180050,
  KVP: 0x00180060,
  SpacingBetweenSlices: 0x00180088,
  StudyInstanceUID: 0x0020000d,
  SeriesInstanceUID: 0x0020000e,
  StudyID: 0x00200010,
  SeriesNumber: 0x00200011,
  InstanceNumber: 0x00200013,
  ImagePositionPatient: 0x00200032,
  ImageOrientationPatient: 0x00200037,
  FrameOfReferenceUID: 0x00200052,
  SliceLocation: 0x00201041,
  SamplesPerPixel: 0x00280002,
  PhotometricInterpretation: 0x00280004,
  PlanarConfiguration: 0x00280006,
  NumberOfFrames: 0x00280008,
  FrameTime: 0x00281063,
  Rows: 0x00280010,
  Columns: 0x00280011,
  PixelSpacing: 0x00280030,
  ImagerPixelSpacing: 0x00181164,
  BitsAllocated: 0x00280100,
  BitsStored: 0x00280101,
  HighBit: 0x00280102,
  PixelRepresentation: 0x00280103,
  WindowCenter: 0x00281050,
  WindowWidth: 0x00281051,
  RescaleIntercept: 0x00281052,
  RescaleSlope: 0x00281053,
  RescaleType: 0x00281054,
  BurnedInAnnotation: 0x00280301,
  RedPaletteDescriptor: 0x00281101,
  GreenPaletteDescriptor: 0x00281102,
  BluePaletteDescriptor: 0x00281103,
  RedPaletteData: 0x00281201,
  GreenPaletteData: 0x00281202,
  BluePaletteData: 0x00281203,
  SharedFunctionalGroups: 0x52009229,
  PerFrameFunctionalGroups: 0x52009230,
  PlanePositionSequence: 0x00209113,
  PlaneOrientationSequence: 0x00209116,
  PixelMeasuresSequence: 0x00289110,
  PixelValueTransformationSequence: 0x00289145,
  FrameVOILUTSequence: 0x00289132,
  PixelData: 0x7fe00010,
  FloatPixelData: 0x7fe00008,
  DoubleFloatPixelData: 0x7fe00009,
  ContentSequence: 0x0040a730,
  ConceptNameCodeSequence: 0x0040a043,
  CodeMeaning: 0x00080104,
  ValueType: 0x0040a040,
  TextValue: 0x0040a160,
  RelationshipType: 0x0040a010,
  NumericValue: 0x0040a30a,
  MeasuredValueSequence: 0x0040a300,
  MeasurementUnitsCodeSequence: 0x004008ea,
  CodeValue: 0x00080100,
  PersonName: 0x0040a123,
  DateTime: 0x0040a120,
  Date: 0x0040a121,
  ConceptCodeSequence: 0x0040a168,
  EncapsulatedDocument: 0x00420011,
  MIMETypeOfEncapsulatedDocument: 0x00420012,
  DocumentTitle: 0x00420010,
  PatientIdentityRemoved: 0x00120062,
  DeidentificationMethod: 0x00120063,
  LongitudinalTemporalInformationModified: 0x00280303,
  ItemTag: 0xfffee000,
  ItemDelim: 0xfffee00d,
  SeqDelim: 0xfffee0dd,
} as const;
