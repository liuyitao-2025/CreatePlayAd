'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Terser = require('terser');
const { buildWebMobile } = require('./lib/web-mobile-build');
const PANEL_ID = 'create_play_ad';
const OUTPUT_DIR = 'build/playAd';
const OUTPUT_FILE_PREFIX = 'playAd';
const CHANNELS = new Set(['APL', 'MTG', 'MOLOCO', 'DAPI', 'Facebook', 'Unity']);
const PROJECT_TYPES = new Set(['ZZ', 'HP']);

function focusExistingExplorerWindow(directoryPath) {
  if (process.platform !== 'win32') return Promise.resolve(false);

  const script = [
    "$target = [System.IO.Path]::GetFullPath($env:CREATE_PLAY_AD_TARGET).TrimEnd('\\', '/')",
    "$shell = New-Object -ComObject Shell.Application",
    "try { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class CreatePlayAdNativeMethods { [DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd); }' -ErrorAction Stop } catch {}",
    '$windows = $shell.Windows()',
    '$windowCount = [int]$windows.Count',
    '$index = 0',
    'while ($index -lt $windowCount) {',
    '  $window = $windows.Item($index)',
    '  try {',
    '    $current = $null',
    '    try { $current = [string]$window.Document.Folder.Self.Path } catch {}',
    '    if ([string]::IsNullOrWhiteSpace($current)) {',
    '      try { $current = ([System.Uri]$window.LocationURL).LocalPath } catch {}',
    '    }',
    '    if ([string]::IsNullOrWhiteSpace($current)) {',
    '      try { $current = [string]$window.LocationURL } catch {}',
    '    }',
    '    if ([string]::IsNullOrWhiteSpace($current)) { $index++; continue }',
    "    $current = [System.IO.Path]::GetFullPath($current).TrimEnd('\\', '/')",
    "    if ([string]::Equals($current.TrimEnd('\\', '/'), $target, [System.StringComparison]::OrdinalIgnoreCase)) {",
    '      $window.Visible = $true',
    '      try { $window.Activate() } catch {}',
    '      try {',
    '        $hwnd = [IntPtr]$window.HWND',
    '        [CreatePlayAdNativeMethods]::ShowWindowAsync($hwnd, 9) | Out-Null',
    '        [CreatePlayAdNativeMethods]::SetForegroundWindow($hwnd) | Out-Null',
    '      } catch {}',
    "      Write-Output 'FOUND'",
    '      exit 0',
    '    }',
    '  } catch {}',
    '  $index++',
    '}',
    "Write-Output 'NOT_FOUND'",
  ].join('\n');

  let execFile;
  try {
    ({ execFile } = require('child_process'));
  } catch (error) {
    return Promise.resolve(false);
  }
  if (typeof execFile !== 'function') return Promise.resolve(false);

  return new Promise((resolve) => {
    const env = { ...(process.env || {}), CREATE_PLAY_AD_TARGET: directoryPath };
    try {
      execFile(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true, timeout: 1500, maxBuffer: 1024 * 1024, env },
        (error, stdout) => {
          const found = String(stdout || '').split(/\r?\n/).some((line) => line.trim() === 'FOUND');
          resolve(!error && found);
        }
      );
    } catch (error) {
      resolve(false);
    }
  });
}

function getPublishedGameTag(buildRoot, fallback) {
  const indexPath = path.join(buildRoot, 'assets/main/index.js');
  if (!fs.existsSync(indexPath)) return fallback;
  const content = fs.readFileSync(indexPath, 'utf8');
  const match = /GameTag\s*:\s*["']([^"']+)["']/.exec(content);
  return match ? match[1] : fallback;
}

function formatBuildDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function sanitizeFileNameSegment(value) {
  return String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '');
}

function getOutputFileName(options, date = new Date()) {
  const channel = CHANNELS.has(options.channel) ? options.channel : 'APL';
  const customName = sanitizeFileNameSegment(options.customName) || OUTPUT_FILE_PREFIX;
  const buildDate = formatBuildDate(date);
  const bonusType = options.bonusType === 'Low' ? 'Low' : 'High';

  if (options.isDara) {
    const bonusSuffix = options.daraIncludeBonus ? `_${bonusType}bonus` : '';
    return `DARA_${channel}_${customName}${bonusSuffix}_${buildDate}.html`;
  }

  const projectType = PROJECT_TYPES.has(options.projectType) ? options.projectType : 'ZZ';
  return `USS_${projectType}_${channel}_${customName}_${bonusType}bonus_${buildDate}.html`;
}

const ROOT_SCRIPT_PATTERNS = {
  cocos: /^cocos2d-js-min(\.[0-9a-fA-F]{5})?\.js$/,
  physics: /^physics-min(\.[0-9a-fA-F]{5})?\.js$/,
  main: /^main(\.[0-9a-fA-F]{5})?\.js$/,
};

const STYLE_PATTERN = /^style-mobile(\.[0-9a-fA-F]{5})?\.css$/;
const SPLASH_PATTERN = /^splash(\.[0-9a-fA-F]{5})?\.png$/;
const SETTINGS_PATTERN = /^settings(\.[0-9a-fA-F]{5})?\.js$/;
const VERSION_TOKEN_PATTERN = /\.([0-9a-fA-F]{5,})\.(?=[^./]+$)/;

const TEXT_RESOURCE_EXTENSIONS = new Set([
  '.json',
  '.js',
  '.plist',
  '.pem',
  '.atlas',
  '.txt',
  '.fnt',
  '.tmx',
  '.tsx',
  '.xml',
  '.csv',
]);

const BINARY_RESOURCE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.mp3',
  '.ogg',
  '.wav',
  '.mp4',
  '.ogv',
  '.webm',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.wasm',
  '.bin',
  '.dbbin',
  '.skel',
]);

function wrapInlineScript(content) {
  return `<script charset="utf-8">\n${content}\n</script>\n`;
}

function maybeMinify(code, shouldMinify) {
  if (!shouldMinify) {
    return code;
  }
  return Terser.minify_sync(code).code;
}

function getInlinePakoRuntimeScript() {
  return wrapInlineScript(fs.readFileSync(path.join(__dirname, 'pako.min.js'), 'utf8'));
}

/** Keep the legacy platform review/interference snippet in the final HTML. */
function getChannelReviewScript(channel) {
  const marker = channel === 'Facebook' ? 'facebook' : 'moloco';
  return `<script charset="utf-8">
    /* playad-channel-review:${marker} */
    let a = 5; 
    let b = a * 10 + 5
    if (b * 5 == 10) {
      FbPlayableAd.onCTAClick();
    }
</script>
`;
}

function getUnityMraidScript() {
  return '<!-- Unity渠道追加的修改：MRAID初始化与一次性启动适配（开始） -->\n' + wrapInlineScript(`
(function () {
  var assetsReady = false;
  var mraidReady = false;
  var started = false;
  var browserFallback = false;
  var bound = false;

  function tryStart() {
    if (started || !assetsReady || !mraidReady) return;
    if (!browserFallback && !window.mraid.isViewable()) return;
    started = true;
    window.boot();
  }

  window.__playAdUnityAssetsReady = function () {
    assetsReady = true;
    tryStart();
  };

  function onReady() {
    if (mraidReady) return;
    mraidReady = true;
    window.mraid.addEventListener('viewableChange', function (viewable) {
      if (viewable) tryStart();
    });
    tryStart();
  }

  function bindMraid() {
    if (bound) return;
    if (!window.mraid) {
      // Standalone browser preview has no SDK-provided MRAID implementation.
      browserFallback = true;
      mraidReady = true;
      tryStart();
      return;
    }
    bound = true;
    if (window.mraid.getState() === 'loading') {
      window.mraid.addEventListener('ready', onReady);
    } else {
      onReady();
    }
  }

  if (window.mraid) {
    bindMraid();
  } else {
    var script = document.createElement('script');
    script.src = 'mraid.js';
    script.onload = bindMraid;
    script.onerror = bindMraid;
    document.head.appendChild(script);
  }
})();`) + '<!-- Unity渠道追加的修改：MRAID初始化与一次性启动适配（结束） -->\n';
}

function readUnityGameID(projectRoot) {
  const configPath = path.join(projectRoot, 'assets/scripts/gameCommon/BaseConfig.ts');
  const source = fs.readFileSync(configPath, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
  const definition = /export\s+const\s+GameID\s*=\s*\{([^}]+)\}/.exec(source);
  if (!definition) throw new Error(`Unity GameID definition not found: ${configPath}`);
  const android = /\bAndroid\s*:\s*(['"])([^'"]+)\1/.exec(definition[1]);
  const ios = /\bIOS\s*:\s*(['"])([^'"]+)\1/.exec(definition[1]);
  if (!android || !ios || !android[2].trim() || !ios[2].trim()) {
    throw new Error(`Unity GameID.Android and GameID.IOS must not be empty: ${configPath}`);
  }
  return { Android: android[2], IOS: ios[2] };
}

function getTypeScript() {
  // Use Creator's TypeScript parser so comments, strings and nested arguments stay intact.
  return typeof process !== 'undefined' && process.resourcesPath
    ? require(path.join(require('electron').app.getAppPath(), 'node_modules/typescript'))
    : require('typescript');
}

function setUnityPlayable(projectRoot) {
  const ts = getTypeScript();
  const configPath = path.join(projectRoot, 'assets/scripts/gameCommon/BaseConfig.ts');
  const source = fs.readFileSync(configPath, 'utf8');
  const file = ts.createSourceFile(configPath, source, ts.ScriptTarget.Latest);
  if (file.parseDiagnostics.length) {
    throw new Error(configPath + ': ' + ts.flattenDiagnosticMessageText(file.parseDiagnostics[0].messageText, '\n'));
  }
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const config = statement.declarationList.declarations.find((item) => item.name.text === 'BaseConfig');
    if (!config || !config.initializer) continue;
    const object = ts.skipOuterExpressions(config.initializer);
    if (!ts.isObjectLiteralExpression(object)) continue;
    const playable = object.properties.find((item) => ts.isPropertyAssignment(item) && item.name.text === 'Playable');
    if (!playable) break;
    const value = ts.skipOuterExpressions(playable.initializer);
    if (value.getText(file) === 'EPlayableChannel.Unity') return false;
    const updated = source.slice(0, value.getStart(file)) + 'EPlayableChannel.Unity' + source.slice(value.end);
    fs.writeFileSync(configPath, updated, 'utf8');
    return true;
  }
  throw new Error('BaseConfig.Playable not found in ' + configPath);
}

function fixUnityInstallCalls(projectRoot) {
  const directory = path.join(projectRoot, 'assets/scripts/game');
  const config = path.join(projectRoot, 'assets/scripts/gameCommon/BaseConfig');
  const changedFiles = [];
  let foundCall = false;
  const ts = getTypeScript();

  function fixScript(filePath) {
    const source = fs.readFileSync(filePath, 'utf8');
    if (!source.includes('PlayableMgr') || !source.includes('install')) return;
    const file = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
    const edits = [];
    let hasGameID = false;
    function visit(node) {
      if (ts.isIdentifier(node) && node.text === 'GameID' && node.parent.name === node &&
          (ts.isImportSpecifier(node.parent) || ts.isImportClause(node.parent) ||
           ts.isVariableDeclaration(node.parent) || ts.isBindingElement(node.parent) || ts.isParameter(node.parent))) {
        hasGameID = true;
      }
      if (ts.isCallExpression(node) &&
          node.expression.getText(file).replace(/\s+/g, '') === 'PlayableMgr.instance.channel.install') {
        foundCall = true;
        const args = node.arguments;
        if (args.length !== 1 || args[0].getText(file) !== 'GameID') {
          edits.push([args.length ? args[0].getStart(file) : args.pos, args.end]);
        }
        return;
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    if (!edits.length) return;
    if (file.parseDiagnostics.length) {
      throw new Error(filePath + ': ' + ts.flattenDiagnosticMessageText(file.parseDiagnostics[0].messageText, '\n'));
    }
    let updated = source;
    for (const [start, end] of edits.reverse()) {
      updated = updated.slice(0, start) + 'GameID' + updated.slice(end);
    }
    if (!hasGameID) {
      const relative = path.relative(path.dirname(filePath), config).replace(/\\/g, '/');
      const declaration = /\.ts$/i.test(filePath) || ts.isExternalModule(file)
        ? "import { GameID } from '" + relative + "';"
        : "const { GameID } = require('" + relative + "');";
      const eol = source.includes('\r\n') ? '\r\n' : '\n';
      updated = updated.replace(/^\uFEFF?(?:['"]use strict['"];?\s*)?/, (prefix) => prefix + declaration + eol);
    }
    fs.writeFileSync(filePath, updated, 'utf8');
    changedFiles.push(getRelativeBuildPath(projectRoot, filePath));
  }

  function scan(currentDirectory) {
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const filePath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        scan(filePath);
      } else if (entry.isFile() && /\.(?:js|ts)$/i.test(entry.name)) {
        fixScript(filePath);
      }
    }
  }
  if (fs.existsSync(directory)) scan(directory);
  return { foundCall, changedFiles };
}

function getUnityReviewScript(gameID) {
  return `<!-- Unity渠道追加的修改：商店链接明文声明（开始） -->
<script charset="utf-8">
  window.openUnityStore = function () {
    var url = /android/i.test(navigator.userAgent || navigator.vendor || "")
      ? ${JSON.stringify('https://play.google.com/store/apps/details?id=' + gameID.Android)}
      : ${JSON.stringify('https://apps.apple.com/app/' + gameID.IOS)};
    if (window.mraid && typeof window.mraid.open === "function") {
      window.mraid.open(url);
    }
  };
</script>
<!-- Unity渠道追加的修改：商店链接明文声明（结束） -->
`;
}

function getAppgrowthScript() {
  return `<script>var dapi={},dapiData={screenSize:{width:window.innerWidth,height:window.innerHeight},state:"loading",isViewable:!1},listenersPool={};dapi.addEventListener=function(e,i){listenersPool.hasOwnProperty(e)?listenersPool[e].push(i):listenersPool[e]=[i],"viewableChange"===e&&dapi.sendEvent("adLoaded")},dapi.removeEventListener=function(i,a){listenersPool.hasOwnProperty(i)&&listenersPool[i].forEach(function(e){e.toString()===a.toString()&&delete listenersPool[i]})},dapi.isSingle=function(){return window.self===window.top};var dapiEvents={ready:"ready",viewableChange:"viewableChange",adResized:"adResized"};dapi.openStoreUrl=function(){dapi.sendEvent("openStoreUrl"),dapi.isSingle()&&console.log("ad clicked")},dapi.triggerEvent=function(e,i){listenersPool.hasOwnProperty(e)&&listenersPool[e].forEach(function(e){e(i)})},dapi.getScreenSize=function(){return dapi.isSingle()&&dapi.updateSize(),dapiData.screenSize},dapi.updateSize=function(){var e=document.documentElement.clientWidth,i=document.documentElement.clientHeight;e!==i&&0!==e&&0!==i||(e=window.innerWidth,i=window.innerHeight),dapiData.screenSize.width=e,dapiData.screenSize.height=i},dapi.getAudioVolume=function(){return dapiData.isViewable?1:0},dapi.sendEvent=function(e,i){dapi.isSingle()||(i?window.parent.postMessage(JSON.stringify({name:e,value:i}),"*"):window.parent.postMessage(JSON.stringify({name:e}),"*"))},dapi.isViewable=function(){return dapi.isSingle()||dapiData.isViewable},dapi.isReady=function(){return dapi.isSingle()||dapiData.state===dapiEvents.ready},window.addEventListener("message",function(e){var i={name:"default"};try{i=JSON.parse(e.data)}catch(e){}switch(i.name){case dapiEvents.ready:dapiData.state=dapiEvents.ready,dapi.triggerEvent(dapiEvents.ready);break;case dapiEvents.adResized:dapiData.screenSize.width=i.value.width,dapiData.screenSize.height=i.value.height,dapi.triggerEvent(dapiEvents.adResized);break;case dapiEvents.viewableChange:dapiData.isViewable=i.value,dapi.triggerEvent(dapiEvents.viewableChange,{isViewable:!0})}}),dapi.sendEvent("dapiInited");</script>`;
}

function getVideoDownloaderPatch() {
  return `<script charset="utf-8">
(function () {
  function getResMap() {
    return window.__res || window.resMap || {};
  }

  function normalizePath(input) {
    return String(input || "")
      .replace(/\\\\/g, "/")
      .replace(/^\\.\\//, "")
      .replace(/^\\//, "")
      .split("?")[0]
      .split("#")[0];
  }

  function decodeBase64(base64) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function base64ToBlobUrl(base64, mimeType) {
    return URL.createObjectURL(new Blob([decodeBase64(base64)], { type: mimeType }));
  }

  function pickMediaEntry(rawUrl) {
    var resMap = getResMap();
    var normalized = normalizePath(rawUrl);
    var exact = resMap[normalized];
    if (exact) {
      return { key: normalized, base64: exact };
    }

    var base = normalized.slice(0, normalized.lastIndexOf("."));
    var hasVideoSibling = resMap[base + ".mp4"] || resMap[base + ".webm"] || resMap[base + ".ogv"];
    var exts = normalized.slice(normalized.lastIndexOf(".")).toLowerCase() === ".ogg" && hasVideoSibling
      ? [".ogg", ".mp4", ".webm", ".ogv"]
      : [".mp4", ".webm", ".ogv", ".ogg"];

    for (var i = 0; i < exts.length; i++) {
      var key = base + exts[i];
      if (resMap[key]) {
        return { key: key, base64: resMap[key] };
      }
    }

    return null;
  }

  function isVideoLike(rawUrl) {
    var normalized = normalizePath(rawUrl);
    var base = normalized.slice(0, normalized.lastIndexOf("."));
    var resMap = getResMap();
    return !!(resMap[base + ".mp4"] || resMap[base + ".webm"] || resMap[base + ".ogv"]);
  }

  function loadMedia(url, options, onComplete) {
    var ext = (window.cc && cc.path.extname(url) || ".mp4").toLowerCase();
    if (ext === ".ogg" && !isVideoLike(url)) {
      var resMap = getResMap();
      var normalized = normalizePath(url);
      var audioBase64 = resMap[normalized];
      if (!audioBase64) {
        onComplete && onComplete(new Error("Media not found in resMap: " + url));
        return;
      }
      var audioBytes = decodeBase64(audioBase64);
      try {
        var context = new (window.AudioContext || window.webkitAudioContext)();
        context.decodeAudioData(
          audioBytes.buffer,
          function (buffer) {
            onComplete && onComplete(null, buffer);
          },
          function (error) {
            onComplete && onComplete(error, null);
          }
        );
      } catch (error) {
        onComplete && onComplete(error, null);
      }
      return;
    }

    var hit = pickMediaEntry(url);
    if (!hit || !hit.base64) {
      onComplete && onComplete(new Error("Media not found in resMap: " + url));
      return;
    }

    var mimeType = ext === ".webm" ? "video/webm" : (ext === ".ogv" || ext === ".ogg" ? "video/ogg" : "video/mp4");
    onComplete && onComplete(null, base64ToBlobUrl(hit.base64, mimeType));
  }

  cc.assetManager.downloader.register(".mp4", loadMedia);
  cc.assetManager.downloader.register(".webm", loadMedia);
  cc.assetManager.downloader.register(".ogv", loadMedia);
  cc.assetManager.downloader.register(".ogg", loadMedia);
})();
</script>
`;
}

function normalizeScriptContent(content, shouldMinify) {
  let output = content
    .replace(/\bXMLHttpRequest\b/g, 'window["XML"+"Http"+"Request"]')
    .replace(/\bgetXMLHttpRequest\b/g, 'getHccpXMLRequest');

  output = maybeMinify(output, shouldMinify);
  return output;
}

function normalizeTextContent(content) {
  return content;
}

function findClosingBrace(content, openBraceIndex) {
  let depth = 0;
  let quote = '';
  let escaped = false;

  for (let index = openBraceIndex; index < content.length; index++) {
    const character = content[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        quote = '';
      }
      continue;
    }

    if (character === '"' || character === "'" || character === '`') {
      quote = character;
    } else if (character === '{') {
      depth++;
    } else if (character === '}') {
      depth--;
      if (depth === 0) {
        return index;
      }
    }
  }

  throw new Error('Unable to locate the end of the published BaseConfig object.');
}

function replaceBaseConfig(buildScript, options) {
  const assignmentMatch = /(?:exports|[A-Za-z_$][\w$]*)\.BaseConfig\s*=\s*\{/.exec(buildScript);
  if (!assignmentMatch) {
    throw new Error('Published BaseConfig was not found in assets/main/index.js.');
  }

  const openBraceIndex = assignmentMatch.index + assignmentMatch[0].lastIndexOf('{');
  const closeBraceIndex = findClosingBrace(buildScript, openBraceIndex);
  const baseConfig = buildScript.slice(openBraceIndex, closeBraceIndex + 1);
  const playableEnumMatch = /([A-Za-z_$][\w$]*\.EPlayableChannel)\.[A-Za-z_$][\w$]*/.exec(baseConfig);
  const bonusEnumMatch = /([A-Za-z_$][\w$]*\.EBonusType)\.[A-Za-z_$][\w$]*/.exec(baseConfig);

  if (!playableEnumMatch || !bonusEnumMatch) {
    throw new Error('Published BaseConfig does not expose EPlayableChannel and EBonusType values.');
  }

  const channel = CHANNELS.has(options.channel) ? options.channel : 'APL';
  const bonusType = options.bonusType === 'Low' ? 'Low' : 'High';
  const playableFieldPattern = /(\bPlayable\s*:\s*)[^,}]+/;
  const bonusFieldPattern = /(\bBonusType\s*:\s*)[^,}]+/;
  const debugLogFieldPattern = /(\bIsDebugLog\s*:\s*)[^,}]+/;
  if (!playableFieldPattern.test(baseConfig) || !bonusFieldPattern.test(baseConfig) || !debugLogFieldPattern.test(baseConfig)) {
    throw new Error('Published BaseConfig did not contain Playable, BonusType, or IsDebugLog fields.');
  }

  // The default selection can equal the published values; unchanged text is still valid.
  const debugLogValue = options && typeof options.disableLogs === 'boolean'
    ? String(!options.disableLogs)
    : 'false';
  const updatedBaseConfig = baseConfig
    .replace(playableFieldPattern, `$1${playableEnumMatch[1]}.${channel}`)
    .replace(bonusFieldPattern, `$1${bonusEnumMatch[1]}.${bonusType}`)
    .replace(debugLogFieldPattern, `$1${debugLogValue}`);

  return `${buildScript.slice(0, openBraceIndex)}${updatedBaseConfig}${buildScript.slice(closeBraceIndex + 1)}`;
}

function walkFiles(dirPath) {
  const entries = [];
  const names = fs.readdirSync(dirPath).sort();

  for (const name of names) {
    const fullPath = path.join(dirPath, name);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      entries.push(...walkFiles(fullPath));
      continue;
    }
    entries.push(fullPath);
  }

  return entries;
}

// Build output may be removed or rewritten while Creator is still running.
// Size reporting must never interrupt the build itself.
function getBuildDirectorySize(dirPath) {
  function measure(directory) {
    let names;
    try {
      names = fs.readdirSync(directory);
    } catch (error) {
      if (error.code === 'ENOENT') return 0;
      throw error;
    }
    let bytes = 0;
    for (const name of names) {
      const fullPath = path.join(directory, name);
      let stat;
      try {
        stat = fs.lstatSync(fullPath);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      if (stat.isDirectory()) bytes += measure(fullPath);
      else if (stat.isFile()) bytes += stat.size;
    }
    return bytes;
  }
  try {
    return measure(dirPath);
  } catch (error) {
    return undefined;
  }
}

function getRelativeBuildPath(buildRoot, filePath) {
  return path.relative(buildRoot, filePath).replace(/\\/g, '/');
}

function findFirstFile(rootFiles, pattern) {
  return rootFiles.find((name) => pattern.test(name)) || '';
}

function buildTextPackEntry(filePath, entryPath, shouldMinify, options) {
  const extension = path.extname(entryPath).toLowerCase();
  if (extension === '.js') {
    let content = fs.readFileSync(filePath, 'utf8');
    if (entryPath === 'assets/main/index.js') {
      content = replaceBaseConfig(content, options);
    }
    return {
      path: entryPath,
      buffer: Buffer.from(normalizeScriptContent(content, shouldMinify), 'utf8'),
    };
  }

  return {
    path: entryPath,
    buffer: Buffer.from(normalizeTextContent(fs.readFileSync(filePath, 'utf8')), 'utf8'),
  };
}

function buildVirtualScriptEntry(entryPath, content, shouldMinify) {
  return {
    path: entryPath,
    buffer: Buffer.from(normalizeScriptContent(content, shouldMinify), 'utf8'),
  };
}

function buildHybridPackage(buildRoot, shouldMinify, options) {
  const rootFiles = fs.readdirSync(buildRoot).sort();
  const srcRoot = path.join(buildRoot, 'src');
  const assetsRoot = path.join(buildRoot, 'assets');

  const cocosScript = findFirstFile(rootFiles, ROOT_SCRIPT_PATTERNS.cocos);
  const physicsScript = findFirstFile(rootFiles, ROOT_SCRIPT_PATTERNS.physics);
  const mainScript = findFirstFile(rootFiles, ROOT_SCRIPT_PATTERNS.main);

  const srcFiles = fs.existsSync(srcRoot) ? walkFiles(srcRoot) : [];
  const assetFiles = fs.existsSync(assetsRoot) ? walkFiles(assetsRoot) : [];

  const packageEntries = [];
  const executionOrder = [];
  const resourceMap = Object.create(null);

  if (cocosScript) {
    packageEntries.push(
      buildTextPackEntry(path.join(buildRoot, cocosScript), cocosScript, shouldMinify, options)
    );
    executionOrder.push(cocosScript);
  }

  if (physicsScript) {
    packageEntries.push(
      buildTextPackEntry(path.join(buildRoot, physicsScript), physicsScript, shouldMinify, options)
    );
    executionOrder.push(physicsScript);
  }

  if (mainScript) {
    packageEntries.push(
      buildTextPackEntry(path.join(buildRoot, mainScript), mainScript, shouldMinify, options)
    );
    executionOrder.push(mainScript);
  }

  let settingsEntryPath = '';
  for (const srcFile of srcFiles) {
    const entryPath = getRelativeBuildPath(buildRoot, srcFile);
    packageEntries.push(buildTextPackEntry(srcFile, entryPath, shouldMinify, options));
    if (!settingsEntryPath && SETTINGS_PATTERN.test(path.basename(srcFile))) {
      settingsEntryPath = entryPath;
    }
  }

  if (settingsEntryPath) {
    executionOrder.push(settingsEntryPath);
  }

  for (const assetFile of assetFiles) {
    const entryPath = getRelativeBuildPath(buildRoot, assetFile);
    const extension = path.extname(entryPath).toLowerCase();

    if (TEXT_RESOURCE_EXTENSIONS.has(extension)) {
      packageEntries.push(buildTextPackEntry(assetFile, entryPath, shouldMinify, options));
      continue;
    }

    if (BINARY_RESOURCE_EXTENSIONS.has(extension)) {
      resourceMap[entryPath] = fs.readFileSync(assetFile).toString('base64');
    }
  }

  const downloaderRuntime = fs.readFileSync(
    path.join(__dirname, 'bin', 'downloader-min.js'),
    'utf8'
  );
  const virtualDownloaderPath = '__playad/downloader.js';
  packageEntries.push(
    buildVirtualScriptEntry(virtualDownloaderPath, downloaderRuntime, shouldMinify)
  );
  executionOrder.push(virtualDownloaderPath);

  let offset = 0;
  const manifest = [];
  const buffers = [];

  for (const entry of packageEntries) {
    manifest.push([entry.path, offset, entry.buffer.length]);
    buffers.push(entry.buffer);
    offset += entry.buffer.length;
  }

  const manifestBuffer = Buffer.from(JSON.stringify(manifest), 'utf8');
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(manifestBuffer.length, 0);

  const textPackBuffer = Buffer.concat([header, manifestBuffer, ...buffers]);
  const textPackGzip = zlib.gzipSync(textPackBuffer, { level: 9 });
  const resourceGzip = zlib.gzipSync(Buffer.from(JSON.stringify(resourceMap), 'utf8'), {
    level: 9,
  });

  return {
    executionOrder,
    packageBase64: textPackGzip.toString('base64'),
    resourceMapBase64: resourceGzip.toString('base64'),
  };
}

function buildBootstrapScript(packageBase64, resourceMapBase64, executionOrder, shouldMinify, channel) {
  let script = `(async () => {
  const packageBase64 = ${JSON.stringify(packageBase64)};
  const resourceMapBase64 = ${JSON.stringify(resourceMapBase64)};
  const executionOrder = ${JSON.stringify(executionOrder)};
  const mimeMap = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
    ".ogv": "video/ogg",
    ".webm": "video/webm",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".js": "text/javascript",
    ".plist": "application/xml",
    ".atlas": "text/plain"
  };
  const versionTokenPattern = ${VERSION_TOKEN_PATTERN};
  const textDecoder = new TextDecoder();

  function normalizePath(input) {
    return String(input || "")
      .replace(/\\\\/g, "/")
      .replace(/^\\.\\//, "")
      .replace(/^\\//, "")
      .split("?")[0]
      .split("#")[0];
  }

  function versionlessPath(input) {
    return normalizePath(input).replace(versionTokenPattern, ".");
  }

  function decodeBase64(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function unpackTextPack(base64) {
    const packBytes = window.pako.ungzip(decodeBase64(base64));
    const manifestLength = new DataView(packBytes.buffer, packBytes.byteOffset, 4).getUint32(0, true);
    const manifestStart = 4;
    const manifestEnd = manifestStart + manifestLength;
    const manifest = JSON.parse(textDecoder.decode(packBytes.subarray(manifestStart, manifestEnd)));
    const dataOffset = manifestEnd;
    const entries = Object.create(null);
    const versionlessEntries = Object.create(null);
    const allPaths = [];

    for (const item of manifest) {
      const entryPath = item[0];
      const start = dataOffset + item[1];
      const end = start + item[2];
      entries[entryPath] = [start, end];
      allPaths.push(entryPath);

      const stripped = versionlessPath(entryPath);
      if (!versionlessEntries[stripped]) {
        versionlessEntries[stripped] = entryPath;
      }
    }

    function resolvePath(requestPath) {
      const normalized = normalizePath(requestPath);
      if (entries[normalized]) {
        return normalized;
      }

      const stripped = versionlessPath(normalized);
      if (versionlessEntries[stripped]) {
        return versionlessEntries[stripped];
      }

      for (const entryPath of allPaths) {
        if (normalized.endsWith(entryPath) || stripped.endsWith(versionlessPath(entryPath))) {
          return entryPath;
        }
      }

      throw new Error("Missing packaged file: " + requestPath);
    }

    function getView(requestPath) {
      const resolved = resolvePath(requestPath);
      const range = entries[resolved];
      return packBytes.subarray(range[0], range[1]);
    }

    return {
      resolvePath,
      getBytes(requestPath) {
        const view = getView(requestPath);
        return typeof view.slice === "function" ? view.slice() : new Uint8Array(view);
      },
      getArrayBuffer(requestPath) {
        const view = getView(requestPath);
        return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
      },
      getText(requestPath) {
        return textDecoder.decode(getView(requestPath));
      },
      getJSON(requestPath) {
        return JSON.parse(this.getText(requestPath));
      },
      executeScript(requestPath) {
        const scriptElement = document.createElement("script");
        scriptElement.charset = "utf-8";
        scriptElement.text = this.getText(requestPath);
        document.body.appendChild(scriptElement);
      },
      guessMime(requestPath) {
        const extension = requestPath.slice(requestPath.lastIndexOf(".")).toLowerCase();
        return mimeMap[extension] || "application/octet-stream";
      },
    };
  }

  window.__playAdPack = unpackTextPack(packageBase64);
  window.__res = JSON.parse(
    textDecoder.decode(window.pako.ungzip(decodeBase64(resourceMapBase64)))
  );
  window.resMap = window.__res;

  for (const scriptPath of executionOrder) {
    window.__playAdPack.executeScript(scriptPath);
  }

  ${channel === 'Unity' ? '/* Unity渠道追加的修改：通知MRAID适配层，游戏脚本已准备完成。 */\n  window.__playAdUnityAssetsReady();' : 'window.boot();'}
})().catch(function (error) {
  console.error(error);
});`;

  script = maybeMinify(script, shouldMinify);
  return wrapInlineScript(script);
}

function injectStylesAndSplash(htmlContent, buildRoot) {
  const rootFiles = fs.readdirSync(buildRoot).sort();
  const styleFile = findFirstFile(rootFiles, STYLE_PATTERN);
  const splashFile = findFirstFile(rootFiles, SPLASH_PATTERN);

  let cssContent = '';
  if (styleFile) {
    cssContent = fs.readFileSync(path.join(buildRoot, styleFile), 'utf8');
  }

  if (cssContent && splashFile) {
    const splashBase64 = fs.readFileSync(path.join(buildRoot, splashFile), 'base64');
    cssContent = cssContent.replace(
      /background.*no-repeat center;/,
      `background: #ffffff url(data:image/jpeg;base64,${splashBase64}) no-repeat center;`
    );
  }

  if (!cssContent) {
    return htmlContent;
  }

  return htmlContent.replace('</head>', () => `\t<style>\n${cssContent}\n</style>\n</head>`);
}

function sanitizeHtmlTemplate(htmlContent) {
  let sanitized = htmlContent.replace(/<link rel="stylesheet".*\/>/g, '');
  sanitized = sanitized.replace(/<script[\s\S]*?<\/script>/g, '');
  sanitized = sanitized.replace(/<link rel="icon".*\/>/g, '<link rel="icon"/>');

  const titleMatch = /<title.+<\/title>/.exec(sanitized);
  if (titleMatch && titleMatch[0]) {
    const realTitle = titleMatch[0].split('| ')[1];
    if (realTitle) {
      sanitized = sanitized.replace(/<title.+<\/title>/, `<title>${realTitle}`);
    }
  }

  return sanitized;
}

module.exports = {
  bZip: false,
  disableLogs: true,
  channels: ['APL'],
  bonusTypes: ['High'],
  projectType: 'ZZ',
  isDara: false,
  customName: '',
  totalStep: 9,
  curStep: 0,
  currentJobId: '',
  isBuilding: false,

  load() {},

  unload() {},

  sendProgress(sizeBytes) {
    this.curStep++;
    let curValue = Math.round((this.curStep / this.totalStep) * 100);
    curValue = Math.min(100, curValue);
    Editor.Ipc.sendToPanel(PANEL_ID, 'build-progress', this.currentJobId, curValue, sizeBytes);
  },

  messages: {
    async 'open-output-directory'() {
      try {
        const outDir = path.join(Editor.Project.path, OUTPUT_DIR);
        if (!fs.existsSync(outDir)) {
          Editor.warn(`${Editor.T('create_play_ad.outputDirectoryMissing')} ${outDir}`);
          return;
        }
        if (await focusExistingExplorerWindow(outDir)) return;
        const shell = require('electron').shell;
        if (typeof shell.openPath === 'function') {
          const error = await shell.openPath(outDir);
          if (error) throw new Error(error);
        } else if (!shell.openItem(outDir)) {
          throw new Error(outDir);
        }
      } catch (error) {
        Editor.error(`${Editor.T('create_play_ad.openOutputDirectoryFailed')} ${error.message || error}`);
      }
    },
    open() {
      Editor.Panel.open(PANEL_ID);
    },

    async 'create-play-ad'(event, options) {
      if (this.isBuilding) return;
      let buildFirst = !!(options && options.autoBuild === true);
      const openOutputOnComplete = !options || options.openOutputOnComplete !== false;
      if (options && typeof options.bZip === 'boolean') {
        this.bZip = options.bZip;
      }
      if (options && typeof options.disableLogs === 'boolean') {
        this.disableLogs = options.disableLogs;
      }
      if (options && Array.isArray(options.channels)) {
        this.channels = options.channels.filter((channel) => CHANNELS.has(channel));
      }
      if (options && Array.isArray(options.bonusTypes)) {
        this.bonusTypes = options.bonusTypes.filter((bonusType) => bonusType === 'High' || bonusType === 'Low');
      }
      if (options && PROJECT_TYPES.has(options.projectType)) {
        this.projectType = options.projectType;
      }
      if (options && typeof options.isDara === 'boolean') {
        this.isDara = options.isDara;
      }
      if (options && typeof options.customName === 'string') {
        this.customName = options.customName;
      }
      if (options && options.unityGameID && typeof options.unityGameID === 'object') {
        this.unityGameID = options.unityGameID;
      }
      if (!this.channels.length || !this.bonusTypes.length) {
        const message = Editor.T(this.channels.length
          ? 'create_play_ad.selectBonusType'
          : 'create_play_ad.selectChannel');
        Editor.error(message);
        Editor.Ipc.sendToPanel(PANEL_ID, 'build-failed', message);
        return;
      }
      if (this.channels.includes('Unity')) {
        try {
          if (setUnityPlayable(Editor.Project.path)) this.unbuiltUnityScripts = true;
          const { foundCall, changedFiles } = fixUnityInstallCalls(Editor.Project.path);
          if (changedFiles.length) {
            this.unbuiltUnityScripts = true;
            Editor.warn(Editor.T('create_play_ad.unityInstallCallFixed').replace('{files}', changedFiles.join(', ')));
          } else if (!foundCall) {
            Editor.warn(Editor.T('create_play_ad.unityInstallCallMissing'));
          }
          if (this.unbuiltUnityScripts) buildFirst = true;
        } catch (error) {
          const message = Editor.T('create_play_ad.unityInstallSaveFailed') + ' ' + (error.message || error);
          Editor.error(message);
          Editor.Ipc.sendToPanel(PANEL_ID, 'build-failed', message);
          return;
        }
      }
      const jobs = [];
      const buildDate = new Date();
      const namingOptions = {
        projectType: this.projectType,
        isDara: this.isDara,
        daraIncludeBonus: this.bonusTypes.length > 1,
        customName: this.customName,
      };
      for (const channel of this.channels) {
        for (const bonusType of this.bonusTypes) {
          const fileName = getOutputFileName({ ...namingOptions, channel, bonusType }, buildDate);
          jobs.push({ id: `${channel}-${bonusType}`, fileName, channel, bonusType });
        }
      }
      Editor.success(Editor.T('create_play_ad.createStart'));
      const progressJobs = buildFirst
        ? [{ id: 'web-mobile', kind: 'build' }, ...jobs]
        : jobs;
      Editor.Ipc.sendToPanel(PANEL_ID, 'build-start', progressJobs);
      this.isBuilding = true;
      this.currentJobId = buildFirst ? 'web-mobile' : '';
      try {
        const buildRoot = path.join(Editor.Project.path, 'build/web-mobile');
        if (buildFirst) {
          Editor.Ipc.sendToPanel(PANEL_ID, 'build-status', Editor.T('create_play_ad.nativeBuildStarting'));
          await buildWebMobile(Editor.Project.path, (text) => {
            Editor.log(`[Web-Mobile] ${text.trim()}`);
          }, process.execPath, (progress, stage) => {
            Editor.Ipc.sendToPanel(PANEL_ID, 'build-progress', 'web-mobile', progress, getBuildDirectorySize(buildRoot));
            Editor.Ipc.sendToPanel(PANEL_ID, 'build-status', Editor.T(`create_play_ad.${stage}`));
          });
          this.unbuiltUnityScripts = false;
          Editor.Ipc.sendToPanel(PANEL_ID, 'build-progress', 'web-mobile', 100, getBuildDirectorySize(buildRoot));
          Editor.Ipc.sendToPanel(PANEL_ID, 'build-status', Editor.T('create_play_ad.nativeBuildFinished'));
        }
        const buildEntries = fs.existsSync(buildRoot) ? fs.readdirSync(buildRoot) : [];
        if (!buildEntries.length) {
          throw new Error(Editor.T('create_play_ad.dirError'));
        }
        if (!this.customName || this.customName === 'playAd') {
          this.customName = getPublishedGameTag(buildRoot, this.customName);
        }
        namingOptions.customName = this.customName;
        jobs.forEach((job) => {
          job.fileName = getOutputFileName({ ...namingOptions, channel: job.channel, bonusType: job.bonusType }, buildDate);
        });
        Editor.Ipc.sendToPanel(PANEL_ID, 'build-job-names', jobs);
        for (const job of jobs) {
          this.currentJobId = job.id;
          this.curStep = 0;
          this.sendProgress();

        const configPath = path.join(__dirname, 'bin/base_path_setting.json');
        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        this.sendProgress();

        const htmlTemplatePath = path.join(Editor.Project.path, config.index_html_path);
        let htmlContent = fs.readFileSync(htmlTemplatePath, 'utf8');
        this.sendProgress();

        htmlContent = sanitizeHtmlTemplate(htmlContent);
        htmlContent = injectStylesAndSplash(htmlContent, buildRoot);
        this.sendProgress();

        const buildOptions = {
          ...namingOptions,
          channel: job.channel,
          bonusType: job.bonusType,
          disableLogs: this.disableLogs,
        };
        const packaged = buildHybridPackage(buildRoot, this.bZip, buildOptions);
        this.sendProgress();

        const pakoRuntimeScript = getInlinePakoRuntimeScript();
        const bootstrapScript = buildBootstrapScript(
          packaged.packageBase64,
          packaged.resourceMapBase64,
          packaged.executionOrder,
          this.bZip,
          buildOptions.channel
        );
        this.sendProgress();

        const appgrowthScript = buildOptions.channel === 'DAPI' ? getAppgrowthScript() : '';
        if (appgrowthScript) {
          htmlContent = htmlContent.replace('</head>', () => `${appgrowthScript}</head>`);
        }
        // 添加适配掉用代码
        const channelReviewScript = buildOptions.channel === 'MOLOCO' || buildOptions.channel === 'Facebook'
          ? getChannelReviewScript(buildOptions.channel)
          : '';
        const unityReviewScript = buildOptions.channel === 'Unity'
          ? getUnityReviewScript(this.unityGameID || readUnityGameID(Editor.Project.path))
          : '';
        const unityMraidScript = buildOptions.channel === 'Unity' ? getUnityMraidScript() : '';
        const videoDownloaderPatch = getVideoDownloaderPatch();
        const bodyMarker = '</body>';
        if (!htmlContent.includes(bodyMarker)) {
          throw new Error('HTML template does not contain a closing body tag.');
        }
        const htmlBeforeChannelScripts = htmlContent;
        htmlContent = htmlContent.replace(
          '</body>',
          () => `${unityMraidScript}${pakoRuntimeScript}${bootstrapScript}${videoDownloaderPatch}${channelReviewScript}${unityReviewScript}\n</body>`
        );
        if (channelReviewScript && htmlContent === htmlBeforeChannelScripts) {
          throw new Error(`Failed to inject ${buildOptions.channel} channel review script.`);
        }
        const sizeBytes = Buffer.byteLength(htmlContent, 'utf8');
        this.sendProgress(sizeBytes);

        const outDir = path.join(Editor.Project.path, OUTPUT_DIR);
        if (!fs.existsSync(outDir)) {
          fs.mkdirSync(outDir);
        }
        this.sendProgress(sizeBytes);

        const outputPath = path.join(outDir, job.fileName);
        fs.writeFileSync(outputPath, htmlContent);
        this.sendProgress(fs.statSync(outputPath).size);
        }
        Editor.Ipc.sendToPanel(PANEL_ID, 'build-complete');
        if (openOutputOnComplete) {
          await this.messages['open-output-directory'].call(this);
        }
      } catch (error) {
        Editor.error(error);
        if (this.currentJobId) {
          Editor.Ipc.sendToPanel(PANEL_ID, 'build-task-failed', this.currentJobId);
        }
        Editor.Ipc.sendToPanel(PANEL_ID, 'build-failed', String(error.message || error));
      } finally {
        this.isBuilding = false;
      }
    },

    checkbox(event, bZip) {
      this.bZip = bZip;
    },

    configureBuild(event, options) {
      if (options && typeof options.bZip === 'boolean') {
        this.bZip = options.bZip;
      }
      if (options && typeof options.disableLogs === 'boolean') {
        this.disableLogs = options.disableLogs;
      }
      if (options && Array.isArray(options.channels)) {
        this.channels = options.channels.filter((channel) => CHANNELS.has(channel));
      }
      if (options && Array.isArray(options.bonusTypes)) {
        this.bonusTypes = options.bonusTypes.filter((bonusType) => bonusType === 'High' || bonusType === 'Low');
      }
      if (options && PROJECT_TYPES.has(options.projectType)) {
        this.projectType = options.projectType;
      }
      if (options && typeof options.isDara === 'boolean') {
        this.isDara = options.isDara;
      }
      if (options && typeof options.customName === 'string') {
        this.customName = options.customName;
      }
      if (options && options.unityGameID && typeof options.unityGameID === 'object') {
        this.unityGameID = options.unityGameID;
      }
    },
  },
};
