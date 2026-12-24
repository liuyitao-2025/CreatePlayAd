'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

function createBuildHarness() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout.setEncoding = child.stderr.setEncoding = () => {};
  let mtime = 100;
  let invocation;
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/web-mobile-build.js'), 'utf8'), {
    module: mod,
    process: { execPath: 'C:/Creator/CocosCreator.exe', env: { ELECTRON_RUN_AS_NODE: '1', TEST_VALUE: 'kept' } },
    require(name) {
      if (name === 'fs') return { existsSync: () => mtime !== null, statSync: () => ({ mtimeMs: mtime }) };
      if (name === 'child_process') return { spawn(...args) { invocation = args; return child; } };
      return require(name);
    },
  });
  return {
    build: mod.exports.buildWebMobile, child,
    getInvocation: () => invocation,
    setMtime(value) { mtime = value; },
  };
}

async function run() {
  const h = createBuildHarness();
  let resolved = false;
  const messages = [];
  const stages = [];
  const task = h.build('C:/Project with spaces', (text) => messages.push(text), undefined,
    (progress, stage) => stages.push({ progress, stage })).then(() => { resolved = true; });
  const [executable, args, options] = h.getInvocation();
  assert.strictEqual(executable, 'C:/Creator/CocosCreator.exe');
  assert.deepStrictEqual(Array.from(args), ['--path', 'C:/Project with spaces', '--build', 'platform=web-mobile;buildPath=./build']);
  assert.strictEqual(options.shell, false);
  assert.strictEqual(options.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.strictEqual(options.env.TEST_VALUE, 'kept');
  h.child.stdout.emit('data', 'Start building with options : {}\nFinish init build-');
  h.child.stdout.emit('data', 'worker\nFinish build-assets in worker\n');
  h.child.stderr.emit('data', 'Start building plugin scripts\n');
  h.child.stdout.emit('data', 'Builder: do custom process [build-finished]\n');
  // Earlier messages arriving later must not move progress backwards.
  h.child.stdout.emit('data', 'Finish spawn build-worker\n');
  await Promise.resolve();
  assert.strictEqual(resolved, false, 'Packaging must wait for the build process to close');
  assert.deepStrictEqual(stages.map((s) => s.progress), [5, 20, 35, 75, 85, 95]);
  h.setMtime(200);
  h.child.emit('close', 0, null);
  await task;
  assert.strictEqual(resolved, true);
  assert(messages.some((message) => message.includes('build-assets')));
  assert.strictEqual(stages[stages.length - 1].progress, 100);

  for (const code of [1, 36, null]) {
    const failure = createBuildHarness();
    const progressValues = [];
    const result = failure.build('C:/Project', undefined, undefined, (value) => progressValues.push(value));
    failure.child.stderr.emit('data', 'build error details');
    failure.child.emit('close', code, code === null ? 'SIGTERM' : null);
    await assert.rejects(result, /build error details/);
    assert(!progressValues.includes(100), 'Failed builds must not report 100%');
  }
  for (const mtime of [100, null]) {
    const stale = createBuildHarness();
    const result = stale.build('C:/Project');
    stale.setMtime(mtime);
    stale.child.emit('close', 0, null);
    await assert.rejects(result, /index\.html/);
  }
  const launchFailure = createBuildHarness();
  const result = launchFailure.build('C:/Project');
  launchFailure.child.emit('error', new Error('ENOENT'));
  launchFailure.child.emit('close', -1, null);
  await assert.rejects(result, /ENOENT/);

  // Check the caller does not package anything when the automatic build fails,
  // and cannot launch a second task while awaiting the first build.
  let rejectBuild;
  let builds = 0;
  let reads = 0;
  let writes = 0;
  const events = [];
  const main = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), {
    module: main, __dirname: path.join(__dirname, '..'),
    process: { execPath: 'C:/Creator/CocosCreator.exe' },
    Editor: {
      Project: { path: 'C:/Project' }, T: (key) => key,
      log() {}, error() {}, success() {},
      Ipc: { sendToPanel(...args) { events.push(args); } },
    },
    require(name) {
      if (name === 'fs') return { readFileSync() { reads++; }, writeFileSync() { writes++; } };
      if (name === 'terser') return {};
      if (name === './lib/web-mobile-build') return {
        buildWebMobile() { builds++; return new Promise((resolve, reject) => { rejectBuild = reject; }); },
      };
      return require(name);
    },
  });
  const plugin = main.exports;
  const first = plugin.messages['create-play-ad'].call(plugin, null, { autoBuild: true });
  await plugin.messages['create-play-ad'].call(plugin, null, { channels: ['Facebook'] });
  assert.strictEqual(builds, 1);
  assert.strictEqual(reads, 0);
  assert.strictEqual(writes, 0);
  assert(events.find((event) => event[1] === 'build-start')[2].some((job) => job.id === 'web-mobile'));
  rejectBuild(new Error('build failed'));
  await first;
  assert.strictEqual(writes, 0);
  assert.strictEqual(plugin.isBuilding, false);
  assert(events.some((event) => event[1] === 'build-failed'));
  assert(events.some((event) => event[1] === 'build-task-failed' && event[2] === 'web-mobile'));
  assert(!events.some((event) => event[1] === 'build-complete'));

  // The next plain Create action cannot inherit the previous build-and-publish action.
  await plugin.messages['create-play-ad'].call(plugin, null, {});
  assert.strictEqual(builds, 1);
  const lastStart = events.filter((event) => event[1] === 'build-start').pop();
  assert(!lastStart[2].some((job) => job.id === 'web-mobile'));

  let panel;
  const sent = [];
  const warnings = [];
  const errors = [];
  let unitySource = 'export const GameID = { Android: "old.game", IOS: "id123" };';
  let sourceMtime = 10;
  let buildMtime = 20;
  let sourceWrites = 0;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../panel/index.js'), 'utf8'), {
    Editor: {
      Project: { path: 'C:/Project' }, T: (key) => key,
      warn: (message) => warnings.push(message),
      error: (message) => errors.push(message),
      success() {},
      Panel: { extend(value) { panel = value; } },
      Ipc: { sendToMain(...args) { sent.push(args); } },
    },
    require(name) {
      if (name === 'fs') return {
        existsSync: (file) => file.endsWith('index.html'),
        readFileSync: () => unitySource,
        writeFileSync(file, source) {
          unitySource = source;
          sourceMtime = 30;
          sourceWrites++;
        },
        statSync: (file) => ({ mtimeMs: file.endsWith('index.html') ? buildMtime : sourceMtime }),
      };
      return require(name);
    },
  });
  for (const key of Object.keys(panel.$)) {
    panel[`$${key}`] = {
      checked: key === 'channelAPL' || key === 'highBonus',
      value: key === 'projectType' ? 'ZZ' : 'PotDragon3',
      classList: { toggle() {} },
      addEventListener(event, callback) { this[event] = callback; },
    };
  }
  panel.initLayer();
  assert(!panel.template.includes('id="autoBuild"'));
  panel.$buildPublish.confirm();
  assert.strictEqual(sent[0][1].autoBuild, true);
  assert.strictEqual(panel.$btn.disabled, true);
  assert.strictEqual(panel.$buildPublish.disabled, true);
  panel.$btn.confirm();
  assert.strictEqual(sent.length, 1, 'Both buttons must reject duplicate clicks');
  panel.messages['build-failed'].call(panel, null, 'failure');
  assert.strictEqual(panel.$btn.disabled, false);
  assert.strictEqual(panel.$buildPublish.disabled, false);
  panel.$btn.confirm();
  assert.strictEqual(sent[1][1].autoBuild, false);
  panel.messages['build-failed'].call(panel, null, 'failure');

  panel.$channelUnity.checked = true;
  panel.$unityAndroid.value = 'old.game';
  panel.$unityIOS.value = 'id123';
  panel.$btn.confirm();
  assert.strictEqual(sent.filter(([name]) => name.endsWith(':create-play-ad')).pop()[1].autoBuild, false);
  assert.strictEqual(sourceWrites, 0, 'Unchanged IDs do not rewrite the source');
  panel.messages['build-complete'].call(panel);

  panel.$unityAndroid.value = 'new.game';
  panel.$btn.confirm();
  assert.match(unitySource, /Android: 'new\.game'/);
  assert.strictEqual(warnings.pop(), 'create_play_ad.unityConfigBuildRequired');
  assert.strictEqual(sent.filter(([name]) => name.endsWith(':create-play-ad')).pop()[1].autoBuild, true);
  panel.messages['build-failed'].call(panel, null, 'failure');
  panel.$btn.confirm();
  assert.strictEqual(sent.filter(([name]) => name.endsWith(':create-play-ad')).pop()[1].autoBuild, true);
  assert.strictEqual(sourceWrites, 1, 'Retry builds the saved source without rewriting it');
  buildMtime = 40;
  panel.messages['build-complete'].call(panel);
  panel.$btn.confirm();
  assert.strictEqual(sent.filter(([name]) => name.endsWith(':create-play-ad')).pop()[1].autoBuild, false);
  panel.messages['build-complete'].call(panel);

  panel.$unityIOS.value = '';
  const messagesBeforeInvalidSave = sent.length;
  panel.$btn.confirm();
  assert.strictEqual(sent.length, messagesBeforeInvalidSave);
  assert.strictEqual(errors.pop(), 'create_play_ad.unityGameIDRequired');

  panel.$unityIOS.value = 'id456';
  buildMtime = 25;
  panel.initEvent();
  panel.$saveUnityConfig.confirm();
  assert.match(unitySource, /IOS: 'id456'/);
  assert.strictEqual(panel.$unityConfigStatus.innerText, 'create_play_ad.unityGameIDHint');
  panel.unbuiltUnityConfig = false; // Simulate reopening the panel after a manual save.
  panel.$btn.confirm();
  assert.strictEqual(sent.filter(([name]) => name.endsWith(':create-play-ad')).pop()[1].autoBuild, true);
  assert.strictEqual(sourceWrites, 2);
  console.log('Automatic build regression checks passed.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
