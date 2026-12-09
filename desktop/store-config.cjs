// electron-builder settings for the Microsoft Store package (MSIX/AppX).
// Used only by .github/workflows/windows-store.yml:  electron-builder --win --config desktop/store-config.cjs
// The three STORE_* values come from Partner Center (App management > App identity).
const pkg = require('../package.json');
const e = process.env;
const placeholder = !e.STORE_IDENTITY_NAME || !e.STORE_PUBLISHER || !e.STORE_PUBLISHER_DISPLAY_NAME;
module.exports = {
  ...pkg.build,
  win: { target: [{ target: 'appx', arch: ['x64'] }], artifactName: 'Lightbox-Viewer-Store.${ext}' },
  appx: {
    applicationId: 'LightboxViewer',
    displayName: 'Lightbox Viewer',
    backgroundColor: '#0b0d0f',
    languages: ['en-GB', 'en-US'],
    identityName: e.STORE_IDENTITY_NAME || 'TestOnly.LightboxViewer',
    publisher: e.STORE_PUBLISHER || 'CN=TestOnly',
    publisherDisplayName: e.STORE_PUBLISHER_DISPLAY_NAME || 'Test only',
  },
  // flags a build that cannot be uploaded to the Store
  extraMetadata: { lightboxStorePlaceholder: placeholder },
};
