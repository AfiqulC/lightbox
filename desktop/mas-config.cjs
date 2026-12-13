// electron-builder settings for the Mac App Store package (sandboxed, signed .pkg).
// Used only by .github/workflows/mac-app-store.yml:  electron-builder --mac mas --universal --config desktop/mas-config.cjs
// MAS_PROFILE, MAS_ENTITLEMENTS, TEAM_ID and BUILD_NUMBER are set by that workflow.
const pkg = require('../package.json');
const e = process.env;
const { identity, hardenedRuntime, gatekeeperAssess, ...mac } = pkg.build.mac;
module.exports = {
  ...pkg.build,
  buildVersion: e.BUILD_NUMBER || '1', // CFBundleVersion: must go up with every upload
  mac: { ...mac, target: [{ target: 'mas', arch: ['universal'] }] },
  mas: {
    type: 'distribution',
    hardenedRuntime: false,
    entitlements: e.MAS_ENTITLEMENTS || 'build/entitlements.mas.plist',
    entitlementsInherit: 'build/entitlements.mas.inherit.plist',
    provisioningProfile: e.MAS_PROFILE,
    artifactName: 'Lightbox-Viewer-MacAppStore.${ext}',
    extendInfo: {
      ElectronTeamID: e.TEAM_ID,
      ITSAppUsesNonExemptEncryption: false,
      LSApplicationCategoryType: 'public.app-category.medical',
    },
  },
};
