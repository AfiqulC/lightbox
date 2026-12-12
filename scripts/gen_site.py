#!/usr/bin/env python3
"""Writes the Lightbox Viewer website pages into site/. Shared header and footer, plain HTML out.
Run from anywhere:  python3 scripts/gen_site.py   (then commit the changes in site/)."""
import os, html

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'site')
REPO = 'https://github.com/AfiqulC/lightbox'
REL = REPO + '/releases/latest/download/'
UPDATED = '12 December 2026'
SITE = 'https://lightboxviewer.co.uk/'
STORE = 'https://apps.microsoft.com/detail/9pc9jscqbmbg'   # Microsoft Store listing
import json
PKG = json.load(open(os.path.join(ROOT, 'package.json')))
VERSION = PKG['version']
TODAY = '2026-12-12'
ORG = {'@type': 'Organization', '@id': SITE + '#org', 'name': 'Lightbox Viewer', 'url': SITE,
       'logo': SITE + 'img/logo-512.png', 'sameAs': [REPO, STORE]}
SITEMAP = []   # (path, lastmod, priority) filled in by page()

MARK = ('<svg viewBox="0 0 64 64" aria-hidden="true">'
        '<rect x="11" y="13" width="9" height="38" rx="2.5" fill="#3a4652"/>'
        '<rect x="22" y="13" width="9" height="38" rx="2.5" fill="#5d7488"/>'
        '<rect x="33" y="13" width="9" height="38" rx="2.5" fill="#9cc3df"/>'
        '<rect x="44" y="13" width="9" height="38" rx="2.5" fill="#6cc4ff"/></svg>')
FAV = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E"
       "%3Crect x='1' y='1' width='62' height='62' rx='14' fill='%231a2027'/%3E"
       "%3Crect x='11' y='13' width='9' height='38' rx='2.5' fill='%232a343e'/%3E"
       "%3Crect x='22' y='13' width='9' height='38' rx='2.5' fill='%234d6275'/%3E"
       "%3Crect x='33' y='13' width='9' height='38' rx='2.5' fill='%238db7d6'/%3E"
       "%3Crect x='44' y='13' width='9' height='38' rx='2.5' fill='%236cc4ff'/%3E%3C/svg%3E")

I = {  # small line icons
  'apple': '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.4 12.7c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.8-.8-3-.8c-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.3-2.6 1.3-2.6s-2.5-1-2.5-3.8zM14.1 5.9c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z"/></svg>',
  'windows': '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.5l7.4-1v7.1H3zM11.3 4.4L21 3v8.6h-9.7zM3 12.4h7.4v7.1L3 18.5zM11.3 12.4H21V21l-9.7-1.4z"/></svg>',
  'globe': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/></svg>',
  'download': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  'github': '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 00-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 015 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.3 4.7-4.6 4.9.4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0012 2z"/></svg>',
  'free': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0l-7.2-7.2A2 2 0 013 12V5a2 2 0 012-2h7a2 2 0 011.4.6l7.2 7.2a2 2 0 010 2.6z"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>',
  'code': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
  'lock': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>',
  'layers': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  'ruler': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17L17 4l3 3L7 20z"/><path d="M8 13l2 2M11 10l2 2M14 7l2 2"/></svg>',
  'cube': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>',
  'mask': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/><path d="M3 3l18 18"/></svg>',
  'grad': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/></svg>',
  'file': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6"/></svg>',
  'warn': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>',
}

NAV = [('index.html#features', 'Features'), ('teaching-cases.html', 'Teaching cases'), ('guides.html', 'Guides'), ('open-source.html', 'Open source')]

def crumbs_ld(crumbs):
    return {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': i + 1, 'name': n, 'item': SITE + u} for i, (n, u) in enumerate(crumbs)]}

def page(fname, title, desc, body, current='', ld=None, crumbs=None, noindex=False, prio='0.5', og_alt='Lightbox Viewer showing a CT scan in axial, coronal and sagittal views'):
    base = '\n<base href="/">' if fname == '404.html' else ''
    cur = ' aria-current="page"'
    nav = ''.join(f'<a href="{h}"{cur if current == lbl else ""}>{lbl}</a>' for h, lbl in NAV)
    url = SITE + ('' if fname == 'index.html' else fname)
    graph = list(ld or [])
    if crumbs: graph.append(crumbs_ld(crumbs))
    ldjson = ''.join(f'\n<script type="application/ld+json">{json.dumps(g, ensure_ascii=False, separators=(",", ":"))}</script>' for g in graph)
    robots = 'noindex,follow' if noindex else 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'
    if not noindex: SITEMAP.append((fname, TODAY, prio))
    t, d = html.escape(title), html.escape(desc)
    doc = f'''<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{t}</title>
<meta name="description" content="{d}">
<meta name="robots" content="{robots}">
<meta name="theme-color" content="#0b0d0f">
<meta name="author" content="The Lightbox Viewer project">
<link rel="canonical" href="{url}">
<link rel="alternate" hreflang="en-gb" href="{url}">
<link rel="alternate" hreflang="x-default" href="{url}">{base}
<meta property="og:site_name" content="Lightbox Viewer">
<meta property="og:locale" content="en_GB">
<meta property="og:type" content="website">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}img/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{html.escape(og_alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}">
<meta name="twitter:image" content="{SITE}img/og.jpg">
<link rel="icon" type="image/svg+xml" href="{FAV}">
<link rel="apple-touch-icon" href="img/apple-touch-icon.png">
<link rel="preload" href="fonts/inter-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/inter-tight-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="css/site.css">{ldjson}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="index.html" aria-label="Lightbox Viewer home">{MARK}<span>Lightbox <em>Viewer</em></span></a>
    <nav class="nav" aria-label="Main">{nav}<a class="btn primary sm" href="download.html">Download</a></nav>
  </div>
</header>
<main id="main">
{body}
</main>
<footer class="foot">
  <div class="wrap">
    <div class="grid">
      <div>
        <a class="brand" href="index.html">{MARK}<span>Lightbox <em>Viewer</em></span></a>
        <p class="small">A free, open-source DICOM viewer for teaching, learning and research. Not a medical device and not for diagnostic use.</p>
      </div>
      <div><h4>Product</h4><ul>
        <li><a href="download.html">Download</a></li>
        <li><a href="app/">Open in your browser</a></li>
        <li><a href="index.html#features">Features</a></li>
        <li><a href="teaching-cases.html">Teaching cases</a></li>
        <li><a href="guides.html">Guides</a></li>
      </ul></div>
      <div><h4>Guides</h4><ul>
        <li><a href="how-to-open-a-dicom-file.html">Open a DICOM file</a></li>
        <li><a href="free-dicom-viewer-mac.html">DICOM viewer for Mac</a></li>
        <li><a href="free-dicom-viewer-windows.html">DICOM viewer for Windows</a></li>
        <li><a href="online-dicom-viewer.html">Online DICOM viewer</a></li>
        <li><a href="what-is-dicom.html">What is DICOM?</a></li>
      </ul></div>
      <div><h4>Open source</h4><ul>
        <li><a href="{REPO}">Source code on GitHub</a></li>
        <li><a href="{REPO}/issues">Report a problem</a></li>
        <li><a href="{REPO}/releases">All releases</a></li>
        <li><a href="open-source.html">Licence and credits</a></li>
      </ul></div>
      <div><h4>Legal</h4><ul>
        <li><a href="privacy.html">Privacy policy</a></li>
        <li><a href="privacy.html#cookies">Cookies</a></li>
        <li><a href="terms.html">Terms of use</a></li>
        <li><a href="terms.html#medical">Medical disclaimer</a></li>
      </ul></div>
    </div>
    <div class="legal">
      <span>© 2026 The Lightbox Viewer project. Released under the MIT licence.</span>
      <span>No cookies. No tracking. No adverts.</span>
    </div>
  </div>
</footer>
<script src="js/site.js" defer></script>
</body>
</html>
'''
    with open(os.path.join(OUT, fname), 'w') as f:
        f.write(doc)

def dl_buttons(center=False):
    return f'''<div class="btns" data-dl>
      <a class="btn primary" data-os="mac" href="download.html#mac">{I['apple']}<span>Download for Mac</span></a>
      <a class="btn primary" data-os="store" href="{STORE}" rel="noopener">{I['windows']}<span>Get it from Microsoft Store</span></a>
      <a class="btn primary" data-os="win" href="{REL}Lightbox-Viewer-Setup.exe">{I['windows']}<span>Download for Windows</span></a>
      <a class="btn" href="app/">{I['globe']}<span>Open in your browser</span></a>
    </div>'''


FAQ = [
 ('Is it really free?', '<p>Yes. There is no paid version, no subscription and no advertising. The project is open source under the MIT licence, which also lets you use it in teaching, research or your own projects.</p>'),
 ('Is Lightbox Viewer a free DICOM viewer for Windows and Mac?', f'<p>Yes. On Windows you can <a href="{STORE}">get it from the Microsoft Store</a> or download the installer. On Mac there are downloads for Apple chip and Intel. There is also a <a href="app/">browser version</a> that works on any modern computer.</p>'),
 ('Where do my scans go?', '<p>Nowhere. Files are read and displayed on your own computer. The desktop app blocks the viewer from the internet, and the browser version processes everything inside your browser without sending images to a server. See the <a href="privacy.html">privacy policy</a> for the details.</p>'),
 ('Can I use it to report or diagnose scans?', '<p>No. Lightbox Viewer is not a medical device and has not been assessed or registered as one. Use an approved clinical system for patient care. Lightbox Viewer is for learning, teaching, research and looking at your own images out of interest.</p>'),
 ('Why does my Mac or Windows PC show a warning when I first open it?', '<p>The Microsoft Store version of the Windows app has no warning at all, because Microsoft checks it. The direct downloads are not yet signed with a paid Apple or Microsoft developer certificate, so your computer can\'t confirm who made them. The <a href="download.html#first-launch">download page</a> explains how to open the app the first time. You only need to do it once.</p><p>Because the code is open source, anyone can check exactly what the app does, and the installers are built in public on GitHub from that code.</p>'),
 ('Do I need to install anything?', '<p>No. You can <a href="app/">open Lightbox Viewer in your browser</a> on any modern computer. The desktop app adds offline use, a dock or taskbar icon and works without an internet connection.</p>'),
 ('Can I open a CT or MRI scan from a CD?', '<p>Yes. Copy the disc to your computer, or open the folder from the disc, and drag it into Lightbox Viewer. It reads folders, ZIP files and DICOMDIR. See <a href="open-ct-mri-scan-cd.html">how to open a scan from a CD</a>.</p>'),
 ('What about Linux?', f'<p>The browser version works on Linux. You can also build the desktop app from the <a href="{REPO}">source code</a>.</p>'),
 ('How can I help or report a bug?', f'<p>Open an issue on <a href="{REPO}/issues">GitHub</a>. Please never include real patient information or identifiable images in an issue, because issues are public.</p>'),
]
import re as _re
def faq_ld():
    return {'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [
        {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': _re.sub(r'<[^>]+>', '', a)}} for q, a in FAQ]}
faq_html = ''.join(f'\n      <details><summary>{q}</summary>{a}</details>' for q, a in FAQ)

# ---------------- home ----------------
home = f'''
<section class="hero">
  <div class="wrap">
    <div class="eyebrow"><span>Free forever</span><span>Open source</span><span>Nothing uploaded</span></div>
    <h1>Free DICOM viewer for learning radiology</h1>
    <p class="lede">Open CT, MRI, PET and X-ray scans on your own computer. Scroll, window, measure, reformat in 3D and teach with real cases. No price, no account, and every line of code is public.</p>
    {dl_buttons()}
    <p class="meta">Mac (Apple chip and Intel), Windows (Microsoft Store) and browser · MIT licence · Not for diagnostic use</p>
    <figure class="shot"><img src="img/viewer.jpg" width="2000" height="1222" alt="Lightbox Viewer showing a contrast CT of the abdomen in two phases side by side, with a kidney mass outlined in pink" fetchpriority="high"></figure>
    <p class="caption">A real, anonymised kidney cancer case from the built-in teaching library, with the expert outlines revealed.</p>
  </div>
</section>

<section class="band" id="why">
  <div class="wrap">
    <div class="head center">
      <span class="kicker">Why Lightbox Viewer</span>
      <h2>Free, open and private by design</h2>
      <p>Most good DICOM viewers cost money, need a hospital login, or send your scans to someone's server. This one doesn't.</p>
    </div>
    <div class="pillars">
      <div class="pillar">
        <div class="ic">{I['free']}</div>
        <h3>Completely free</h3>
        <p>Not a trial and not a "lite" version. Every feature is free for students, teachers, clinicians and hobbyists.</p>
        <ul><li>No price, ever</li><li>No account or sign-up</li><li>No adverts</li></ul>
      </div>
      <div class="pillar">
        <div class="ic">{I['code']}</div>
        <h3>Open source</h3>
        <p>The full source code is on GitHub under the MIT licence. Read it, check it, change it, or build your own version.</p>
        <ul><li>MIT licence</li><li>Every change is public</li><li>Contributions welcome</li></ul>
      </div>
      <div class="pillar">
        <div class="ic">{I['lock']}</div>
        <h3>Your scans stay with you</h3>
        <p>Images are opened and processed on your own computer. They are never uploaded, to us or to anyone else.</p>
        <ul><li>Desktop app works fully offline</li><li>No cookies or analytics</li><li>Built-in anonymiser</li></ul>
      </div>
    </div>
  </div>
</section>

<section id="features">
  <div class="wrap">
    <div class="head">
      <span class="kicker">Features</span>
      <h2>A proper workstation, without the workstation</h2>
      <p>The tools you'd expect from a radiology viewer, in a calm interface that's quick to learn.</p>
    </div>
    <div class="features">
      <div class="feature"><h3>{I['layers']}Read scans</h3><p>Scroll stacks, window and level with CT presets, zoom, pan, magnify and play cine loops. Show up to 12 series at once with linked scrolling, and compare a study with an earlier one.</p></div>
      <div class="feature"><h3>{I['ruler']}Measure</h3><p>Length, angle, Cobb angle, point value, and ellipse, rectangle or freehand regions with mean and HU. A semi-automatic tool estimates lesion volume in 3D.</p></div>
      <div class="feature"><h3>{I['cube']}MPR and 3D</h3><p>Reformat into axial, coronal and sagittal planes with a draggable crosshair and oblique angles. Thick-slab MIP, 3D volume rendering presets and PET/CT fusion.</p></div>
      <div class="feature"><h3>{I['mask']}Anonymise and export</h3><p>Strip names, IDs and dates using the DICOM basic de-identification profile before you share. Export images, videos, DICOM files or a whole teaching case.</p></div>
      <div class="feature"><h3>{I['grad']}Teach</h3><p>Real anonymised cases, expert outlines you can reveal, quiz mode, case notes, a presenting mode with laser pointer and pen, and a teaching mode that hides patient details.</p></div>
      <div class="feature"><h3>{I['file']}Opens real-world files</h3><p>Single files, folders, ZIPs and DICOMDIR. Uncompressed, JPEG, JPEG-LS and JPEG 2000 images, multi-frame ultrasound and angiography, and DICOM SEG outlines.</p></div>
    </div>
  </div>
</section>

<section class="band" id="teaching">
  <div class="wrap split">
    <div class="text">
      <span class="kicker">Built for teaching</span>
      <h2>Learn from real cases</h2>
      <ul class="ticks">
        <li><b>Seven real teaching cases</b>, from lung cancer on PET/CT to a glioma before and during surgery, from public research archives.</li>
        <li><b>Reveal findings</b> to show expert outlines of tumours and organs, with their volumes.</li>
        <li><b>Quiz mode</b> asks you to click on the abnormality, then tells you how close you were.</li>
        <li><b>Case notes</b> keep a diagnosis, history and teaching points with each study, and export as an anonymised case file.</li>
        <li><b>Presenting mode</b> adds a laser pointer and a fading pen for lectures and tutorials.</li>
      </ul>
    </div>
    <figure class="shot"><img src="img/teaching.jpg" width="2000" height="1222" alt="A brain MRI teaching case with three sequences side by side and a case card with the history and buttons to reveal findings or start a quiz" loading="lazy"></figure>
  </div>
</section>

<section>
  <div class="wrap split flip">
    <div class="text">
      <span class="kicker">MPR and 3D</span>
      <h2>See anatomy from every angle</h2>
      <p style="margin-top:14px;color:var(--muted);font-size:18px">One click turns a CT or MRI stack into axial, coronal and sagittal views with a live 3D rendering beside them.</p>
      <ul class="ticks">
        <li><b>Drag the crosshair lines</b> to move through the volume, or tilt them for oblique planes.</li>
        <li><b>Thick slabs</b> with maximum, minimum or average intensity projection.</li>
        <li><b>3D presets</b> for bone, skin, contrast-filled vessels and lung airways, with cropping and brightness controls.</li>
      </ul>
    </div>
    <figure class="shot"><img src="img/mpr.jpg" width="2000" height="1222" alt="Abdominal CT shown as axial, coronal and sagittal reformats with coloured crosshair lines, and a 3D rendering of the kidneys and blood vessels" loading="lazy"></figure>
  </div>
</section>

<section class="band" id="guides">
  <div class="wrap">
    <div class="head center"><span class="kicker">Guides</span><h2>New to DICOM?</h2>
      <p>Plain-English help for opening, understanding and teaching with medical scans.</p></div>
    <div class="guides-grid">
      <a href="how-to-open-a-dicom-file.html"><h3>How to open a DICOM file</h3><p>Files, folders, ZIPs and discs, on Windows, Mac or in a browser.</p></a>
      <a href="what-is-dicom.html"><h3>What is DICOM?</h3><p>What is inside a .dcm file and why one scan is many files.</p></a>
      <a href="ct-windowing-guide.html"><h3>CT windowing explained</h3><p>Window width, level and the common presets.</p></a>
      <a href="teaching-cases.html"><h3>Teaching cases</h3><p>Seven real cases with quiz mode and revealable outlines.</p></a>
    </div>
    <p class="center" style="text-align:center"><a href="guides.html">See all guides</a></p>
  </div>
</section>

<section class="tight">
  <div class="wrap">
    <div class="notice">{I['warn']}<p><b>Not for diagnostic use.</b> Lightbox Viewer is a teaching and research tool. It is not a medical device and must not be used to diagnose, treat or make decisions about patients. <a href="terms.html#medical">Read the medical disclaimer</a>.</p></div>
  </div>
</section>

<section id="faq">
  <div class="wrap">
    <div class="head center"><span class="kicker">Questions</span><h2>Frequently asked questions</h2></div>
    <div class="faq">{faq_html}
    </div>
  </div>
</section>

<section class="tight" id="get">
  <div class="wrap">
    <div class="cta">
      <h2>Start looking at scans in a minute</h2>
      <p>Download the app, or open it straight in your browser. Free, open source and private.</p>
      {dl_buttons()}
    </div>
  </div>
</section>
'''
APP_LD = {'@context': 'https://schema.org', '@type': 'SoftwareApplication', 'name': 'Lightbox Viewer',
  'applicationCategory': 'MedicalApplication', 'applicationSubCategory': 'DICOM viewer', 'operatingSystem': 'Windows 10, Windows 11, macOS 11 or later, Web browser',
  'softwareVersion': VERSION, 'license': 'https://opensource.org/license/mit', 'isAccessibleForFree': True,
  'description': 'A free, open-source DICOM viewer for learning radiology. Opens CT, MRI, PET and X-ray scans on your own computer with MPR, 3D, measurements, anonymisation and teaching cases.',
  'url': SITE, 'image': SITE + 'img/og.jpg', 'screenshot': SITE + 'img/viewer.jpg',
  'downloadUrl': SITE + 'download.html', 'installUrl': STORE, 'sameAs': [REPO, STORE],
  'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'GBP'},
  'publisher': {'@id': SITE + '#org'}}
SITE_LD = {'@context': 'https://schema.org', '@type': 'WebSite', 'name': 'Lightbox Viewer', 'url': SITE, 'inLanguage': 'en-GB', 'publisher': {'@id': SITE + '#org'}}
page('index.html', 'Free DICOM Viewer for Mac, Windows & Web | Lightbox Viewer',
     'Lightbox Viewer is a free, open-source DICOM viewer for Mac, Windows and your browser. Open CT, MRI, PET and X-ray scans, use MPR and 3D, and learn from real cases. Nothing is uploaded.',
     home, ld=[dict(ORG, **{'@context': 'https://schema.org'}), SITE_LD, APP_LD, faq_ld()], prio='1.0')

# ---------------- download ----------------
download = f'''
<section class="hero" style="padding-bottom:24px">
  <div class="wrap">
    <div class="eyebrow"><span>Free</span><span>Open source</span><span>Works offline</span></div>
    <h1>Download Lightbox Viewer</h1>
    <p class="lede">Choose your computer. The download is the latest release, built in public on GitHub from the source code.</p>
  </div>
</section>
<section class="tight" style="padding-top:24px">
  <div class="wrap">
    <div class="dl">
      <div class="card" id="mac" data-card="mac-arm">
        <h3>{I['apple']}Mac with Apple chip</h3>
        <p>M1, M2, M3, M4 and later. macOS 11 Big Sur or newer.</p>
        <div class="btns"><a class="btn primary" href="{REL}Lightbox-Viewer-Mac-arm64.dmg">{I['download']}<span>Download .dmg</span></a></div>
      </div>
      <div class="card" data-card="mac-intel">
        <h3>{I['apple']}Mac with Intel chip</h3>
        <p>Older Intel Macs. macOS 11 Big Sur or newer.</p>
        <div class="btns"><a class="btn primary" href="{REL}Lightbox-Viewer-Mac-x64.dmg">{I['download']}<span>Download .dmg</span></a></div>
      </div>
      <div class="card" id="windows" data-card="win">
        <h3>{I['windows']}Windows</h3>
        <p>Windows 10 or 11, 64-bit. The Microsoft Store version updates itself and opens without any warning.</p>
        <div class="btns"><a class="btn primary" href="{STORE}" rel="noopener">{I['windows']}<span>Get it from Microsoft Store</span></a><a class="btn" href="{REL}Lightbox-Viewer-Setup.exe">{I['download']}<span>Download installer (.exe)</span></a></div>
      </div>
    </div>
    <p class="caption" style="margin-top:20px">Not sure which Mac you have? Open the Apple menu and choose <b>About This Mac</b>. "Chip: Apple M…" means Apple chip; "Processor: Intel" means Intel.</p>
    <p class="caption">Older versions and release notes are on <a href="{REPO}/releases">GitHub releases</a>. Prefer not to install? <a href="app/">Open Lightbox Viewer in your browser</a>.</p>
  </div>
</section>
<section class="tight" id="first-launch">
  <div class="wrap">
    <div class="head"><span class="kicker">First launch</span><h2>Opening the app the first time</h2>
      <p>The installers aren't yet signed with a paid Apple or Microsoft developer certificate, so your computer shows a warning the first time. That's expected for small open-source projects. You only need to do this once per version. <b>On Windows you can skip this by installing from the <a href="{STORE}">Microsoft Store</a>.</b></p></div>
    <div class="cols2">
      <div class="box"><h3>Mac</h3><ol class="steps">
        <li>Open the downloaded <b>.dmg</b> and drag <b>Lightbox Viewer</b> into <b>Applications</b>.</li>
        <li>Open the app. macOS says it can't verify that it's free of malware. Click <b>Done</b>.</li>
        <li>Open <b>System Settings → Privacy &amp; Security</b>, scroll down and click <b>Open Anyway</b> next to Lightbox Viewer.</li>
        <li>Enter your Mac password and click <b>Open</b>.</li>
      </ol></div>
      <div class="box"><h3>Windows</h3><ol class="steps">
        <li>Easiest: install from the <a href="{STORE}">Microsoft Store</a> and skip the rest. Otherwise run <b>Lightbox-Viewer-Setup.exe</b>.</li>
        <li>If a blue <b>Windows protected your PC</b> box appears, click <b>More info</b>, then <b>Run anyway</b>.</li>
        <li>Follow the installer. Lightbox Viewer appears in the Start menu.</li>
      </ol></div>
    </div>
  </div>
</section>
<section class="tight">
  <div class="wrap">
    <div class="notice">{I['warn']}<p><b>Not for diagnostic use.</b> By downloading you agree to the <a href="terms.html">terms of use</a>. Lightbox Viewer is not a medical device.</p></div>
  </div>
</section>
'''
page('download.html', 'Download Lightbox Viewer: free DICOM viewer for Mac and Windows',
     'Download the free, open-source Lightbox Viewer DICOM viewer for Mac (Apple chip and Intel) or Windows (Microsoft Store), or open it in your browser.',
     download, current='Download', prio='0.9', crumbs=[('Home', ''), ('Download', 'download.html')])

# ---------------- privacy ----------------
privacy = f'''
<article class="prose">
  <h1>Privacy policy</h1>
  <p class="updated">Last updated {UPDATED}</p>
  <div class="summary"><strong>In short</strong><ul>
    <li>We don't collect any personal information. There are no accounts, cookies, analytics or adverts.</li>
    <li>Scans you open are processed on your own device and never uploaded to us or anyone else.</li>
    <li>This website and the downloads are hosted by GitHub, which keeps standard server logs.</li>
  </ul></div>
  <ul class="toc">
    <li><a href="#who">Who we are</a></li><li><a href="#app">The app</a></li><li><a href="#website">This website</a></li>
    <li><a href="#cookies">Cookies</a></li><li><a href="#github">GitHub</a></li><li><a href="#patients">Patient data</a></li><li><a href="#rights">Your rights</a></li>
  </ul>

  <h2 id="who">Who we are</h2>
  <p>Lightbox Viewer is a free, open-source project ("we", "us"). This policy covers this website and the Lightbox Viewer apps: the desktop app for Mac and Windows and the version that runs in your web browser.</p>
  <p>You can contact us by opening an issue on <a href="{REPO}/issues">GitHub</a>. Please don't put personal or medical information in an issue, because issues are public. If you need to raise something privately, open an issue asking for a private contact and we'll arrange one.</p>

  <h2 id="app">The Lightbox Viewer app</h2>
  <p><strong>Your images never leave your device.</strong> When you open a scan, the app reads it and displays it on your own computer. We don't receive your images, your notes, your measurements, or information about how you use the app.</p>
  <h3>Desktop app</h3>
  <p>The desktop app blocks the viewer from connecting to the internet. It doesn't send crash reports or collect usage statistics.</p>
  <p><strong>Update check.</strong> Once a day, the desktop app asks GitHub for the number of the newest version, so it can tell you when an update is available. This request goes to GitHub's public API (api.github.com) and contains nothing about you, your scans or how you use the app. Like any internet request, GitHub sees your IP address; their <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">privacy statement</a> explains how they handle it. You can switch this off in Settings, under "Tell me when a new version is available". Nothing is downloaded or installed automatically: if you choose Download, the download page opens in your normal web browser.</p>
  <p><strong>Microsoft Store version.</strong> If you install Lightbox Viewer from the Microsoft Store, the app makes no update request at all, because the Store handles updates. Microsoft's own privacy statement covers your use of the Store.</p>
  <p>Links you click, such as "Lightbox Viewer website" in the Help menu, also open in your normal web browser.</p>
  <h3>Browser version</h3>
  <p>The browser version is a web page that runs entirely inside your browser. Files you open are read by your browser and are not sent to a server. When you open one of the built-in teaching cases, your browser downloads that case from this website.</p>
  <h3>What is stored on your device</h3>
  <p>Both versions can store information locally, on your own device only:</p>
  <ul>
    <li>studies you open, if "Keep opened studies on this computer" is switched on (it is on by default), so they're there next time;</li>
    <li>your case notes, report text, saved layouts, key images, window presets and settings.</li>
  </ul>
  <p>This uses your browser's or the app's local storage (IndexedDB and localStorage). We can't see it. You can remove it at any time: delete studies from the study list, switch off "Keep opened studies" in Settings, or clear this site's data in your browser settings. Updating or uninstalling the desktop app keeps your library; to remove it completely, delete the "Lightbox" folder in your user's Application Support folder (Mac) or AppData\\Roaming folder (Windows).</p>
  <h3>Library backups</h3>
  <p>Settings lets you back up your library to a ZIP file. The file is saved wherever you choose, such as your own computer, an external drive or a cloud storage service you use. We never receive it. A backup contains the scans in your library with their patient details as stored, so keep it as safely as the original scans. Restoring a backup reads it on your device only.</p>

  <h2 id="website">This website</h2>
  <p>This website is a set of static pages. It has no contact forms, no sign-in, no analytics and no third-party scripts. The fonts are served from this site, so your browser doesn't contact font services such as Google Fonts.</p>
  <p>The website is hosted by GitHub Pages, a service of GitHub, Inc. Like any web host, GitHub's servers receive your IP address and basic technical information (such as browser type) when you visit, and GitHub may log these for security and to run the service. We don't have access to these logs. See the <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub General Privacy Statement</a> and <a href="https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages#data-collection">GitHub Pages data collection</a>.</p>

  <h2 id="cookies">Cookies</h2>
  <p>We don't use cookies, on this website or in the apps. There is no cookie banner because there is nothing to consent to. The local storage described above is used only to provide features you choose to use, on your own device, and is never read by us.</p>

  <h2 id="github">Downloads, source code and issues on GitHub</h2>
  <p>The installers are downloaded from GitHub Releases and the source code is hosted on GitHub. If you download a file, browse the code, or open an issue, GitHub processes your information under its own privacy statement. If you have a GitHub account, anything you post in an issue or discussion is public and linked to your account.</p>

  <h2 id="patients">Scans and patient information</h2>
  <p>You are responsible for making sure you have the right to view and use any scans you open, and for keeping patient information confidential. If you share images or case files, use the built-in anonymiser first and check the result, because no automatic anonymisation can catch every identifier, especially text burned into images. Never post identifiable patient information on GitHub.</p>

  <h2 id="rights">Your rights</h2>
  <p>Because we don't collect or hold personal data about you, there's normally nothing for us to give you access to, correct or delete. Data held by GitHub is controlled by GitHub, and you can exercise your rights with them directly.</p>
  <p>Under UK data protection law (the UK GDPR and the Data Protection Act 2018) you have the right to complain to the Information Commissioner's Office if you're unhappy with how your data has been handled: <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.</p>

  <h2>Children</h2>
  <p>Lightbox Viewer is intended for adults and students in education. We don't knowingly collect information from anyone, including children.</p>

  <h2>Changes to this policy</h2>
  <p>If the way Lightbox Viewer handles data ever changes, we'll update this page and the date at the top before the change takes effect. Every past version of this page is visible in the project's <a href="{REPO}/commits/main/site/privacy.html">public history on GitHub</a>.</p>
</article>
'''
page('privacy.html', 'Privacy policy · Lightbox Viewer',
     'Lightbox Viewer collects no personal data: no accounts, cookies, analytics or adverts. Scans stay on your device.', privacy, prio='0.3')

# ---------------- terms ----------------
terms = f'''
<article class="prose">
  <h1>Terms of use</h1>
  <p class="updated">Last updated {UPDATED}</p>
  <div class="summary"><strong>In short</strong><ul>
    <li>Lightbox Viewer is free and open source under the MIT licence. You can use it for anything that's legal.</li>
    <li>It is <strong>not a medical device</strong>. Don't use it to diagnose, treat or make decisions about patients.</li>
    <li>It comes with no warranty. Check anything important with an approved clinical system.</li>
  </ul></div>
  <ul class="toc"><li><a href="#licence">Licence</a></li><li><a href="#medical">Medical disclaimer</a></li><li><a href="#responsibilities">Your responsibilities</a></li><li><a href="#warranty">No warranty</a></li><li><a href="#cases">Teaching cases</a></li><li><a href="#law">Governing law</a></li></ul>

  <p>These terms apply to this website and to the Lightbox Viewer software (the desktop app and the browser version). By using them you accept these terms. If you don't accept them, please don't use the website or software.</p>

  <h2 id="licence">Licence</h2>
  <p>The Lightbox Viewer software is released under the <a href="open-source.html#licence">MIT licence</a>. You may use, copy, modify, merge, publish, distribute, sublicense and sell copies of it, provided the copyright notice and licence are included. If anything in these terms conflicts with the MIT licence in respect of the software, the MIT licence wins. Third-party components and the teaching cases are covered by their own licences, listed on the <a href="open-source.html">open-source page</a>.</p>

  <h2 id="medical">Medical disclaimer</h2>
  <p><strong>Lightbox Viewer is not a medical device.</strong> It is intended for education, teaching, research and personal interest only. It has not been assessed, registered or certified as a medical device by the MHRA or any other regulator, and it carries no UKCA or CE marking.</p>
  <ul>
    <li>Do not use it to diagnose, screen, monitor, treat or make any decision about the care of a patient, including yourself.</li>
    <li>Images may be displayed differently from a clinical system. Compression, reformatting, 3D rendering and colour maps can hide or create apparent findings.</li>
    <li>Measurements, volumes, HU values and the semi-automatic lesion tool are estimates. They may be wrong and must not be relied on.</li>
    <li>Teaching cases, outlines and quiz answers are for learning and may simplify or omit findings.</li>
  </ul>
  <p>If you have questions about your own scan, speak to the clinician who requested it or to the radiology department that performed it.</p>

  <h2 id="responsibilities">Your responsibilities</h2>
  <ul>
    <li>Only open scans you have the right to use, and follow the confidentiality rules that apply to you (for example your employer's or university's information governance policies, and UK data protection law).</li>
    <li>Anonymise images before sharing them, and check the result yourself. Automatic anonymisation cannot guarantee that every identifier is removed, especially text burned into the image.</li>
    <li>Don't post identifiable patient information on GitHub or anywhere public.</li>
  </ul>

  <h2 id="warranty">No warranty and limitation of liability</h2>
  <p>The software and website are provided "as is", without warranty of any kind, express or implied, including fitness for a particular purpose, accuracy, or freedom from errors. To the fullest extent permitted by law, the Lightbox Viewer project and its contributors are not liable for any loss or damage arising from using, or being unable to use, the software or website, including loss of data.</p>
  <p>Nothing in these terms limits or excludes liability that cannot be limited or excluded under the law of England and Wales, such as liability for death or personal injury caused by negligence, or for fraud.</p>

  <h2 id="cases">Teaching cases</h2>
  <p>The built-in teaching cases are de-identified scans from public collections in The Cancer Imaging Archive, shared under Creative Commons Attribution licences. You may reuse them under those licences, crediting the original collections as listed on the <a href="open-source.html#cases">open-source page</a>. Don't attempt to re-identify anyone from them.</p>

  <h2>Trademarks</h2>
  <p>DICOM® is the registered trademark of the National Electrical Manufacturers Association for its standards publications relating to digital communications of medical information. Mac and macOS are trademarks of Apple Inc. Windows is a trademark of Microsoft Corporation. Lightbox Viewer is not affiliated with or endorsed by these organisations.</p>

  <h2>Changes</h2>
  <p>We may update these terms. The date at the top shows the latest version, and every past version is in the project's <a href="{REPO}/commits/main/site/terms.html">public history on GitHub</a>.</p>

  <h2 id="law">Governing law</h2>
  <p>These terms are governed by the law of England and Wales, and the courts of England and Wales have jurisdiction. If you live elsewhere in the UK or in another country, you keep any rights your local consumer law gives you.</p>
</article>
'''
page('terms.html', 'Terms of use and medical disclaimer · Lightbox Viewer',
     'Terms of use for Lightbox Viewer, including the medical disclaimer: Lightbox Viewer is not a medical device and is not for diagnostic use.', terms, prio='0.3')

# ---------------- open source ----------------
cases = [
  ('Lung adenocarcinoma on PET/CT', 'Lung-PET-CT-Dx', '10.7937/TCIA.2020.NNC2-0461', 'CC BY 4.0'),
  ('Solid renal mass on multiphase CT', 'C4KC-KiTS', '10.7937/TCIA.2019.IX49E8NX', 'CC BY 3.0'),
  ('Frontal glioma: before and during surgery', 'ReMIND', '10.7937/3RAG-D070', 'CC BY 4.0'),
  ('Hepatocellular carcinoma on liver CT', 'HCC-TACE-Seg', '10.7937/TCIA.5FNA-0924', 'CC BY 4.0'),
  ('Adrenocortical carcinoma', 'Adrenal-ACC-Ki67-Seg', '10.7937/1FPG-VM46', 'CC BY 4.0'),
  ('Colorectal cancer metastases in the liver', 'Colorectal-Liver-Metastases', '10.7937/QXK2-QG03', 'CC BY 4.0'),
  ('COVID-19 pneumonia: chest X-rays 9 days apart', 'COVID-19-NY-SBU', '10.7937/TCIA.BBAG-2923', 'CC BY 4.0'),
]
case_rows = ''.join(f'<tr><td>{t}</td><td>{c}</td><td><a href="https://doi.org/{d}">{d}</a></td><td>{l}</td></tr>' for t, c, d, l in cases)
deps = [
  ('Electron', 'Desktop app shell (includes Chromium and Node.js)', 'MIT; Chromium and Node.js under their own open-source licences'),
  ('fflate', 'ZIP reading and writing', 'MIT'),
  ('@cornerstonejs/codec-charls (CharLS)', 'JPEG-LS image decoding', 'MIT; CharLS BSD-3-Clause'),
  ('@cornerstonejs/codec-openjpeg (OpenJPEG)', 'JPEG 2000 image decoding', 'MIT; OpenJPEG BSD-2-Clause'),
  ('jpeg-js', 'JPEG image decoding', 'BSD-3-Clause'),
  ('jpeg-lossless-decoder-js', 'Lossless JPEG decoding', 'MIT'),
  ('Inter and Inter Tight', 'Typefaces', 'SIL Open Font License 1.1'),
  ('Vite, TypeScript, electron-builder', 'Build tools (not shipped in the app)', 'MIT / Apache-2.0'),
]
dep_rows = ''.join(f'<tr><td>{n}</td><td>{u}</td><td>{l}</td></tr>' for n, u, l in deps)
mit = '''MIT License

Copyright (c) 2026 The Lightbox Viewer project

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
'''
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(ROOT, 'LICENSE'), 'w') as f: f.write(mit)
opensrc = f'''
<article class="prose">
  <h1>Open source</h1>
  <p class="updated">Lightbox Viewer is free software: the full source code is public, and you're free to use, study, change and share it.</p>
  <div class="btns" style="margin-top:24px"><a class="btn primary" href="{REPO}">{I['github']}<span>View the code on GitHub</span></a><a class="btn" href="{REPO}/issues">Report a problem or suggest a feature</a></div>
  <ul class="toc" style="margin-top:28px"><li><a href="#why">Why open source</a></li><li><a href="#contribute">Contributing</a></li><li><a href="#licence">Licence</a></li><li><a href="#third-party">Third-party software</a></li><li><a href="#cases">Teaching cases</a></li></ul>

  <h2 id="why">Why open source?</h2>
  <p>Medical images are sensitive. When the code is public, anyone can check that the app really does keep scans on your computer, and the installers are built automatically on GitHub from that same code. Open source also means Lightbox Viewer can't be taken away or put behind a paywall: if the project ever stopped, anyone could carry it on.</p>

  <h2 id="contribute">Contributing</h2>
  <p>Bug reports, ideas, teaching cases and code are all welcome. Start by <a href="{REPO}/issues">opening an issue</a> to describe what you'd like to change. Please never include real patient data or identifiable images.</p>
  <p>To build it yourself you need <a href="https://nodejs.org/">Node.js</a>. Then run <code>npm install</code> and <code>npm run dev</code> for the browser version, or <code>npm run desktop</code> for the desktop app. The README in the repository has more detail.</p>

  <h2 id="licence">Licence</h2>
  <p>Lightbox Viewer is released under the MIT licence:</p>
  <pre>{html.escape(mit)}</pre>

  <h2 id="third-party">Third-party software</h2>
  <p>Lightbox Viewer is built on these open-source projects. Thank you to their authors.</p>
  <div class="table-scroll"><table><thead><tr><th>Project</th><th>Used for</th><th>Licence</th></tr></thead><tbody>{dep_rows}</tbody></table></div>

  <h2 id="cases">Teaching cases</h2>
  <p>The teaching cases are de-identified scans from The Cancer Imaging Archive (TCIA), obtained through the NCI Imaging Data Commons. Some series were shortened or reduced in resolution and private tags were removed; the images were otherwise re-encoded without loss.</p>
  <div class="table-scroll"><table><thead><tr><th>Case</th><th>Collection</th><th>DOI</th><th>Licence</th></tr></thead><tbody>{case_rows}</tbody></table></div>
  <p>Clark K, Vendt B, Smith K, et al. The Cancer Imaging Archive (TCIA): maintaining and operating a public information repository. <em>Journal of Digital Imaging</em> 2013;26(6):1045–1057. <a href="https://doi.org/10.1007/s10278-013-9622-7">doi:10.1007/s10278-013-9622-7</a></p>
  <p>Fedorov A, Longabaugh WJR, Pot D, et al. National Cancer Institute Imaging Data Commons: toward transparency, reproducibility, and scalability in imaging artificial intelligence. <em>RadioGraphics</em> 2023;43(12):e230180. <a href="https://doi.org/10.1148/rg.230180">doi:10.1148/rg.230180</a></p>
</article>
'''
page('open-source.html', 'Open source, licence and credits · Lightbox Viewer',
     'Lightbox Viewer is open source under the MIT licence. Source code, how to contribute, third-party licences and teaching case credits.',
     opensrc, current='Open source', prio='0.6', crumbs=[('Home', ''), ('Open source', 'open-source.html')])

# ---------------- 404 ----------------
nf = '''
<section class="hero" style="padding:120px 0">
  <div class="wrap">
    <div class="eyebrow"><span>404</span></div>
    <h1>This page isn't here</h1>
    <p class="lede">It may have moved. Try the home page or the downloads.</p>
    <div class="btns"><a class="btn primary" href="index.html">Home</a><a class="btn" href="download.html">Download</a></div>
  </div>
</section>
'''
page('404.html', 'Page not found · Lightbox Viewer', 'Page not found.', nf, noindex=True)
exec(open(os.path.join(ROOT, 'scripts', 'guides.py')).read())

# ---------------- sitemap, robots, llms ----------------
SITEMAP.sort(key=lambda x: -float(x[2]))
with open(os.path.join(OUT, 'sitemap.xml'), 'w') as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
    for fn, lm, pr in SITEMAP:
        loc = SITE + ('' if fn == 'index.html' else fn)
        f.write(f'  <url><loc>{loc}</loc><lastmod>{lm}</lastmod><priority>{pr}</priority></url>\n')
    f.write('</urlset>\n')
with open(os.path.join(OUT, 'robots.txt'), 'w') as f:
    f.write(f'User-agent: *\nAllow: /\n\nSitemap: {SITE}sitemap.xml\n')
with open(os.path.join(OUT, 'llms.txt'), 'w') as f:
    f.write(LLMS)
print('ok', len(SITEMAP), 'pages in sitemap')
