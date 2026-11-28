#!/usr/bin/env node
/* ==========================================================================
   KLC — tools/photo-slots.js        (run:  npm run photos)
   Lists every picture slot on the site and whether you've replaced its
   built-in illustration with a real photo yet.

   To use a real photo: save it in  images/photos/  named exactly like the slot
   (e.g. haeundae-beach.jpg — .jpg, .jpeg, .webp or .png all work), then refresh
   the page. Delete the file to go back to the illustration.
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const photosDir = path.join(root, 'images', 'photos');
const EXTS = ['.jpg', '.jpeg', '.webp', '.png'];

const slots = {};   // slug -> Set(pages)
const files = fs.readdirSync(root).filter(function (f) { return f.endsWith('.html'); }).map(function (f) { return path.join(root, f); })
  .concat([path.join(root, 'js', 'data.js')]);
files.forEach(function (f) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/images\/places\/([a-z0-9-]+)\.svg/g)) {
    (slots[m[1]] = slots[m[1]] || new Set()).add(path.basename(f) === 'data.js' ? 'explore.html (popup)' : path.basename(f));
  }
});
const names = Object.keys(slots).sort();
const have = function (slug) { return EXTS.find(function (e) { return fs.existsSync(path.join(photosDir, slug + e)); }); };
const title = function (slug) { return slug.replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); };

if (process.argv.includes('--markdown')) {
  console.log('| File name to use | Subject | Shown on |\n|---|---|---|');
  names.forEach(function (s) { console.log('| `' + s + '.jpg` | ' + title(s) + ' | ' + Array.from(slots[s]).sort().join(', ') + ' |'); });
} else {
  let done = 0;
  names.forEach(function (s) {
    const e = have(s); if (e) done++;
    console.log((e ? '  [photo] ' : '  [      ] ') + (s + (e || '.jpg')).padEnd(44) + Array.from(slots[s]).sort().join(', '));
  });
  console.log('\n' + done + ' of ' + names.length + ' slots use a real photo; the rest show the built-in illustration.');
  console.log('Add photos to: ' + photosDir);
}
