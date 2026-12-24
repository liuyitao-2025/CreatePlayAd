'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const helpers = {};
vm.runInNewContext(`${source}\nObject.assign(helpers, { getUnityMraidScript, getUnityReviewScript, readUnityGameID, fixUnityInstallCalls });`, {
  module: { exports: {} }, helpers,
  require(name) {
    if (name === 'terser' || name === './lib/web-mobile-build') return {};
    return require(name);
  },
});

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'playad-unity-check-'));
try {
  assert.strictEqual(helpers.fixUnityInstallCalls(project).foundCall, false);
  const scriptPath = path.join(project, 'assets/scripts/game/nested/PlayableMgr.ts');
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  const call = 'PlayableMgr.instance.channel.install';
  const ignored = '// ' + call + '();\r\nconst sample = "' + call + '()";\r\n';
  fs.writeFileSync(scriptPath, ignored);
  assert.strictEqual(helpers.fixUnityInstallCalls(project).foundCall, false);
  fs.writeFileSync(scriptPath, ignored + call + '(); ' + call + '(other());');
  assert.deepStrictEqual(Array.from(helpers.fixUnityInstallCalls(project).changedFiles), ['assets/scripts/game/nested/PlayableMgr.ts']);
  const fixed = "import { GameID } from '../../gameCommon/BaseConfig';\r\n" + ignored + call + '(GameID); ' + call + '(GameID);';
  assert.strictEqual(fs.readFileSync(scriptPath, 'utf8'), fixed);
  assert.strictEqual(helpers.fixUnityInstallCalls(project).changedFiles.length, 0);
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}

function scriptBody(html) {
  return /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)[1];
}

function createHarness(state, visible) {
  let boots = 0;
  let pendingScript;
  const listeners = {};
  const window = { boot() { boots++; } };
  if (state) window.mraid = {
    getState: () => state,
    isViewable: () => visible,
    addEventListener(name, callback) { listeners[name] = callback; },
  };
  vm.runInNewContext(scriptBody(helpers.getUnityMraidScript()), {
    window,
    document: {
      createElement: () => ({}),
      head: { appendChild(script) { pendingScript = script; } },
    },
  });
  return {
    window, listeners,
    get boots() { return boots; },
    get pendingScript() { return pendingScript; },
    show() { visible = true; listeners.viewableChange(true); },
  };
}

const loading = createHarness('loading', false);
loading.window.__playAdUnityAssetsReady();
assert.strictEqual(loading.boots, 0);
loading.listeners.ready();
assert.strictEqual(loading.boots, 0);
loading.show();
loading.show();
loading.window.__playAdUnityAssetsReady();
assert.strictEqual(loading.boots, 1, 'Repeated events must not restart the game');

const ready = createHarness('default', true);
assert.strictEqual(ready.boots, 0, 'MRAID alone must not start before assets');
ready.window.__playAdUnityAssetsReady();
assert.strictEqual(ready.boots, 1);

const preview = createHarness();
assert.strictEqual(preview.pendingScript.src, 'mraid.js');
preview.window.__playAdUnityAssetsReady();
assert.strictEqual(preview.boots, 0);
preview.pendingScript.onerror();
preview.pendingScript.onload();
assert.strictEqual(preview.boots, 1, 'Browser fallback must start exactly once');

const delayed = createHarness();
delayed.window.__playAdUnityAssetsReady();
delayed.window.mraid = {
  getState: () => 'default', isViewable: () => true,
  addEventListener() {},
};
delayed.pendingScript.onload();
assert.strictEqual(delayed.boots, 1, 'Loaded MRAID must release ready assets');

const storeScript = scriptBody(helpers.getUnityReviewScript({ Android: 'com.example.game', IOS: 'id123' }));
for (const [userAgent, expected] of [
  ['Android', 'https://play.google.com/store/apps/details?id=com.example.game'],
  ['iPhone', 'https://apps.apple.com/app/id123'],
]) {
  let opened;
  const window = { mraid: { open(url) { opened = url; } } };
  vm.runInNewContext(storeScript, { window, navigator: { userAgent } });
  window.openUnityStore();
  assert.strictEqual(opened, expected);
  delete window.mraid;
  assert.doesNotThrow(() => window.openUnityStore());
}

console.log('Unity startup and store checks passed.');
