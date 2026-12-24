'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

async function run() {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'playad-output-'));
  try {
    const buildRoot = path.join(project, 'build/web-mobile');
    fs.mkdirSync(buildRoot, { recursive: true });
    fs.writeFileSync(path.join(buildRoot, 'index.html'), '<html><head></head><body>试玩广告</body></html>');
    const assetRoot = path.join(buildRoot, 'assets/nested');
    fs.mkdirSync(assetRoot, { recursive: true });
    fs.writeFileSync(path.join(assetRoot, 'data.json'), '{"name":"资源"}');
    const mainScript = path.join(buildRoot, 'assets/main/index.js');
    fs.mkdirSync(path.dirname(mainScript), { recursive: true });
    fs.writeFileSync(mainScript, 'exports.BaseConfig = { Playable: enums.EPlayableChannel.APL, BonusType: enums.EBonusType.High, IsDebugLog: true };');
    const configPath = path.join(project, 'assets/scripts/gameCommon/BaseConfig.ts');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const aplConfig = [
      'export const GameID = { Android: "com.example.playad", IOS: "id123456789" };',
      'const other = { Playable: EPlayableChannel.Facebook };',
      'export const BaseConfig = {',
      '  // Playable: EPlayableChannel.MTG,',
      '  Playable: EPlayableChannel.APL, // channel',
      '};',
    ].join('\r\n');
    const unityConfig = aplConfig.replace('EPlayableChannel.APL', 'EPlayableChannel.Unity');
    const installScript = path.join(project, 'assets/scripts/game/PlayableMgr.ts');
    fs.mkdirSync(path.dirname(installScript), { recursive: true });
    fs.writeFileSync(installScript, 'PlayableMgr.instance.channel.install(GameID);');
    const expectedBuildSize = fs.statSync(path.join(buildRoot, 'index.html')).size
      + fs.statSync(path.join(assetRoot, 'data.json')).size + fs.statSync(mainScript).size;
    for (const options of [{}, { autoBuild: true }, { openOutputOnComplete: false }, {
      autoBuild: true, openOutputOnComplete: false, channels: ['Unity'],
    }]) {
      fs.writeFileSync(configPath, options.autoBuild ? aplConfig : unityConfig);
      const events = [];
      const opened = [];
      const errors = [];
      const warnings = [];
      let builds = 0;
      const mod = { exports: {} };
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), {
        module: mod, __dirname: path.join(__dirname, '..'), process, Buffer,
        Editor: {
          Project: { path: project }, T: (key) => key,
          log() {}, success() {}, warn(message) { warnings.push(message); }, error(error) { errors.push(error); },
          Ipc: { sendToPanel(...args) { events.push(args); } },
        },
        require(name) {
          if (name === 'terser') return {};
          if (name === 'child_process') return { execFile(executable, args, options, callback) { callback(null, 'NOT_FOUND', ''); } };
          if (name === './lib/web-mobile-build') return { async buildWebMobile(projectPath, onOutput, executable, onProgress) {
            assert.strictEqual(fs.readFileSync(configPath, 'utf8'), unityConfig);
            assert(fs.readFileSync(installScript, 'utf8').includes('PlayableMgr.instance.channel.install(GameID);'));
            builds++;
            onProgress(75, 'nativeBuildScripts');
          } };
          if (name === 'electron') return { shell: { async openPath(dir) {
            assert(events.some((event) => event[1] === 'build-complete'));
            opened.push(dir);
            return '';
          } } };
          return require(name);
        },
      });
      const plugin = mod.exports;
      await plugin.messages['create-play-ad'].call(plugin, null, {
        channels: ['APL', 'Facebook', 'Unity'], bonusTypes: ['High'], customName: 'test', ...options,
      });
      assert.deepStrictEqual(errors, []);
      assert.strictEqual(builds, options.autoBuild ? 1 : 0);
      if (options.autoBuild) {
        const nativeProgress = events.filter((event) => event[1] === 'build-progress' && event[2] === 'web-mobile');
        assert.strictEqual(nativeProgress[0][3], 75);
        assert.strictEqual(nativeProgress[0][4], expectedBuildSize);
        assert.strictEqual(nativeProgress[nativeProgress.length - 1][3], 100);
        assert.strictEqual(nativeProgress[nativeProgress.length - 1][4], expectedBuildSize);
      }
      assert.strictEqual(opened.length, options.openOutputOnComplete === false ? 0 : 1);
      if (opened.length) assert.strictEqual(opened[0], path.join(project, 'build/playAd'));
      const jobs = events.find((event) => event[1] === 'build-job-names')[2];
      if (options.channels) assert.strictEqual(jobs.length, 1);
      const unityJob = jobs.find((job) => job.id === 'Unity-High');
      assert(unityJob);
      assert.match(unityJob.fileName, /^USS_ZZ_Unity_test_Highbonus_\d{8}\.html$/);
      const unityHtml = fs.readFileSync(path.join(project, 'build/playAd', unityJob.fileName), 'utf8');
      assert(unityHtml.includes('https://play.google.com/store/apps/details?id=com.example.playad'));
      assert(unityHtml.includes('https://apps.apple.com/app/id123456789'));
      assert(unityHtml.includes('window.__playAdUnityAssetsReady();'));
      assert(unityHtml.indexOf('var assetsReady = false') < unityHtml.indexOf('const packageBase64'));
      for (const job of jobs.filter((job) => job.channel !== 'Unity')) {
        const html = fs.readFileSync(path.join(project, 'build/playAd', job.fileName), 'utf8');
        assert(!html.includes('__playAdUnityAssetsReady'));
        assert(!html.includes('openUnityStore'));
        assert(html.includes('window.boot();'));
      }
      for (const job of jobs) {
        const outputPath = path.join(project, 'build/playAd', job.fileName);
        const html = fs.readFileSync(outputPath, 'utf8');
        const [, encodedPack] = /const packageBase64 = "([^"]+)"/.exec(html);
        const pack = zlib.gunzipSync(Buffer.from(encodedPack, 'base64'));
        const manifestEnd = 4 + pack.readUInt32LE(0);
        const manifest = JSON.parse(pack.toString('utf8', 4, manifestEnd));
        const [, offset, length] = manifest.find(([file]) => file === 'assets/main/index.js');
        const publishedScript = pack.toString('utf8', manifestEnd + offset, manifestEnd + offset + length);
        assert.strictEqual(/Playable:\s*enums\.EPlayableChannel\.(\w+)/.exec(publishedScript)[1], job.channel);
        const progress = events.filter((event) => event[1] === 'build-progress' && event[2] === job.id);
        assert.strictEqual(progress[progress.length - 1][3], 100);
        assert.strictEqual(progress[progress.length - 1][4], fs.statSync(outputPath).size);
        assert.strictEqual(progress[progress.length - 1][4], Buffer.byteLength(html));
        assert(progress.some((event) => event[3] < 100 && event[4] > 0));
      }
      if (options.channels) {
        fs.writeFileSync(configPath, aplConfig);
        const publish = (channel) => plugin.messages['create-play-ad'].call(plugin, null, {
          channels: [channel], autoBuild: false, openOutputOnComplete: false,
        });
        await publish('APL');
        assert.strictEqual(fs.readFileSync(configPath, 'utf8'), aplConfig);
        assert.strictEqual(builds, 1);
        await publish('Unity');
        assert.strictEqual(builds, 2, 'Changing Playable alone requires a new build');
        await publish('Unity');
        assert.strictEqual(builds, 2, 'An unchanged Unity config can reuse the build');
        const imports = "import { BaseConfig, GameID } from '../gameCommon/BaseConfig';\n";
        fs.writeFileSync(installScript, imports + 'PlayableMgr.instance.channel.install();');
        const buildCount = builds;
        events.length = 0;
        await publish('Unity');
        assert.strictEqual(fs.readFileSync(installScript, 'utf8'), imports + 'PlayableMgr.instance.channel.install(GameID);');
        assert.strictEqual(builds, buildCount + 1);
        assert.deepStrictEqual(warnings, ['create_play_ad.unityInstallCallFixed']);
        assert.deepStrictEqual(errors, []);
        assert(events.some((event) => event[1] === 'build-complete'));
      }
      // A later failed task must never open the folder, even with the option enabled.
      opened.length = 0;
      fs.renameSync(buildRoot, `${buildRoot}-hidden`);
      await plugin.messages['create-play-ad'].call(plugin, null, { openOutputOnComplete: true });
      assert.strictEqual(opened.length, 0);
      assert(events.some((event) => event[1] === 'build-failed'));
      fs.renameSync(`${buildRoot}-hidden`, buildRoot);
    }

    let panel;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../panel/index.js'), 'utf8'), {
      require, process,
      window: { localStorage: { getItem: () => JSON.stringify({ channels: ['Unity'], bonusTypes: [], openOutputOnComplete: false, disableLogs: false }) } },
      Editor: { Project: { path: project }, T: (key) => key, Panel: { extend(value) { panel = value; } } },
    });
    for (const key of Object.keys(panel.$)) panel[`$${key}`] = {};
    assert(panel.template.includes('id="openOutputOnComplete" checked'));
    assert(panel.template.includes('id="disableLogs" checked'));
    assert(panel.template.includes('<ui-checkbox id="channelUnity">Unity</ui-checkbox>'));
    panel.restoreBuildOptions();
    assert.strictEqual(panel.getBuildOptions().channels.join(','), 'Unity');
    assert.strictEqual(panel.getBuildOptions().bonusTypes.join(','), 'High');
    panel.$lowBonus.checked = true;
    assert.strictEqual(panel.getBuildOptions().bonusTypes.join(','), 'Low');
    assert.strictEqual(panel.getBuildOptions().openOutputOnComplete, false);
    assert.strictEqual(panel.getBuildOptions().disableLogs, false);
    panel.messages['build-start'].call(panel, null, [{ id: 'web-mobile', kind: 'build' }]);
    assert(panel.$progressList.innerHTML.includes('id="size-web-mobile"'));
    const sizeLabel = {};
    panel.$progressList.querySelector = (selector) => selector === '#size-APL-High' ? sizeLabel : null;
    panel.messages['build-progress'].call(panel, null, 'APL-High', 100, 1536);
    assert(sizeLabel.innerText.endsWith('1.50 KB'));
    panel.messages['build-progress'].call(panel, null, 'APL-High', 100, 2 * 1024 * 1024);
    assert(sizeLabel.innerText.endsWith('2.00 MB'));
    panel.messages['build-progress'].call(panel, null, 'APL-High', 100);
    assert(sizeLabel.innerText.endsWith('2.00 MB'), 'Missing size must preserve the last known value');
    panel.$progressList.querySelector = (selector) => selector === '#size-web-mobile' ? sizeLabel : null;
    panel.messages['build-progress'].call(panel, null, 'web-mobile', 100, 1024);
    assert(sizeLabel.innerText.endsWith('1.00 KB'));
    console.log('Output options and package size checks passed.');
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
