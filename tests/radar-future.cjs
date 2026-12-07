const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'radar.html'), 'utf8');
function extract(name) {
  const start = html.search(new RegExp('^    (?:async )?function ' + name + '\\(', 'm'));
  assert(start >= 0, name);
  const end = html.indexOf('\n    }', start);
  return html.slice(start, end + 6);
}
function control() {
  return { textContent: '', setAttribute(key, value) { this[key] = value; } };
}
async function run() {
  const controls = Object.fromEntries(['FRAME_TIME', 'TIMELINE', 'TIMELINE_LABEL', 'TIMELINE_HINT', 'PREV_BTN', 'NEXT_BTN', 'OBSERVED_MODE', 'FUTURE_MODE', 'PLAY_BTN', 'LATEST_BTN', 'HOUR_MODE', 'DAYS_MODE'].map(name => [name, control()]));
  let image;
  const tiles = [];
  let restoredFrame;
  let tick;
  let interval;
  const point = { x: 0, y: 0 };
  const added = new Set();
  const base = Date.parse('2026-12-06T09:00:00Z') / 1000;
  const frame = time => ({ time, path: `/v2/radar/${time}` });
  let delayedFeed;
  const ctx = vm.createContext({
    ...controls, QPF_URL: 'https://example.test/MapServer', NOWCAST_HOST: 'https://example.test', URLSearchParams, AbortSignal, Intl,
    document: { getElementById: () => control() }, Date: class extends Date { static now() { return Date.parse('2026-12-06T09:00:00Z'); } },
    fetch: async url => {
      if (url.endsWith('/public/weather-maps.json')) {
        if (delayedFeed) await delayedFeed;
        return { ok: true, json: async () => ({ radar: {
          past: [frame(base - 1200), frame(base - 600)],
          nowcast: [frame(base), frame(base + 600), frame(base + 600), frame(base + 1200), frame(base + 3600)]
        } }) };
      }
      const id = Number(url.match(/\/(\d+)\/query/)[1]);
      const start = new Date(Date.UTC(2026, 11, 6, 6 * (id - 14)));
      const end = new Date(start.getTime() + 21600000);
      if (id === 16) return { ok: false };
      return { ok: true, json: async () => ({ features: [{ attributes: {
        start_time: start.toISOString().slice(0, 19).replace('T', ' '),
        end_time: end.toISOString().slice(0, 19).replace('T', ' ')
      } }] }) };
    },
    setTimeout: () => 1, clearTimeout() {},
    setInterval(callback, ms) { tick = callback; interval = ms; return 1; }, clearInterval() {},
    map: {
      getBounds: () => ({ getSouthWest: () => point, getNorthEast: () => ({ x: 800, y: 600 }) }),
      options: { crs: { project: value => value } },
      getSize: () => ({ x: 800, y: 600 }),
      removeLayer: layer => added.delete(layer), hasLayer: layer => added.has(layer)
    },
    L: { imageOverlay: (url, bounds, options) => {
      image = { url, bounds, options, on: {}, once(event, cb) { this.on[event] = cb; }, addTo() { added.add(this); } };
      return image;
    }, tileLayer(url, options) {
      const layer = {
        url, options, opacity: options.opacity, on() {}, once() {}, isLoading: () => false,
        setOpacity(value) { this.opacity = value; },
        addTo() { added.add(this); }
      };
      tiles.push(layer);
      return layer;
    } },
    futureMode: false, forecastWindows: [], forecastLayer: null, forecastIndex: 0, forecastGeneration: 0,
    forecastLoadedAt: 0, forecastMoveTimer: null, radarLayer: null, windLayer: {}, swapToken: 0, windRefreshToken: 0,
    nextHourEnabled: false, nextHourLoading: false, nextHourMessage: '', radarIndex: 1,
    nowcastFrames: [], preloadedNowcastLayers: new Map(), overlayReady: false, nowcastTileTimer: null,
    CONTROLS_CARD: { classList: { toggle() {} } }, PLAY_ICON: {}, playing: false, timer: null,
    lightningEnabled: false, clearLightning() {}, resetLightning() {},
    windVisible: false, frames: [frame(base - 1200), frame(base - 600)], animationIndex: 1, cancelInitialRadarPreload() {},
    renderFrame: index => { restoredFrame = index; }
  });
  vm.runInContext(['forecastTime', 'loadForecastWindows', 'removeForecastOverlay', 'updateNowcastPreload', 'renderForecastWindow', 'loadNowcastFrames', 'renderNowcastFrame', 'showFuture', 'showObserved', 'setProjectionStyle', 'syncRadarTimeline', 'renderRadarTimeline', 'loadNextHour', 'toggleNextHour', 'startLoop', 'stopLoop', 'getLocation'].map(extract).join('\n'), ctx);
  vm.runInContext(extract('lightningPoints'), ctx);
  const pointFeature = { geometry: { type: 'Point', coordinates: [-84.4, 33.75] }, properties: { utc: '2026-12-06T08:59:00Z' } };
  const points = ctx.lightningPoints({ type: 'FeatureCollection', features: [pointFeature, { ...pointFeature, properties: {} }] });
  assert.equal(points.length, 1);
  assert.equal(points[0].lat, 33.75);
  assert.throws(() => ctx.lightningPoints({ error: 'feed down' }));
  const markers = [];
  let densitySamples = 0;
  Object.assign(ctx, {
    lightningLayer: { clearLayers() { markers.length = 0; } }, lightningReadout: {}, lightningStatus: {},
    lightningEnabled: true, lightningData: { points, checkedAt: base * 1000 },
    lightningMessage: '', lightningSource: {},
    sampleLightningDensity() { densitySamples++; }
  });
  ctx.lightningBolts = { clearLayers() {} };
  ctx.lightningSampleKey = null;
  ctx.L.divIcon = options => options;
  ctx.L.marker = (position, options) => ({ addTo() { markers.push({ position, options }); } });
  vm.runInContext(['clearLightning', 'renderLightning', 'latestLightningPoints', 'lightningBoltIcon', 'lightningFeedDelayed'].map(extract).join('\n'), ctx);
  ctx.lightningData.points = [{ ...points[0], time: (base - 1200) * 1000 }];
  ctx.renderLightning();
  assert.equal(markers.length, 1, 'Newest available detection draws a bolt even when older than ten minutes');
  assert.equal(markers[0].options.pane, 'lightningBoltPane');
  assert.match(markers[0].options.icon.html, /<svg/);
  assert.equal(densitySamples, 0, 'Individual detections need no density sample');
  const bolt = markers[0];
  ctx.setProjectionStyle(true);
  assert.equal(markers[0], bolt, 'Projection does not clear or recreate lightning markers');
  assert(!extract('renderFrame').includes('renderLightning('), 'Radar playback does not rebuild the snapshot');
  ctx.lightningData = { points: [], stale: true, checkedAt: base * 1000 };
  ctx.renderLightning();
  assert.equal(markers.length, 0);
  assert.equal(densitySamples, 1, 'NOAA is sampled for fallback bolt positions');
  assert.match(ctx.lightningStatus.textContent, /Checking NOAA lightning activity/);
  ctx.animationIndex = 0;
  ctx.setProjectionStyle(true);
  assert.equal(densitySamples, 1, 'Playback leaves fallback bolts alone too');
  ctx.futureMode = true;
  ctx.renderLightning();
  assert(ctx.lightningReadout.hidden, 'The separate three-day forecast hides current lightning');
  assert(!html.includes('lightningDensityLayer'), 'Density imagery is never added to the map');
  assert.match(html, /id="lightningBtn" aria-pressed="true"/, 'Lightning starts selected');
  assert.match(html, /\n    loadLightning\(\);\s*loadRadarFrames\(\);/, 'Lightning loads when Radar opens');
  ctx.futureMode = false;
  ctx.animationIndex = 1;
  vm.runInContext(extract('lightningClusterCenters'), ctx);
  const pixels = new Uint8Array(8 * 5 * 4);
  for (const [x, y] of [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2], [7, 4]]) pixels[(y * 8 + x) * 4 + 3] = 255;
  const clusters = ctx.lightningClusterCenters(pixels, 8, 5);
  assert.equal(clusters.length, 2, 'Separate density areas get separate centers');
  assert.equal(clusters[0].size, 5);
  assert.equal(pixels[(clusters[0].y * 8 + clusters[0].x) * 4 + 3], 255, 'Concave cluster center stays inside the shading');
  assert.equal(ctx.lightningClusterCenters(new Uint8Array(16), 2, 2).length, 0, 'Clear tiles produce no markers');
  const fetchFixture = ctx.fetch;
  ctx.fetch = async () => ({ ok: true, json: async () => ({ lightning: { satellites: { goes18: { stale: true }, goes19: { stale: true } } } }) });
  assert(await ctx.lightningFeedDelayed([-86, 32, -82, 36]));
  assert.equal(await ctx.lightningFeedDelayed([-10, 40, 5, 55]), false);
  ctx.fetch = fetchFixture;
  ctx.lightningEnabled = false;
  ctx.params = new URLSearchParams();
  ctx.DEFAULT_LOCATION = { lat: 33.749, lon: -84.388, label: 'Atlanta, GA' };
  ctx.loadSavedLocation = () => ({ lat: 34, lon: -84, label: 'Main app location' });
  assert.equal(ctx.getLocation().label, 'Main app location', 'Direct reload uses main app location');
  ctx.params = new URLSearchParams('lat=&lon=-72');
  assert.equal(ctx.getLocation().lat, 34, 'Blank coordinate never becomes zero');
  ctx.params = new URLSearchParams('lat=0&lon=-72');
  assert.equal(ctx.getLocation().lat, 0, 'Explicit valid equator coordinate still works');
  ctx.params = new URLSearchParams('lat=91&lon=900');
  ctx.loadSavedLocation = () => null;
  assert.equal(ctx.getLocation().label, 'Atlanta, GA');
  for (const id of ['mapToggleBtn', 'refreshRadarBtn', 'windBtn', 'radarBtn', 'smoothBtn', 'snowBtn', 'radarOpacity', 'severeAlertsBtn', 'allAlertsBtn']) {
    assert(html.indexOf(`id="${id}"`) > html.indexOf('id="controlsDrawer"'), `${id} remains in Layers`);
  }
  assert(html.indexOf('id="futureMode"') > html.indexOf('id="alternateViewHeading"'), 'Three-day forecast lives in the Layers alternate view');
  assert.match(html, /id="radarViewLabel">Radar<\/span>\s*<button[^>]*id="hourMode"/, 'Radar and Next hour share one row');
  await ctx.showFuture();
  assert(!ctx.OBSERVED_MODE.hidden && ctx.HOUR_MODE.hidden, 'Forecast has a visible return control');
  assert.equal(ctx.forecastWindows[0].id, 15, 'Expired windows are skipped');
  const params = new URL(image.url).searchParams;
  assert.equal(params.get('layers'), 'show:15');
  assert.equal(params.get('bboxSR'), '3857');
  assert.equal(params.get('layerDefs'), '{"15":"qpf > 0"}');
  assert(!ctx.PLAY_BTN.hidden && ctx.LATEST_BTN.hidden);
  image.on.load();
  assert.equal(ctx.TIMELINE_HINT.textContent, '');
  ctx.startLoop();
  assert.equal(interval, 2200);
  tick();
  assert.equal(new URL(image.url).searchParams.get('layers'), 'show:17', 'Failed windows are skipped');
  assert.equal(added.size, 1);
  const staleLayer = image;
  ctx.showObserved();
  assert(ctx.OBSERVED_MODE.hidden && !ctx.HOUR_MODE.hidden, 'Radar restores the next-hour toggle');
  assert.equal(added.size, 0);
  assert.equal(restoredFrame, 1);
  assert(!ctx.PLAY_BTN.hidden && !ctx.LATEST_BTN.hidden);
  staleLayer.on.error();
  assert.equal(ctx.TIMELINE_HINT.textContent, '');
  ctx.nextHourEnabled = true;
  await ctx.loadNextHour();
  assert.equal(ctx.nowcastFrames.length, 2, 'Only distinct future frames get appended');
  assert.equal(ctx.TIMELINE.max, '3');
  assert.equal(tiles.length, 2, 'Future tiles start loading before playback reaches them');
  assert(tiles.every(layer => layer.opacity === 0 && added.has(layer)), 'Preloads stay invisible');
  ctx.startLoop();
  tiles[0].isLoading = () => true;
  tick();
  assert.equal(restoredFrame, 0, 'Past radar keeps looping if the first projection is still loading');
  tiles[0].isLoading = () => false;
  tick();
  tick();
  assert.match(ctx.FRAME_TIME.textContent, /^Forecast/);
  assert.match(tiles[0].url, /\/256\/\{z\}\/\{x\}\/\{y\}\//);
  assert.equal(tiles[0].opacity, .8, 'Playback reveals the preloaded tile layer');
  assert.equal(tiles.length, 2, 'No replacement download on playback');
  ctx.overlayReady = true;
  tick();
  ctx.overlayReady = true;
  tick();
  assert.equal(restoredFrame, 0, 'Playback wraps from forecast to first observed frame');
  assert(tiles.every(layer => layer.opacity === 0));
  ctx.renderRadarTimeline(2);
  ctx.toggleNextHour();
  assert.equal(ctx.TIMELINE.max, '1');
  assert.equal(added.size, 0, 'Disabling next hour clears the projection');
  let release;
  delayedFeed = new Promise(resolve => { release = resolve; });
  ctx.nextHourEnabled = true;
  const loading = ctx.loadNextHour();
  await ctx.showFuture();
  const qpfLayer = image;
  release();
  await loading;
  assert.equal(image, qpfLayer, 'A late nowcast response cannot replace the NOAA overlay');
  ctx.showObserved();
  assert.equal(added.size, 0);
  console.log('Radar Future checks passed: Layers controls, NOAA windows, projected overlay, failure gaps, and restored observed frame.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
