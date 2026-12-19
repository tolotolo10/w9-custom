// Bare connection test: the app's ble.js and the probe's device request, nothing else on the page.
import { makeLink } from './ble.js';
import { PROBE_SERVICES } from './protocol.js';
const $ = (id) => document.getElementById(id);
const lines = [], t0 = Date.now();
const log = (s) => { lines.push(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`); $('log').textContent = lines.join('\n'); };
let frames = 0;
const link = makeLink({
  onValue: (u8) => { if (++frames <= 3 || frames % 20 === 0) log(`frame ${frames}: ${[...u8].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`); },
  onState: (s, n) => { log(`state ${s}${n ? ' ' + n : ''}`); $('state').textContent = s === 'on' ? 'Connected' : s === 'off' ? 'Not connected' : 'Connecting…'; },
  onStep: (s, why) => log(why ? `${s}: ${why}` : `step ${s}`),
  onError: (e) => log(`error ${e?.name}: ${e?.message}`),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});
log(`page loaded · ${navigator.userAgent}`);
$('go').onclick = async () => {
  try {
    log('Connect tapped');
    const d = link.device ?? await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PROBE_SERVICES });
    log(`device ${d.name || '?'}`);
    await link.open(d);
  } catch (e) { log(`failed ${e?.name}: ${e?.message}`); link.close(); }
};
$('stop').onclick = () => { link.close(); log('Disconnect tapped'); };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Copy failed'; } };
