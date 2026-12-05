const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findRcedit(projectDir) {
  const localPkg = path.join(projectDir, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  if (fs.existsSync(localPkg)) return localPkg;

  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  if (fs.existsSync(cacheRoot)) {
    for (const ent of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const candidate = path.join(cacheRoot, ent.name, 'rcedit-x64.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const projectDir = context.packager.projectDir;
  const productName = context.packager.appInfo.productName;
  const version = context.packager.appInfo.version;
  const exePath = path.join(context.appOutDir, `${productName}.exe`);
  const icoPath = path.join(projectDir, 'build', 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) return;
  const rcedit = findRcedit(projectDir);
  if (!rcedit) {
    throw new Error('rcedit-x64.exe not found; cannot stamp Windows executable icon and version metadata');
  }

  execFileSync(
    rcedit,
    [
      exePath,
      '--set-icon', icoPath,
      '--set-version-string', 'ProductName', productName,
      '--set-version-string', 'FileDescription', productName,
      '--set-version-string', 'InternalName', productName,
      '--set-version-string', 'OriginalFilename', `${productName}.exe`,
      '--set-version-string', 'CompanyName', 'cicigodd',
      '--set-version-string', 'LegalCopyright', 'Copyright © 2026 cicigodd',
      '--set-file-version', version,
      '--set-product-version', version
    ],
    { stdio: 'inherit' }
  );
  console.log(`  • stamped PE icon & metadata onto ${path.basename(exePath)} via rcedit`);
};
