# Guide pages. Executed by gen_site.py (shares its namespace: page, I, STORE, REPO, SITE, TODAY ...).

GUIDES = []   # (file, short title, one-line summary)

DISC = '<p class="small"><em>Lightbox Viewer is for teaching, learning and personal interest. It is not a medical device and must not be used to diagnose or make decisions about care. For your own health, ask the clinician who requested the scan.</em></p>'

def cta(text='Free, open source, and nothing is uploaded.'):
    return f'''<div class="guide-cta"><h2>Try Lightbox Viewer</h2><p>{text}</p>{dl_buttons()}</div>'''

def guide(fname, short, title, desc, h1, summary, body, related, disclaimer=True):
    GUIDES.append((fname, short, summary))
    rel = ''.join(f'<li><a href="{f}">{t}</a></li>' for f, t in related)
    crumbs = [('Home', ''), ('Guides', 'guides.html'), (short, fname)]
    cr = ('<nav class="crumbs" aria-label="Breadcrumb"><a href="index.html">Home</a><span aria-hidden="true">/</span>'
          f'<a href="guides.html">Guides</a><span aria-hidden="true">/</span>{html.escape(short)}</nav>')
    art = {'@context': 'https://schema.org', '@type': 'Article', 'headline': h1, 'description': desc,
           'datePublished': TODAY, 'dateModified': TODAY, 'inLanguage': 'en-GB',
           'mainEntityOfPage': SITE + fname, 'image': SITE + 'img/og.jpg',
           'author': {'@id': SITE + '#org'}, 'publisher': {'@id': SITE + '#org'}}
    doc = f'''
<article class="prose">
  {cr}
  <h1>{h1}</h1>
  <p class="updated">Updated {UPDATED}</p>
  <div class="summary"><strong>In short</strong><p style="margin:6px 0 0">{summary}</p></div>
  {body}
  {cta()}
  {DISC if disclaimer else ''}
  <div class="related"><h2>Related guides</h2><ul>{rel}</ul></div>
</article>'''
    page(fname, title, desc, doc, current='Guides', ld=[art], crumbs=crumbs, prio='0.8')

ALL = {
 'open': ('how-to-open-a-dicom-file.html', 'How to open a DICOM file'),
 'mac': ('free-dicom-viewer-mac.html', 'Free DICOM viewer for Mac'),
 'win': ('free-dicom-viewer-windows.html', 'Free DICOM viewer for Windows'),
 'online': ('online-dicom-viewer.html', 'Online DICOM viewer that uploads nothing'),
 'what': ('what-is-dicom.html', 'What is DICOM?'),
 'cd': ('open-ct-mri-scan-cd.html', 'Open a CT or MRI scan from a CD'),
 'anon': ('anonymise-dicom-files.html', 'Anonymise DICOM files'),
 'students': ('dicom-viewer-for-students.html', 'DICOM viewer for students'),
 'window': ('ct-windowing-guide.html', 'CT windowing explained'),
 'cases': ('teaching-cases.html', 'Teaching cases'),
}
def R(*keys): return [ALL[k] for k in keys]

# ---------- how to open ----------
guide(*ALL['open'][:1], 'Open a DICOM file',
 'How to Open a DICOM File (.dcm) on Windows, Mac or in a Browser',
 'Step-by-step: open a .dcm file, a folder of DICOM images or a scan from a disc using a free viewer on Windows, Mac or in your browser.',
 'How to open a DICOM file',
 'Double-clicking a .dcm file usually does nothing, because Windows and macOS have no built-in DICOM viewer. Install or open a free viewer such as Lightbox Viewer, then drag the file or folder onto it.',
 f'''
<p>DICOM is the standard file format for medical scans such as CT, MRI and X-ray. If you have been given a scan on a disc or a download and cannot open it, you are not alone: neither Windows nor macOS can show these files by themselves. You need a DICOM viewer.</p>
<h2>What you might have been given</h2>
<ul>
<li><b>One or more files ending in .dcm.</b> Each is usually one image, or one frame of a series.</li>
<li><b>Files with no extension</b>, often with names like <code>IM0001</code> or <code>I10</code>. These are normally DICOM too.</li>
<li><b>A folder</b> with a <code>DICOM</code> sub-folder and sometimes a file called <code>DICOMDIR</code>. That is the standard layout for scans on a CD or DVD.</li>
<li><b>A ZIP file</b> downloaded from a hospital portal. Lightbox Viewer can open ZIP files directly.</li>
</ul>
<h2>Open it with Lightbox Viewer</h2>
<ol class="steps">
<li>Open the viewer: <a href="app/">in your browser</a>, or install the app for <a href="free-dicom-viewer-mac.html">Mac</a> or <a href="free-dicom-viewer-windows.html">Windows</a>.</li>
<li>Drag the file, the whole folder or the ZIP onto the window. You can also use the Open button and choose files or a folder.</li>
<li>The study appears in the study list. Click it to see the series, then scroll through the images with the mouse wheel or by dragging.</li>
</ol>
<p>Nothing is uploaded. In the browser version your files are read by your own browser, and in the desktop app they never leave your computer. See <a href="online-dicom-viewer.html">how the browser version works</a>.</p>
<h2>If it will not open</h2>
<ul>
<li><b>Choose the whole folder, not one file.</b> A CT or MRI is often hundreds of separate images, and you want them all together.</li>
<li><b>Check it really is DICOM.</b> Files that open in a normal image viewer are JPEGs or PDFs, not DICOM.</li>
<li><b>Very unusual compression</b> is the main thing a viewer might not read. Lightbox Viewer handles uncompressed images and JPEG, JPEG-LS and JPEG 2000. If a file fails, ask whoever gave it to you to export it again as uncompressed.</li>
<li><b>Opened from a disc?</b> Copy the folder to your computer first. See <a href="open-ct-mri-scan-cd.html">opening a scan from a CD</a>.</li>
</ul>
<h2>Looking around the scan</h2>
<p>Scroll to move through the slices, hold the right mouse button or use the contrast tool to change brightness and contrast, and zoom with the wheel and a modifier key. For CT, use the presets (such as lung, bone and soft tissue) to bring out different tissues. Our <a href="ct-windowing-guide.html">CT windowing guide</a> explains what they do.</p>
''', R('what','cd','online','mac'))

# ---------- mac ----------
guide(*ALL['mac'][:1], 'DICOM viewer for Mac',
 'Free DICOM Viewer for Mac (Apple Silicon and Intel) | Lightbox Viewer',
 'A free, open-source DICOM viewer for Mac. Native downloads for Apple chip and Intel Macs, works offline, and your scans are never uploaded.',
 'A free DICOM viewer for Mac',
 'Lightbox Viewer is a free, open-source DICOM viewer with separate downloads for Macs with an Apple chip (M1 and later) and Intel Macs. It works offline, and nothing is uploaded.',
 f'''
<p>Many DICOM viewers are Windows-only, or are paid products aimed at hospitals. Lightbox Viewer runs on Mac as a normal app, and it is free with no account and no adverts.</p>
<h2>Download</h2>
<ol class="steps">
<li>Open the <a href="download.html">download page</a> and choose <b>Mac with Apple chip</b> (M1, M2, M3, M4 and later) or <b>Mac with Intel chip</b>. Not sure? Choose <b>About This Mac</b> from the Apple menu. "Chip: Apple M…" means Apple chip.</li>
<li>Open the .dmg and drag Lightbox Viewer into Applications.</li>
<li>The first time, macOS may say it cannot verify the app. Open <b>System Settings, Privacy &amp; Security</b>, scroll down and click <b>Open Anyway</b>. You only do this once. (The app is not yet signed with a paid Apple certificate. The source code is public so anyone can check it.)</li>
</ol>
<h2>What you can do with it</h2>
<ul>
<li>Open single files, folders, ZIPs and DICOMDIR discs.</li>
<li>Scroll, zoom, pan, and change the window and level, with CT presets.</li>
<li>Measure lengths, angles and regions, including mean and HU values.</li>
<li>Reformat into axial, coronal and sagittal planes (MPR) and see 3D renderings.</li>
<li>Anonymise before sharing, and export images or video.</li>
<li>Use real teaching cases with a quiz mode.</li>
</ul>
<h2>Privacy on Mac</h2>
<p>Scans are processed on your Mac. The desktop app blocks the viewer from the internet. The only network request is a once-a-day check for a newer version, which sends nothing about you or your scans, and you can turn it off in Settings. Read the <a href="privacy.html">privacy policy</a>.</p>
<h2>Prefer not to install?</h2>
<p>The <a href="app/">browser version</a> works in Safari, Chrome and Firefox on a Mac with nothing to install.</p>
''', R('open','online','what','students'))

# ---------- windows ----------
guide(*ALL['win'][:1], 'DICOM viewer for Windows',
 'Free DICOM Viewer for Windows 10 and 11 (Microsoft Store) | Lightbox Viewer',
 'A free, open-source DICOM viewer for Windows 10 and 11. Install from the Microsoft Store with no security warning, or download the installer. Nothing is uploaded.',
 'A free DICOM viewer for Windows',
 f'Install Lightbox Viewer from the <a href="{STORE}">Microsoft Store</a> for a one-click install with no security warning, or download the .exe installer. It is free, open source and works offline.',
 f'''
<p>Windows cannot open DICOM scans by itself. Lightbox Viewer is a free viewer for Windows 10 and 11 that opens CT, MRI, PET and X-ray studies from your own computer, and it never uploads them.</p>
<h2>Install it</h2>
<h3>Option 1: Microsoft Store (easiest)</h3>
<p><a href="{STORE}">Get Lightbox Viewer from the Microsoft Store</a>. It installs in one click, updates itself, and Windows shows no "protected your PC" warning because Microsoft has checked the package.</p>
<h3>Option 2: direct download</h3>
<p>Download <a href="{REL}Lightbox-Viewer-Setup.exe">Lightbox-Viewer-Setup.exe</a> and run it. Because the installer is not yet signed with a paid certificate, Windows may show a blue <b>Windows protected your PC</b> box. Click <b>More info</b>, then <b>Run anyway</b>. The installer is built in public on GitHub from the open source code.</p>
<h2>Open a scan</h2>
<p>Drag a file, a folder or a ZIP onto the window, or use the Open button. If your scan came on a disc, copy the folder to your PC first (see <a href="open-ct-mri-scan-cd.html">opening a scan from a CD</a>).</p>
<h2>Features</h2>
<ul>
<li>CT window presets, zoom, pan, cine loops and up to 12 series at once.</li>
<li>Length, angle, Cobb angle and region measurements with mean and HU.</li>
<li>MPR and 3D volume rendering, thick-slab MIP and PET/CT fusion.</li>
<li>Anonymiser, image, video and DICOM export.</li>
<li>Teaching cases, quiz mode and a presenting mode for lectures.</li>
</ul>
<h2>Is it safe for hospital or university PCs?</h2>
<p>Ask your IT team before installing software on a managed computer. The Store version installs without administrator rights on many setups, and the <a href="app/">browser version</a> needs no installation at all, though some organisations block web tools too.</p>
''', R('open','mac','online','cd'))

# ---------- online ----------
guide(*ALL['online'][:1], 'Online DICOM viewer',
 'Online DICOM Viewer That Never Uploads Your Scans | Lightbox Viewer',
 'A free online DICOM viewer that runs entirely in your browser. Open CT, MRI and X-ray files with no upload, no account and no cost.',
 'An online DICOM viewer that uploads nothing',
 'The browser version of Lightbox Viewer runs entirely inside your browser tab. Your files are read locally, not sent to a server, so you can view a scan without installing anything and without it leaving your computer.',
 f'''
<p>Most "online DICOM viewers" work by uploading your scan to someone's server. That is a poor fit for patient images. Lightbox Viewer's <a href="app/">browser version</a> is different: it is a web page that contains the whole viewer, and your files are opened by your own browser.</p>
<h2>How it works</h2>
<ol class="steps">
<li>Open <a href="app/">lightboxviewer.co.uk/app</a>. The page and the viewer code load from this website.</li>
<li>Drag your DICOM files, folder or ZIP onto the page. Your browser reads them from your disk into memory.</li>
<li>All decoding, drawing, measuring and 3D rendering happens in your browser on your own device.</li>
</ol>
<p>The only thing downloaded from this site is the viewer itself, and the teaching cases if you choose to open one. Your own scans are never sent anywhere. Because the code is open source, you can check this yourself on <a href="{REPO}">GitHub</a>.</p>
<h2>What it can do</h2>
<p>Almost everything the desktop app can: stack scrolling, window and level, measurements, MPR, 3D rendering, anonymisation and teaching cases. It also works on a tablet or phone, with touch scrolling and a simplified layout, though a larger screen is more comfortable for CT and MRI.</p>
<h2>Browser version or desktop app?</h2>
<ul>
<li><b>Browser:</b> nothing to install, good on shared or managed computers where you cannot install software, and works on Linux and Chromebooks.</li>
<li><b>Desktop app:</b> works with no internet connection at all, keeps a library of studies, and blocks the viewer from the network entirely. Available for <a href="free-dicom-viewer-mac.html">Mac</a> and <a href="free-dicom-viewer-windows.html">Windows</a>.</li>
</ul>
<h2>Where is my library kept?</h2>
<p>If you leave "Keep opened studies" switched on, studies are stored in your browser's own storage on your device so they are there next time. You can turn this off in Settings, and back up your library to a ZIP file.</p>
<h2>A note on privacy</h2>
<p>Even though nothing is uploaded, only open scans you are allowed to use, and follow your organisation's rules. Anonymise before you share anything. See the <a href="privacy.html">privacy policy</a> and our guide to <a href="anonymise-dicom-files.html">anonymising DICOM files</a>.</p>
''', R('open','anon','mac','win'))

# ---------- what is dicom ----------
guide(*ALL['what'][:1], 'What is DICOM?',
 'What Is DICOM? A Plain-English Guide to Medical Image Files',
 'DICOM explained simply: what the format is, what is inside a .dcm file, why scans are many files, and how to view them.',
 'What is DICOM?',
 'DICOM (Digital Imaging and Communications in Medicine) is the international standard for storing and sharing medical images such as CT, MRI, ultrasound and X-ray, along with information about the patient and the scan.',
 f'''
<p>DICOM stands for <b>Digital Imaging and Communications in Medicine</b>. It is maintained by NEMA (the National Electrical Manufacturers Association) and used by almost every scanner, hospital archive and viewing system in the world. It is both a file format and a set of rules for sending images between machines.</p>
<h2>What is inside a DICOM file?</h2>
<p>A DICOM file holds two things together:</p>
<ul>
<li><b>The pixels:</b> the actual image, often with more detail than an ordinary photo. CT values, for example, are stored as numbers in Hounsfield units (HU) rather than simple brightness.</li>
<li><b>The metadata:</b> a list of "tags". These record the patient's name and ID, the date, the scanner, the settings used, the position and orientation of the slice, and much more.</li>
</ul>
<p>You can see the tags in Lightbox Viewer by opening the DICOM tags window for any image.</p>
<h2>Why is one scan many files?</h2>
<p>A CT or MRI is a stack of slices, and by default each slice is its own file. A study (one visit) can hold several <b>series</b> (for example before and after contrast, or different MRI sequences), and each series can hold hundreds of images. That is why a scan on a disc is a folder full of files rather than a single picture.</p>
<h2>Patient, study, series, image</h2>
<p>DICOM organises everything in four levels: patient, then study, then series, then image. A viewer groups files into these levels for you, so you see a study list rather than a pile of files.</p>
<h2>Compression and file extensions</h2>
<p>Most files end in <code>.dcm</code>, but some have no extension. Images may be uncompressed or compressed with JPEG, lossless JPEG, JPEG-LS or JPEG 2000. Lightbox Viewer reads all of these.</p>
<h2>DICOM is not just for hospitals</h2>
<p>Students, teachers and researchers meet DICOM through public collections such as The Cancer Imaging Archive, and through discs given to patients. Because the files include personal data, they should be <a href="anonymise-dicom-files.html">anonymised before sharing</a>.</p>
<h2>How do I open one?</h2>
<p>You need a DICOM viewer. See <a href="how-to-open-a-dicom-file.html">how to open a DICOM file</a>.</p>
''', R('open','anon','cd','window'))

# ---------- cd ----------
guide(*ALL['cd'][:1], 'Open a scan from a CD',
 'How to Open a CT or MRI Scan From a CD or DVD | Lightbox Viewer',
 'You were given your CT or MRI on a disc. Here is how to look at the images on a Windows PC or Mac, with or without the disc\'s own viewer.',
 'How to open a CT or MRI scan from a CD or DVD',
 'Copy the whole disc to a folder on your computer, then drag that folder into a DICOM viewer such as Lightbox Viewer. You do not need the disc\'s own program, which often will not run on modern computers.',
 f'''
<p>Hospitals often give patients their scans on a CD or DVD. The disc usually carries a small viewer program that is old, Windows-only, and may not run on a new PC or Mac. You do not need it: the images themselves are standard DICOM files.</p>
<h2>Step by step</h2>
<ol class="steps">
<li><b>Put the disc in</b> and open it. If your computer has no disc drive, a cheap USB drive is all you need.</li>
<li><b>Look for a folder called DICOM</b> and a file called <code>DICOMDIR</code>. Other items (such as an <code>autorun</code> or viewer program) can be ignored.</li>
<li><b>Copy the whole disc contents</b> to a new folder on your computer. Copying first is faster and avoids problems with disc reading.</li>
<li><b>Open Lightbox Viewer</b> (the <a href="app/">browser version</a> is fine) and drag the folder onto it.</li>
<li>Click the study in the list, choose a series, and scroll through the images.</li>
</ol>
<h2>If images do not appear</h2>
<ul>
<li>Choose the top-level folder, not just one file inside it.</li>
<li>Some discs hold files with no extension. That is normal.</li>
<li>If a disc is scratched, try copying again or ask the hospital to reissue it.</li>
</ul>
<h2>What you will see</h2>
<p>A CT often contains several series, such as scout images, a series before contrast and one after. Each is a separate stack of slices. An MRI contains several sequences, each showing tissue differently. You can show several at once side by side with linked scrolling.</p>
<h2>Understanding your scan</h2>
<p>A viewer shows you the images, but interpreting them takes years of training. The report written by the radiologist is the authoritative account, and your doctor is the right person to explain it. Lightbox Viewer is a learning tool, not a medical device, and should not be used to make decisions about your care.</p>
<h2>Keeping your scan private</h2>
<p>Your scan holds your name and details. Do not post it online. If you need to share an image, <a href="anonymise-dicom-files.html">anonymise it first</a>.</p>
''', R('open','what','anon','online'))

# ---------- anonymise ----------
guide(*ALL['anon'][:1], 'Anonymise DICOM files',
 'How to Anonymise DICOM Files: A Careful Guide | Lightbox Viewer',
 'How to remove patient names, IDs and dates from DICOM files before sharing for teaching or research, and the pitfalls that automatic tools miss.',
 'How to anonymise DICOM files',
 'Anonymising means removing or replacing the personal information in a DICOM file, such as name, ID and dates, before you share it. Automatic tools help, but you must always check the result yourself.',
 f'''
<p>DICOM files carry personal data in their metadata and sometimes in the image itself. If you want to use a scan in a lecture, a paper or a forum, it should be anonymised first, and you need permission to use it at all.</p>
<h2>What gets removed</h2>
<p>Lightbox Viewer's anonymiser follows the <b>basic application confidentiality profile</b> from DICOM Part 15 (PS3.15, Annex E), with a few options you can choose. By default it:</p>
<ul>
<li>replaces the patient name and ID with neutral values (you can set your own);</li>
<li>shifts all dates by a fixed offset, or removes them, as you choose;</li>
<li>removes or blanks fields that identify people, such as the patient's birth date, other IDs and free-text comments;</li>
<li>removes institution and device details unless you choose to keep them;</li>
<li>removes private tags, which are manufacturer-specific fields that can hold identifying data;</li>
<li>generates new unique identifiers (UIDs) for the study.</li>
</ul>
<p>Teaching-friendly options let you keep descriptions (for example "CT abdomen") and patient characteristics such as age and sex, which are often useful in a lesson.</p>
<h2>How to do it</h2>
<ol class="steps">
<li>Open the study in Lightbox Viewer and choose <b>Anonymise</b> from the toolbar.</li>
<li>Tick the series you want and review the options. A preview shows exactly which fields will change.</li>
<li>If the images have names or dates printed into the pixels, drag boxes over them in the <b>Black out burned-in text</b> panel.</li>
<li>Either open the anonymised copy straight in the viewer to check it, or save it as an anonymised ZIP. You can also save a key file that maps the old IDs to the new ones, which you must keep private.</li>
</ol>
<h2>What automatic tools can miss</h2>
<ul>
<li><b>Text burned into the pixels.</b> Some scans, especially ultrasound, angiography and screenshots, have names or dates drawn on the image. Metadata tools cannot see these. Use the black-out boxes and check every image.</li>
<li><b>Faces.</b> A 3D render of a head CT or MRI can show a recognisable face. Consider whether that is acceptable.</li>
<li><b>Free-text fields</b> such as study descriptions, which people sometimes use to write names.</li>
<li><b>Rare conditions and unusual dates</b> can identify someone even with metadata removed.</li>
</ul>
<h2>Check the result</h2>
<p>Open the DICOM tags window on an exported image and look for names, IDs, dates and institutions. Scroll the whole series to look for burned-in text. If in doubt, do not share.</p>
<h2>Rules you must still follow</h2>
<p>Anonymising does not replace consent or governance. In the UK, patient images are personal data under UK GDPR, and your employer or university will have its own policy on teaching images and research. Ask your information governance team if you are unsure. Never post identifiable patient images in public places such as GitHub issues.</p>
''', R('what','students','cases','cd'))

# ---------- students ----------
guide(*ALL['students'][:1], 'DICOM viewer for students',
 'Free DICOM Viewer for Students and Teachers | Lightbox Viewer',
 'A free DICOM viewer for medical, radiography and anatomy students and their teachers: real teaching cases, quiz mode, MPR and 3D, no account needed.',
 'A free DICOM viewer for students and teachers',
 'Lightbox Viewer was built for learning radiology. It is free, needs no account, comes with real teaching cases and a quiz mode, and works on your own laptop or in a browser.',
 f'''
<p>Radiology education needs real images, but professional viewers are expensive, tied to hospital logins, or awkward to use on a personal laptop. Lightbox Viewer is designed for the learner.</p>
<h2>For students</h2>
<ul>
<li><b>Practise scrolling and windowing</b> on real CT and MRI cases. Our <a href="ct-windowing-guide.html">windowing guide</a> explains the presets.</li>
<li><b>Quiz mode</b> asks you to click on the abnormality and tells you how close you were. Then reveal the expert outline.</li>
<li><b>See anatomy from every angle</b> with axial, coronal and sagittal MPR and 3D renderings.</li>
<li><b>Measure things</b> such as lengths, angles and region means.</li>
<li><b>Take notes</b> with each study.</li>
<li><b>Free on your own device</b>, in the browser or as an app for Mac and Windows.</li>
</ul>
<h2>For teachers</h2>
<ul>
<li><b>Presenting mode</b> adds a laser pointer and a fading pen for lectures.</li>
<li><b>Teaching mode</b> hides patient details on screen.</li>
<li><b>Case notes</b> store the history, diagnosis and teaching points, and export as an anonymised case file students can open.</li>
<li><b>Anonymiser</b> for scans you have the right to share. Read <a href="anonymise-dicom-files.html">our guide</a> first.</li>
<li><b>No licence to buy</b> for a class. It is MIT licensed, so use it freely in teaching.</li>
</ul>
<h2>Start with the built-in cases</h2>
<p>There are seven real, anonymised <a href="teaching-cases.html">teaching cases</a> from public research archives, covering chest, abdomen, brain and more.</p>
<h2>Privacy for your class</h2>
<p>Nothing is uploaded, there are no accounts, no cookies and no tracking. That makes it simple to approve for use on a course. See the <a href="privacy.html">privacy policy</a>.</p>
''', R('cases','window','anon','online'))

# ---------- windowing ----------
guide(*ALL['window'][:1], 'CT windowing explained',
 'CT Windowing Explained: Window Width, Level and Presets | Lightbox Viewer',
 'What window width and window level mean on a CT scan, with the common presets for lung, bone, brain, liver and soft tissue.',
 'CT windowing explained: width, level and presets',
 'CT images hold far more shades than a screen can show. Windowing chooses which range of Hounsfield units is stretched across black to white. The level is the centre of that range and the width is how wide it is.',
 f'''
<p>A CT scan stores density as <b>Hounsfield units (HU)</b>: air is about −1000, water is 0, soft tissue is roughly 20 to 80, and dense bone is several hundred or more. A screen can only show about 256 shades of grey, so a viewer picks a <b>window</b>.</p>
<h2>Level and width</h2>
<ul>
<li><b>Window level (centre):</b> the HU value shown as mid-grey. Raising it makes the picture darker overall.</li>
<li><b>Window width:</b> the range of HU shown from black to white. A narrow width increases contrast between similar tissues. A wide width shows a broad range but with less contrast.</li>
</ul>
<p>Anything below (level − width/2) appears black, and anything above (level + width/2) appears white.</p>
<h2>Common presets</h2>
<p>These are the presets in Lightbox Viewer, written as width / level in HU:</p>
<div class="table-scroll"><table><thead><tr><th>Preset</th><th>Width / level</th><th>Useful for</th></tr></thead><tbody>
<tr><td>Soft tissue</td><td>400 / 40</td><td>General chest and abdomen</td></tr>
<tr><td>Lung</td><td>1500 / −600</td><td>Airways and lung texture</td></tr>
<tr><td>Bone</td><td>1800 / 400</td><td>Cortex and fractures</td></tr>
<tr><td>Brain</td><td>80 / 40</td><td>Grey and white matter</td></tr>
<tr><td>Subdural</td><td>200 / 80</td><td>Blood next to the skull</td></tr>
<tr><td>Stroke</td><td>40 / 40</td><td>Subtle early brain changes</td></tr>
<tr><td>Liver</td><td>150 / 30</td><td>Liver lesions</td></tr>
<tr><td>Mediastinum</td><td>350 / 50</td><td>Chest nodes and vessels</td></tr>
<tr><td>Angio (CTA)</td><td>600 / 170</td><td>Contrast-filled vessels</td></tr>
<tr><td>Temporal bone</td><td>2800 / 600</td><td>Fine bone detail</td></tr>
</tbody></table></div>
<h2>Why the same slice looks so different</h2>
<p>A lung nodule is easy to see on a lung window but invisible on a soft-tissue window, and bone detail vanishes on a brain window. Always check the relevant windows for the area you are examining. That is why radiologists keep switching windows.</p>
<h2>Adjusting it in Lightbox Viewer</h2>
<p>Use the contrast tool to drag the window (left and right change width, up and down change level), or pick a preset from the menu. You can link windows across series so they change together.</p>
<p>MRI has no Hounsfield units, so MRI windowing is relative, but the idea of width and level is the same.</p>
''', R('what','students','open','cases'))

# ---------- teaching cases ----------
tc = [
 ('Lung adenocarcinoma on PET/CT', 'Chest · PET/CT · 22 MB', 'A combined PET/CT of the chest. Scroll the CT, then look at the fused PET to see how function adds to anatomy.'),
 ('Solid renal mass on multiphase CT', 'Abdomen · CT · 26 MB', 'A CT of the abdomen in several contrast phases. Compare phases side by side and measure a lesion.'),
 ('Frontal glioma: before and during surgery', 'Brain · MRI · 22 MB', 'Brain MRI with several sequences, before and during an operation. A good case for comparing sequences.'),
 ('Hepatocellular carcinoma on liver CT', 'Liver · CT · 18 MB', 'A liver CT. Practise the liver window and look for abnormal tissue.'),
 ('Adrenocortical carcinoma', 'Abdomen · CT · 10 MB', 'A CT with a mass near the kidney. Work out where it comes from using the coronal view.'),
 ('Colorectal cancer metastases in the liver', 'Liver · CT · 4 MB', 'A small, quick-loading liver CT, a good first case for the quiz mode.'),
 ('COVID-19 pneumonia: chest X-rays 9 days apart', 'Chest · X-ray · 5 MB', 'Two chest X-rays taken nine days apart. Compare the change over time.'),
]
items = ''.join(f'<li><h3>{t}</h3><p class="tags">{m}</p><p>{d}</p></li>' for t, m, d in tc)
guide(*ALL['cases'][:1], 'Teaching cases',
 'Free DICOM Teaching Cases: Real CT, MRI, PET and X-ray Studies',
 'Seven real, anonymised teaching cases built into Lightbox Viewer: lung, kidney, brain, liver, adrenal and chest X-ray, with quiz mode and revealable expert outlines.',
 'Free teaching cases in Lightbox Viewer',
 'Lightbox Viewer includes seven real, anonymised cases from public research archives. Each has a clinical history, a quiz mode and expert outlines you can reveal, and none of the findings are given away in advance.',
 f'''
<p>Open the app and choose a case from the library. Each loads quickly, with a short clinical history. Try the quiz first: click where you think the abnormality is. Then reveal the outlines to compare.</p>
<ul class="case-list">{items}</ul>
<h2>How the cases work</h2>
<ul>
<li><b>Quiz mode</b> asks you to click on the abnormality and tells you how close you were.</li>
<li><b>Reveal findings</b> shows expert outlines and volumes.</li>
<li><b>Case notes</b> include the history and teaching points.</li>
<li>Use the <a href="app/">browser version</a> and a case downloads from this website, ready to explore. Nothing about you is sent.</li>
</ul>
<h2>Where they come from</h2>
<p>The cases are de-identified scans from The Cancer Imaging Archive (TCIA), under Creative Commons Attribution licences. Full credits and DOIs are on the <a href="open-source.html#cases">open source page</a>.</p>
<h2>Make your own</h2>
<p>If you have scans you are allowed to share, you can <a href="anonymise-dicom-files.html">anonymise them</a> and export a case file with notes for your students.</p>
''', R('students','window','anon','what'))

# ---------- hub ----------
cards = ''.join(f'<a href="{f}"><h3>{t}</h3><p>{d}</p></a>' for f, t, d in GUIDES)
hub = f'''
<article class="prose">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="index.html">Home</a><span aria-hidden="true">/</span>Guides</nav>
  <h1>DICOM guides</h1>
  <p class="updated">Plain-English help for opening, understanding and teaching with medical scans.</p>
  <div class="guides-grid">{cards}</div>
</article>'''
page('guides.html', 'DICOM Guides: Open, View and Teach with Medical Scans | Lightbox Viewer',
     'Plain-English guides to opening DICOM files, viewing CT and MRI scans, anonymising images and teaching with a free viewer.',
     hub, current='Guides', crumbs=[('Home', ''), ('Guides', 'guides.html')], prio='0.8')

LLMS = f"""# Lightbox Viewer

> Lightbox Viewer is a free, open-source (MIT) DICOM viewer for learning radiology. It runs on Mac, Windows (Microsoft Store) and in a web browser. Scans are processed locally and never uploaded. It is not a medical device and not for diagnostic use.

## Main pages
- [Home]({SITE}): overview and FAQ
- [Download]({SITE}download.html): Mac, Windows and Microsoft Store
- [Browser version]({SITE}app/): runs entirely in the browser
- [Open source and credits]({SITE}open-source.html)
- [Privacy]({SITE}privacy.html)

## Guides
""" + ''.join(f'- [{t}]({SITE}{f}): {d}\n' for f, t, d in GUIDES) + f"\n## Source\n- [GitHub]({REPO})\n- [Microsoft Store]({STORE})\n"
