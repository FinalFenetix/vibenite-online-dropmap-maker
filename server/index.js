const path = require('path');
const http = require('http');
const express = require('express');
const config = require('./config');
const mapdata = require('./mapdata');
const M = require('./maps');
const buildApi = require('./api');
const attachRealtime = require('./realtime');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

let io = null;
app.use('/api', buildApi(() => io));

// map images (cached from fortnite-api.com)
const sendMap = file => (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(file, err => { if (err && !res.headersSent) res.status(503).send('Map image not available yet'); });
};
app.get('/map/blank.png', sendMap(mapdata.BLANK_FILE));
app.get('/map/labels.png', sendMap(mapdata.LABELS_FILE));

// vendor libs straight from node_modules (no CDN needed)
const nm = path.join(__dirname, '..', 'node_modules');
app.use('/vendor/leaflet', express.static(path.join(nm, 'leaflet', 'dist'), { maxAge: '7d' }));
app.use('/vendor/leaflet.heat', express.static(path.join(nm, 'leaflet.heat', 'dist'), { maxAge: '7d' }));

const pub = path.join(__dirname, '..', 'public');
app.use(express.static(pub, { extensions: ['html'], maxAge: 0 }));
app.get('/m/:id', (req, res) => res.sendFile(path.join(pub, 'editor.html')));
app.get('/explore', (req, res) => res.sendFile(path.join(pub, 'editor.html')));

const server = http.createServer(app);
io = attachRealtime(server);

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${config.PORT} is already in use.`);
    console.error('Vibenite is probably already running in another window: close it and try again.');
    console.error('Or use another port: in Command Prompt run  set PORT=3001  then  start.bat\n');
  } else console.error(err);
  process.exit(1);
});

mapdata.start().finally(() => {
  server.listen(config.PORT, () => {
    console.log(`\nVibenite Drop Maps is running:`);
    console.log(`  This PC:        http://localhost:${config.PORT}`);
    for (const list of Object.values(require('os').networkInterfaces()))
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  Same Wi-Fi/LAN: http://${a.address}:${config.PORT}`);
    console.log('');
  });
});

function shutdown() {
  console.log('Saving maps...');
  M.flushAll();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
