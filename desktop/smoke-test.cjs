// Checks the packaged game files are served correctly: the page, a game
// route, a 3D asset and a texture. Runs in the build before making the .exe.
const path = require('path');
const http = require('http');
const { startServer } = require('./server.cjs');
const get = url => new Promise((ok, fail) => http.get(url, r => { let n = 0; r.on('data', c => { n += c.length; }); r.on('end', () => ok({ status: r.statusCode, type: r.headers['content-type'], bytes: n })); }).on('error', fail));
(async () => {
  const { server, url } = await startServer(path.join(__dirname, 'app'));
  const checks = [
    ['index.html', '', 'text/html'],
    ['game route falls back to the game', 'some/game/route', 'text/html'],
    ['tank model', 'assets/factions/tank-hull.glb', 'model/gltf-binary'],
    ['grass texture', 'assets/textures/grass/diffuse.jpg', 'image/jpeg'],
  ];
  let bad = 0;
  for (const [name, p, type] of checks) {
    const r = await get(url + p);
    const ok = r.status === 200 && (r.type || '').startsWith(type) && r.bytes > 0;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${r.status} ${r.type} ${r.bytes} bytes`);
    if (!ok) bad++;
  }
  const missing = await get(url + 'assets/does-not-exist.png');
  console.log(`${missing.status === 404 ? 'ok  ' : 'FAIL'} missing file gives 404: ${missing.status}`); if (missing.status !== 404) bad++;
  const escape = await get(url + '..%2f..%2fpackage.json');
  console.log(`${escape.status !== 200 ? 'ok  ' : 'FAIL'} cannot read files outside the game: ${escape.status}`); if (escape.status === 200) bad++;
  server.close();
  process.exit(bad ? 1 : 0);
})();
