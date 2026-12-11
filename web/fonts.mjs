// The fonts images are drawn with (the calendar, mostly), bundled in ./fonts
// so text looks the same in Docker, Home Assistant and on a desktop. The app's
// image has no fonts of its own. Imported before sharp, because fontconfig
// reads FONTCONFIG_FILE once, when it first draws text.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

export const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
export const FONT_FAMILY = 'Inter';

const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emdx-fonts-'));
  const conf = path.join(dir, 'fonts.conf');
  fs.writeFileSync(conf, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${escapeXml(FONT_DIR)}</dir>
  <cachedir>${escapeXml(path.join(dir, 'cache'))}</cachedir>
</fontconfig>
`);
  process.env.FONTCONFIG_FILE = conf;
} catch (err) {
  console.error(`⚠️  Couldn't set up the fonts: ${err.message}`);
}
