// Mac only: give the app an "ad-hoc" signature so it runs on Apple Silicon Macs.
// This is not an Apple Developer ID signature, so macOS still asks the user to confirm the first launch.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
};
