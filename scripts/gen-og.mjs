// Generate per-family Open Graph share images (1200x630 PNG) with headless Chrome - zero npm deps.
// Run:  node scripts/gen-og.mjs
// Writes frontend/og-<family>.png for every disaster family, og-world.png (homepage) and og.png (response pages).
// These are the images social platforms (WhatsApp/X/Facebook) show when an event or the map is shared.
import { DISASTERS } from '../server/disasters.js';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const FE = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');
// Any Chrome/Chromium works: set CHROME=/path/to/chrome, otherwise the macOS default is used.
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = mkdtempSync(join(tmpdir(), 'og-'));

// Brand assets baked into the card: the app icon, and India's outline drawn from our own map data.
const LOGO = 'data:image/png;base64,' + readFileSync(join(FE, 'icon-512.png')).toString('base64');
const INDIA = (() => {
  const rings = JSON.parse(readFileSync(join(FE, 'data', 'india-outline.json'), 'utf8'));
  const k = 13.2, x = lng => ((lng - 68) * k).toFixed(1), y = lat => ((37.2 - lat) * k * 1.08).toFixed(1);
  return rings.filter(r => r.length > 20).map(r => 'M' + r.map(p => x(p[0]) + ',' + y(p[1])).join('L') + 'Z').join('');
})();

const card = ({ color, label, tag, sub }) => `<!doctype html><html><head><meta charset="utf-8"><style>
  *{margin:0;box-sizing:border-box}
  html,body{width:1200px;height:630px}
  body{font-family:Inter,"Segoe UI",Roboto,"Noto Sans","Noto Sans Bengali",sans-serif;
    background:radial-gradient(900px 520px at 92% 0%, ${color}1f, transparent 62%), linear-gradient(160deg,#ffffff 0%,#f3f6fa 100%);
    color:#111827;padding:58px 70px;position:relative;overflow:hidden;display:flex;flex-direction:column}
  .bar{position:absolute;left:0;top:0;bottom:0;width:14px;background:${color}}
  .india{position:absolute;right:-6px;top:58px;width:470px;height:520px;opacity:.95}
  .content{position:relative;z-index:1;display:flex;flex-direction:column;height:100%}
  .top{display:flex;align-items:center;gap:20px}
  .logo{width:84px;height:84px;border-radius:20px}
  .brand{font-size:62px;font-weight:800;letter-spacing:-1.5px;line-height:1}
  .brand .as{color:#6b7280;font-weight:600;font-size:34px;letter-spacing:0;font-family:"Noto Sans Bengali",sans-serif}
  .tag{font-size:54px;font-weight:800;line-height:1.08;letter-spacing:-1px;margin-top:34px;max-width:720px}
  .tag b{color:${color}}
  .sub{font-size:25px;color:#4b5563;margin-top:18px;line-height:1.45;max-width:640px}
  .pills{display:flex;gap:10px;margin-top:24px;flex-wrap:wrap;max-width:740px}
  .pill{font-size:20px;font-weight:600;color:#1f2937;border:1px solid #d3dae3;background:#fff;border-radius:999px;padding:8px 16px}
  .spacer{flex:1}
  .foot{display:flex;align-items:flex-end;justify-content:space-between}
  .url{font-size:34px;font-weight:800;color:${color}}
  .meta{font-size:20px;color:#4b5563;text-align:right;line-height:1.4}
  .meta b{color:#111827}
</style></head><body>
  <div class="bar"></div>
  <svg class="india" viewBox="0 0 430 480" xmlns="http://www.w3.org/2000/svg"><path d="${INDIA}" fill="${color}" fill-opacity=".10" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/></svg>
  <div class="content">
    <div class="top"><img class="logo" src="${LOGO}"><div class="brand">Banpani <span class="as">· বানপানী</span></div></div>
    <div class="tag">${tag}</div>
    <div class="sub">${sub}</div>
    <div class="pills"><div class="pill">Free &amp; open source</div><div class="pill">No login needed</div><div class="pill">Live official data</div></div>
    <div class="spacer"></div>
    <div class="foot"><div class="url">banpani.org</div><div class="meta">Run by <b>Aarhi Impact Foundation</b><br>Technology partner <b>Khyontek AI</b></div></div>
  </div>
</body></html>`;

function shoot(name, html) {
  const h = join(tmp, name + '.html'), out = join(FE, name + '.png');
  writeFileSync(h, html);
  execFileSync(CHROME, [...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--window-size=1200,630', '--default-background-color=00000000', '--screenshot=' + out, 'file://' + h], { stdio: 'ignore' });
  console.log('wrote frontend/' + name + '.png');
}

for (const [key, f] of Object.entries(DISASTERS)) {
  const lo = f.label.toLowerCase();
  shoot('og-' + key, card({ color: f.color, label: f.label,
    tag: `<b>${f.label}</b> relief,<br>coordinated live`,
    sub: `A free live map to coordinate ${lo} relief: report needs, see who is helping where, and reach the places nobody has.` }));
}
// The India map card (homepage, multi-hazard)
shoot('og-world', card({ color: '#1d4ed8', label: 'India',
  tag: `India's disasters<br><b>on one live map</b>`,
  sub: `Cyclones, floods, landslides and earthquakes from official sources, plus community reports of who needs help, and where.` }));
// Response pages (Assam flood relief and other event pages)
shoot('og', card({ color: '#1d4ed8', label: 'Relief',
  tag: `Coordinating<br><b>community flood relief</b>`,
  sub: `Report needs, find the areas nobody has reached, and coordinate relief so no effort is doubled. English, অসমীয়া, हिन्दी and more.` }));

console.log('done. Regenerate anytime with: CHROME=/path/to/chrome node scripts/gen-og.mjs');
