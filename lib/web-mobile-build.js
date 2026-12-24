'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// Creator 2.4 documents this CLI; Editor.Builder.build is an internal API.
// https://docs.cocos.com/creator/2.4/manual/zh/publish/publish-in-command-line.html
function buildWebMobile(projectPath, onOutput = () => {}, executable = process.execPath, onProgress = () => {}) {
  if (!/^cocoscreator(?:\.exe)?$/i.test(path.basename(executable))) {
    return Promise.reject(new Error('自动构建必须在 Cocos Creator 中运行。'));
  }

  const buildRoot = path.join(projectPath, 'build', 'web-mobile');
  const htmlPath = path.join(buildRoot, 'index.html');
  const previousMtime = fs.existsSync(htmlPath) ? fs.statSync(htmlPath).mtimeMs : null;
  const env = { ...process.env };
  // An Electron Node-mode environment must not be inherited by the build process.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  }

  return new Promise((resolve, reject) => {
    let outputTail = '';
    let settled = false;
    let progress = 0;
    const report = (value, stage) => {
      if (value <= progress) return;
      progress = value;
      onProgress(value, stage);
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(buildRoot);
    };
    const child = spawn(executable, [
      '--path', projectPath,
      '--build', 'platform=web-mobile;buildPath=./build',
    ], {
      cwd: projectPath,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    report(5, 'nativeBuildStarting');

    for (const stream of [child.stdout, child.stderr]) {
      let pendingLine = '';
      const consumeLine = (line) => {
        // These are completed CLI stages, not a timer-based estimate.
        if (/Start building with options|Start building project/i.test(line)) report(20, 'nativeBuildPreparing');
        if (/Finish (?:spawn|init) build-worker/i.test(line)) report(35, 'nativeBuildAssets');
        if (/Finish build-assets in worker/i.test(line)) report(75, 'nativeBuildScripts');
        if (/Start building plugin scripts/i.test(line)) report(85, 'nativeBuildPlugins');
        if (/do custom process.*build-finished/i.test(line)) report(95, 'nativeBuildFinishing');
      };
      stream.setEncoding('utf8');
      stream.on('data', (text) => {
        outputTail = (outputTail + text).slice(-6000);
        onOutput(text);
        const lines = (pendingLine + text).split(/\r?\n/);
        pendingLine = lines.pop();
        for (const line of lines) consumeLine(line);
      });
      stream.once('end', () => consumeLine(pendingLine));
    }
    child.once('error', (error) => finish(new Error(`无法启动 Creator 构建：${error.message}`)));
    child.once('close', (code, signal) => {
      if (settled) return;
      if (code !== 0 || signal) {
        finish(new Error(`Web-Mobile 构建失败（${signal || code}）。\n${outputTail}`));
        return;
      }
      try {
        // A second editor may refuse the request and exit without building.
        // Never silently package a previous build in that case.
        const currentMtime = fs.existsSync(htmlPath) ? fs.statSync(htmlPath).mtimeMs : null;
        if (currentMtime === null || currentMtime === previousMtime) {
          throw new Error(`Creator 已退出，但未生成新的 build/web-mobile/index.html。\n${outputTail}`);
        }
        report(100, 'nativeBuildFinished');
        finish();
      } catch (error) {
        finish(error);
      }
    });
  });
}

module.exports = { buildWebMobile };
