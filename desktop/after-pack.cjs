const fs = require('node:fs/promises');
const path = require('node:path');

// Check the actual archive: a build next to node_modules can hide missing dependencies.
module.exports = async function verifyPackage(context) {
  const { listPackage } = await import('@electron/asar');
  const archive = path.join(context.appOutDir, 'resources', 'app.asar');
  const entries = new Set(listPackage(archive).map((entry) => entry.replaceAll('\\', '/')));
  const lock = JSON.parse(
    await fs.readFile(path.join(context.packager.projectDir, 'package-lock.json'), 'utf8'),
  );
  const missing = Object.entries(lock.packages)
    .filter(([name, item]) => name && !item.dev && !item.optional)
    .map(([name]) => '/' + name + '/package.json')
    .filter((name) => !entries.has(name));
  if (missing.length)
    throw new Error('Packaged production dependencies are missing: ' + missing.join(', '));
  console.log('Packaged production dependency inventory verified.');
};
