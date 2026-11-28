import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { projectRoot } from '../src/config.mjs';
const destination = path.join(projectRoot, 'work', 'camera-filters');
const revision = '3ed54c325e0ad71afcf4f246c07e5e17b3d7f2d2';
const hashes = {
  'UnityCaptureFilter64.dll': '72812f5363d8ecb45632253f8c8c888844b1b62e27616f3c8cc21064ccde25e5',
  'UnityCaptureFilter32.dll': 'aa3ebdf03dea7f3aab3dd7b724751f49ed71672256b57c6a19aa6809cabf30ba',
};
await mkdir(destination, { recursive: true });
for (const [name, hash] of Object.entries(hashes)) {
  const file = path.join(destination, name);
  let data;
  try {
    data = await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!data) {
    const response = await fetch(
      `https://raw.githubusercontent.com/schellingb/UnityCapture/${revision}/Install/${name}`,
      { signal: AbortSignal.timeout(120000) },
    );
    if (!response.ok) throw Error(`Filter download failed: ${response.status}`);
    data = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(data).digest('hex') !== hash)
    throw Error(`Pinned SHA-256 mismatch: ${name}`);
  await writeFile(file, data);
  console.log(`Verified ${name}: ${hash}`);
}
await copyFile(
  path.join(projectRoot, 'docs', 'THIRD-PARTY-NOTICES.md'),
  path.join(destination, 'THIRD-PARTY-NOTICES.md'),
);
