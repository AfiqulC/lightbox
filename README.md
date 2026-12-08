# Lightbox Viewer

Website: **https://lightboxviewer.co.uk**

A free, open-source DICOM viewer for teaching and home use, with PACS-style tools, anonymisation, MPR, 3D, PET/CT fusion, real teaching cases, quiz mode, case notes and a semi-automatic lesion volume tool.

**Not for diagnostic use.** Everything runs in the browser: scans and notes stay on the computer that opens them and are never uploaded.

- **Download** for Mac or Windows from the [latest release](https://github.com/AfiqulC/lightbox/releases/latest), or use it in your browser.
- **Licence:** MIT (see `LICENSE`). Teaching cases are CC BY, credited in `scripts/cases/README.md` and on the website.

## Website

- `site/` is the website: plain HTML pages (`index.html`, `download.html`, `privacy.html`, `terms.html`, `open-source.html`, `404.html`) with `css/site.css`, `js/site.js`, self-hosted fonts and screenshots in `img/`. Edit the HTML directly; the header and footer are repeated in each page.
- Custom domain `lightboxviewer.co.uk` is set in the repository's Settings → Pages (no CNAME file is needed with Actions deployment). `.github/workflows/pages.yml` publishes it on GitHub Pages on every push to `main` that touches the site or the app, with the browser version of the app at `/app/`.
- Download buttons point at `releases/latest/download/<file>`, so installer file names have no version number (set in `package.json` under `build`).
- No cookies, analytics or third-party requests, on the site or in the app. Keep it that way, or update `site/privacy.html` first.

## For Claude (or anyone picking this up)

- Stack: Vite + TypeScript, plain DOM, canvas 2D, WebGL2 for 3D. Custom DICOM parser in `src/dicom/`. JPEG-LS and JPEG 2000 decoders ship as JS in `public/codecs/`.
- Build: `npm install`, then `npx tsc --noEmit && npx vite build`. The app is in `dist/`.
- Try it locally: `npx vite preview --port 4173`.
- Published as a Claude artifact ("Lightbox DICOM Viewer"). Republish every file in `dist/`. The host does not serve `.zip` or `.dcm` files, so teaching cases are ZIPs wrapped as base64 JS modules (`scripts/cases/tojs.mjs`).
- Teaching cases: `src/cases.ts` holds the descriptions, `public/cases/` the data. `scripts/cases/README.md` lists the sources: The Cancer Imaging Archive via NCI Imaging Data Commons, CC BY licences, with collection, patient and DOI for each case.

## Desktop app (Mac and Windows)

- Electron wrapper in `desktop/`. It serves `dist/` over a private `app://` scheme and blocks all internet requests from the viewer. The one exception is the optional update check (`desktop/preload.cjs` and the `lb:latest-version` handler), which asks the GitHub API for the latest release number in a separate session.
- Try it locally with `npm run desktop`. Build installers for the current computer with `npm run dist` (output in `release/`).
- Releases: bumping `version` in `package.json` and pushing to `main` runs `.github/workflows/desktop.yml` (it can also be run by hand from the Actions tab). That builds the Mac `.dmg` files (Apple chip and Intel) and the Windows `.exe` on GitHub's machines and attaches them to a GitHub Release tagged `v<version>`.
- The installers are not code-signed: the Mac build only has an ad-hoc signature (`desktop/adhoc-sign.cjs`), so macOS and Windows show a warning on first launch. The Release notes explain how to get past it. Removing the warning needs an Apple Developer ID (notarised) and a Windows code-signing certificate.

## Main source files

| File | What it does |
| --- | --- |
| `src/main.ts` | App shell: toolbar, study browser, cases, quiz, notes, layouts, shortcuts |
| `src/viewport.ts` | One image viewport: drawing, tools, measurements, outlines, fusion |
| `src/model.ts` | Studies, series and images from DICOM files |
| `src/volume.ts`, `src/vr.ts` | 3D volume, MPR resampling, WebGL volume rendering |
| `src/seg.ts` | DICOM Segmentation (expert outlines) |
| `src/grow.ts` | Lesion volume by region growing |
| `src/anon.ts` | Anonymisation |
| `src/casenotes.ts`, `src/protocols.ts`, `src/present.ts` | Case notes, saved layouts, presenting mode |
