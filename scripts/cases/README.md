# Teaching cases

The scans in `public/cases/` come from public, de-identified collections in The Cancer Imaging Archive,
downloaded from the NCI Imaging Data Commons open bucket (`idc-open-data`), under CC BY licences.

| Case | Collection / patient | DOI | Licence |
|---|---|---|---|
| Lung adenocarcinoma PET/CT | Lung-PET-CT-Dx, Lung_Dx-A0218 | 10.7937/TCIA.2020.NNC2-0461 | CC BY 4.0 |
| Renal mass, multiphase CT | C4KC-KiTS, KiTS-00010 | 10.7937/TCIA.2019.IX49E8NX | CC BY 3.0 |
| Frontal glioma, pre/intra-op MRI | ReMIND, ReMIND-002 | 10.7937/3RAG-D070 | CC BY 4.0 |
| COVID-19 chest X-rays | COVID-19-NY-SBU, A876694 | 10.7937/TCIA.BBAG-2923 | CC BY 4.0 |

Rebuild: `python fetch.py <crdc_series_uuid> dl/<name>` for each series, then
`python pack.py out.zip spec_<case>.json` (needs pydicom, numpy and pyjpegls). The packer removes private
tags, re-encodes pixels losslessly as JPEG-LS and, where the spec says so, keeps a subset of slices or halves
the resolution. Series UUIDs: lung CT 9ed7a9fb-f4c1-4079-9bdc-9c7c8da66206, PET fbfcd900-0ccd-48e4-8111-54ede82feb5c;
kidney arterial 2d973da7-92c1-41df-8e49-d4918f396cce, late f3beef3e-c091-48dc-a948-f41b9a42b6e9;
brain T1C aa720def-5b45-4e80-96f3-7a051e36b213, T2 e0b77415-8f97-47e3-a45d-0763ccf942ad,
intra-op T1C bb6dc090-56c2-4327-92e3-3861e8170274; X-rays 76354ae5-ba91-401e-8e28-b65a6b256472 and
ddca4968-2cac-4b28-b89a-1b65e085485c.
