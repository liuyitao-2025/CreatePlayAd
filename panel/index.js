// panel/index.js, this filename needs to match the one registered in package.json
const fs = require('fs');
const path = require('path');
const BUILD_OPTIONS_STORAGE_KEY = 'create_play_ad.build_options.v2';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function formatPackageSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '--';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBuildOptionsStorageKey() {
  const projectPath = typeof Editor !== 'undefined' && Editor.Project && Editor.Project.path;
  let projectId = String(projectPath || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!projectId) projectId = '__no_project__';
  // Windows project paths are case-insensitive, so opening the same project
  // with different path casing must still resolve to the same cache entry.
  if (typeof process !== 'undefined' && process.platform === 'win32') {
    projectId = projectId.toLowerCase();
  }
  return `${BUILD_OPTIONS_STORAGE_KEY}:${encodeURIComponent(projectId)}`;
}

function readUnityGameID(projectPath) {
  const configPath = path.join(projectPath, 'assets/scripts/gameCommon/BaseConfig.ts')
  try {
    const source = fs.readFileSync(configPath, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '')
    const body = /export\s+const\s+GameID\s*=\s*\{([^}]+)\}/.exec(source)
    if (!body) return { Android: '', IOS: '' }
    const value = (key) => {
      const match = new RegExp('\\b' + key + '\\s*:\\s*([\'\"])([^\'\"]*)\\1').exec(body[1])
      return match ? match[2].trim() : ''
    }
    return { Android: value('Android'), IOS: value('IOS') }
  } catch (error) {
    return { Android: '', IOS: '' }
  }
}

function extractUnityGameID(value, platform) {
  const text = String(value || '').trim()
  if (platform === 'Android') {
    const match = /[?&]id=([^&#]+)/i.exec(text)
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')).trim() : text
  }
  const match = /(?:\/|^)id(\d+)(?:[/?#]|$)/i.exec(text)
  return match ? `id${match[1]}` : text
}
Editor.Panel.extend({
  /** 是否点击过，防止重复点击 */
  bClick: false,
  // css style for panel
  style: `
    :host { display: block; position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; margin: 0; overflow: hidden; color: #ddd; }
    * { box-sizing: border-box; }
    .panel-scroll { position: absolute; top: 0; right: 0; bottom: 0; left: 0; overflow: auto; }
    .panel-body { padding: 12px; width: 100%; max-width: 1120px; min-width: 0; margin: 0 auto; overflow-wrap: break-word; }
    h2 { margin: 0 0 6px; color: #eee; font-size: 19px; font-weight: 600; }
    h3 { margin: 0; color: #eee; font-size: 13px; font-weight: 600; }
    .hint { color: #aaa; font-size: 12px; line-height: 1.6; margin: 6px 0 0; overflow-wrap: anywhere; }
    .source-status { padding: 10px 12px; margin: 14px 0; border-left: 3px solid #bd8c4b; background: #303030; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
    .sections { display: flex; flex-wrap: wrap; margin: -6px; }
    .section { flex: 1 1 300px; min-width: 0; margin: 6px; padding: 14px; background: #303030; border: 1px solid #454545; border-radius: 6px; }
    .section-wide { flex-basis: 100%; }
    .naming-heading { display: flex; position: relative; align-items: center; gap: 8px; }
    .naming-help { flex-shrink: 0; }
    .naming-help button { display: block; width: 18px; height: 18px; padding: 0; border: 1px solid #888; border-radius: 50%; background: #383838; color: #ddd; cursor: help; font: 12px/16px Arial, sans-serif; }
    .naming-tooltip { display: none; position: absolute; top: 100%; left: 0; z-index: 10; width: 440px; max-width: 100%; padding: 10px 12px; border: 1px solid #666; border-radius: 5px; background: #222; color: #eee; box-shadow: 0 4px 12px #0008; white-space: pre-line; overflow-wrap: break-word; font-size: 12px; line-height: 1.7; }
    .naming-help:hover .naming-tooltip, .naming-help:focus-within .naming-tooltip { display: block; }
    .setting { display: block; margin-top: 12px; }
    ui-checkbox { max-width: 100%; min-width: 0; white-space: normal; overflow-wrap: break-word; }
    .setting .hint { padding-left: 20px; }
    .field { margin-top: 14px; min-width: 0; }
    .field-title { display: block; color: #bbb; font-size: 12px; margin-bottom: 8px; }
    .choices { display: flex; flex-wrap: wrap; margin: -4px -6px; }
    .choices ui-checkbox { margin: 4px 6px; }
    .name-fields { display: flex; flex-wrap: wrap; margin: 0 -6px; }
    .name-fields .field { flex: 1 1 220px; margin-left: 6px; margin-right: 6px; }
    .unity-config { flex-basis: 100%; }
    .unity-fields { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 10px; }
    .unity-fields .field { flex: 1 1 240px; margin-top: 0; }
    .unity-config-footer { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 12px; }
    .unity-config-footer .hint { margin: 0; }
    .unity-config-footer #unityConfigStatus.unity-warning { color: #ff4d4f !important; font-weight: 600; }
    input, select { width: 100%; min-width: 0; height: 30px; padding: 4px 8px; background: #252525; color: #eee; border: 1px solid #555; border-radius: 4px; font: inherit; }
    input:focus, select:focus { outline: 1px solid #bd8c4b; border-color: #bd8c4b; }
    input:disabled, select:disabled { opacity: .5; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; margin: 16px 0; }
    .actions > * { min-width: 0; max-width: 100%; margin: 4px 0; }
    .action-buttons { display: flex; flex: 0 1 auto; flex-wrap: wrap; }
    .action-buttons ui-button { flex: 1 1 112px; min-width: 0; margin: 4px; white-space: normal; overflow-wrap: break-word; }
    .progress-section { padding: 14px; background: #303030; border: 1px solid #454545; border-radius: 6px; }
    #progressList { overflow-x: auto; }
    .progress-row { display: flex; flex-wrap: wrap; align-items: center; padding: 6px 0; border-bottom: 1px solid #444; }
    .progress-row > * { margin: 4px 0; }
    .progress-row:last-child { border-bottom: 0; }
    .job-name { flex: 1 1 240px; padding-right: 12px; min-width: 0; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
    .job-meter { display: flex; flex: 1 1 172px; padding-right: 12px; align-items: center; min-width: 0; }
    .job-meter ui-progress { flex: 1; min-width: 0; }
    .job-size { flex: 0 1 160px; min-width: 0; margin-left: auto; text-align: right; overflow-wrap: break-word; color: #bbb; font-size: 12px; font-variant-numeric: tabular-nums; }
    .job-percent { flex: 0 0 44px; text-align: right; font-variant-numeric: tabular-nums; color: #aaa; }
    .job-complete .job-percent { color: #9cc996; }
    .job-failed .job-percent { color: #e49a93; }
    #proLabel { white-space: pre-wrap; overflow-wrap: anywhere; }
  `,

  // html template for panel
  template: `
    <div class="panel-scroll">
    <div class="panel-body">
      <h2>${Editor.T('create_play_ad.title')}</h2>
      <p class="hint">${Editor.T('create_play_ad.outputDirectory')} <code>build/playAd</code></p>
      <div class="source-status"><span id="label">--</span></div>
      <div class="sections">
        <section class="section">
          <h3>${Editor.T('create_play_ad.buildSettings')}</h3>
          <div class="setting"><ui-checkbox id="checkbox">${Editor.T('create_play_ad.compressScripts')}</ui-checkbox><p class="hint">${Editor.T('create_play_ad.compressHint')}</p></div>
          <div class="setting"><ui-checkbox id="disableLogs" checked>${Editor.T('create_play_ad.disableLogs')}</ui-checkbox><p class="hint">${Editor.T('create_play_ad.disableLogsHint')}</p></div>
          <div class="setting"><ui-checkbox id="openOutputOnComplete" checked>${Editor.T('create_play_ad.openOutputOnComplete')}</ui-checkbox></div>
          <p class="hint">${Editor.T('create_play_ad.buildActionHint')}</p>
        </section>
        <section class="section">
          <h3>${Editor.T('create_play_ad.versionSettings')}</h3>
          <div class="field">
            <span class="field-title">${Editor.T('create_play_ad.channelMultiple')}</span>
            <div class="choices">
              <ui-checkbox id="channelAPL" checked>APL</ui-checkbox>
              <ui-checkbox id="channelMTG">MTG</ui-checkbox>
              <ui-checkbox id="channelMOLOCO">MOLOCO</ui-checkbox>
              <ui-checkbox id="channelDAPI">DAPI</ui-checkbox>
              <ui-checkbox id="channelFacebook">Facebook</ui-checkbox>
              <ui-checkbox id="channelUnity">Unity</ui-checkbox>
            </div>
          </div>
          <div class="field"><span class="field-title">${Editor.T('create_play_ad.bonusMultiple')}</span><div class="choices"><ui-checkbox id="highBonus" checked>${Editor.T('create_play_ad.bonusHigh')}</ui-checkbox><ui-checkbox id="lowBonus">${Editor.T('create_play_ad.bonusLow')}</ui-checkbox></div><p class="hint">${Editor.T('create_play_ad.combinationHint')}</p></div>
        </section>
        <section id="unityConfig" class="section section-wide unity-config" hidden>
            <h3>${Editor.T('create_play_ad.unityGameID')}</h3>
            <div class="unity-fields">
              <div class="field"><label class="field-title" for="unityAndroid">Android</label><input id="unityAndroid" type="text" /></div>
              <div class="field"><label class="field-title" for="unityIOS">iOS</label><input id="unityIOS" type="text" /></div>
            </div>
            <div class="unity-config-footer"><p id="unityConfigStatus" class="hint"></p><ui-button id="saveUnityConfig">${Editor.T('create_play_ad.saveUnityConfig')}</ui-button></div>
        </section>
        <section class="section section-wide">
          <div class="naming-heading"><h3>${Editor.T('create_play_ad.namingSettings')}</h3><span class="naming-help"><button type="button" aria-label="${Editor.T('create_play_ad.namingRulesLabel')}" aria-describedby="namingTooltip">?</button><span id="namingTooltip" class="naming-tooltip" role="tooltip">${Editor.T('create_play_ad.namingRules')}</span></span></div>
          <div class="name-fields">
            <div class="field"><label class="field-title" for="projectType">${Editor.T('create_play_ad.projectType')}</label><select id="projectType"><option value="ZZ">${Editor.T('create_play_ad.typeZZ')}</option><option value="HP">${Editor.T('create_play_ad.typeHP')}</option></select></div>
            <div class="field"><label class="field-title" for="customName">${Editor.T('create_play_ad.customName')}</label><input id="customName" type="text" value="playAd" /><p class="hint">${Editor.T('create_play_ad.nameHint')}</p></div>
          </div>
          <div class="setting"><ui-checkbox id="dara">${Editor.T('create_play_ad.daraNaming')}</ui-checkbox><p class="hint">${Editor.T('create_play_ad.daraHint')}</p></div>
        </section>
      </div>
      <div class="actions"><span id="selectionSummary" class="hint"></span><div class="action-buttons"><ui-button id="btn">${Editor.T('create_play_ad.publish')}</ui-button><ui-button id="buildPublish" class="blue">${Editor.T('create_play_ad.buildPublish')}</ui-button><ui-button id="openOutputDirectory" title="${Editor.T('create_play_ad.outputDirectory')} build/playAd">${Editor.T('create_play_ad.openOutputDirectory')}</ui-button></div></div>
      <section class="progress-section">
        <h3>${Editor.T('create_play_ad.taskProgress')}</h3>
        <p class="hint" id="buildChannels" hidden></p>
        <p class="hint" id="proLabel"></p>
        <div id="progressList"></div>
      </section>
      <p class="hint">${Editor.T('create_play_ad.tip1')}</p>
    </div>
    </div>
  `,

  // 数据绑定
  $: {
    btn: '#btn',
    buildPublish: '#buildPublish',
    openOutputDirectory: '#openOutputDirectory',
    openOutputOnComplete: '#openOutputOnComplete',
    disableLogs: '#disableLogs',
    label: '#label',
    checkbox: '#checkbox',
    highBonus: '#highBonus',
    lowBonus: '#lowBonus',
    dara: '#dara',
    channelAPL: '#channelAPL',
    channelMTG: '#channelMTG',
    channelMOLOCO: '#channelMOLOCO',
    channelDAPI: '#channelDAPI',
    channelFacebook: '#channelFacebook',
    channelUnity: '#channelUnity',
    unityConfig: '#unityConfig',
    unityAndroid: '#unityAndroid',
    unityIOS: '#unityIOS',
    saveUnityConfig: '#saveUnityConfig',
    unityConfigStatus: '#unityConfigStatus',
    projectType: '#projectType',
    customName: '#customName',
    progressList: '#progressList',
    selectionSummary: '#selectionSummary',
    proLabel: '#proLabel',
    buildChannels: '#buildChannels',
  },

  // method executed when template and styles are successfully loaded and initialized
  ready() {
    this.hasSavedBuildOptions = this.restoreBuildOptions()
    this.initLayer()
    this.initEvent()
    this.$proLabel.innerText = Editor.T('create_play_ad.waitingTasks')
    this.updateSelectionSummary()
    this.syncBuildOptions()
  },
  /** 初始化显示 */
  initLayer() {
    // 判断是否已经构建了web-mobile，该文件夹是创建playad的前提
    let webMobileDir = path.join(Editor.Project.path, 'build/web-mobile')
    const unityGameID = readUnityGameID(Editor.Project.path)
    if (!this.$unityAndroid.value) {
      this.$unityAndroid.value = unityGameID.Android
    }
    if (!this.$unityIOS.value) {
      this.$unityIOS.value = unityGameID.IOS
    }
    this.updateUnityConfig()
    let bExist = fs.existsSync(webMobileDir)
    let str = ''
    if (bExist) {
      str = Editor.T('create_play_ad.folderExist')
      if (!this.hasSavedBuildOptions) {
        this.$customName.value = this.getPublishedGameName(webMobileDir) || this.$customName.value
      }
    }
    else {
      str = Editor.T('create_play_ad.folderNoExist')
    }
    this.$label.innerText = str;
    this.$btn.addEventListener('confirm', () => this.startBuild(false))
    this.$buildPublish.addEventListener('confirm', () => this.startBuild(true))
    this.$openOutputDirectory.addEventListener('confirm', () => {
      Editor.Ipc.sendToMain('create_play_ad:open-output-directory')
    })
  },
  startBuild(buildFirst) {
    if (this.bClick) return
    const options = this.getBuildOptions()
    if (options.channels.includes('Unity')) {
      const saved = this.saveUnityGameID()
      if (!saved) return
      if (saved.needsBuild) {
        buildFirst = true
        Editor.warn(Editor.T('create_play_ad.unityConfigBuildRequired'))
      }
    }
    this.buildingWebMobile = buildFirst
    this.bClick = true
    this.setBuildOptionsDisabled(true)
    this.showBuildChannels(options.channels)
    Editor.Ipc.sendToMain('create_play_ad:create-play-ad', {
      bZip: this.$checkbox.checked,
      autoBuild: buildFirst,
      ...options,
    })
  },
  getBuildOptions() {
    const bonusTypes = [this.$highBonus.checked && 'High', this.$lowBonus.checked && 'Low'].filter(Boolean)
    return {
      channels: [
        this.$channelAPL.checked && 'APL',
        this.$channelMTG.checked && 'MTG',
        this.$channelMOLOCO.checked && 'MOLOCO',
        this.$channelDAPI.checked && 'DAPI',
        this.$channelFacebook.checked && 'Facebook',
        this.$channelUnity.checked && 'Unity',
      ].filter(Boolean),
      bonusTypes: bonusTypes.length ? bonusTypes : ['High'],
      projectType: this.$projectType.value,
      isDara: this.$dara.checked,
      customName: this.$customName.value,
      openOutputOnComplete: this.$openOutputOnComplete.checked,
      disableLogs: this.$disableLogs.checked,
      unityGameID: { Android: extractUnityGameID(this.$unityAndroid.value, 'Android'), IOS: extractUnityGameID(this.$unityIOS.value, 'IOS') },
    }
  },
  restoreBuildOptions() {
    let savedOptions
    try {
      savedOptions = JSON.parse(window.localStorage.getItem(getBuildOptionsStorageKey()) || 'null')
    } catch (error) {
      return false
    }
    if (!savedOptions || typeof savedOptions !== 'object') return false

    const savedChannels = Array.isArray(savedOptions.channels) ? new Set(savedOptions.channels) : null
    if (savedChannels) {
      this.$channelAPL.checked = savedChannels.has('APL')
      this.$channelMTG.checked = savedChannels.has('MTG')
      this.$channelMOLOCO.checked = savedChannels.has('MOLOCO')
      this.$channelDAPI.checked = savedChannels.has('DAPI')
      this.$channelFacebook.checked = savedChannels.has('Facebook')
      this.$channelUnity.checked = savedChannels.has('Unity')
    }
    const savedBonusTypes = Array.isArray(savedOptions.bonusTypes) ? new Set(savedOptions.bonusTypes) : null
    if (savedBonusTypes) {
      this.$highBonus.checked = savedBonusTypes.has('High')
      this.$lowBonus.checked = savedBonusTypes.has('Low')
    }
    if (typeof savedOptions.bZip === 'boolean') this.$checkbox.checked = savedOptions.bZip
    if (typeof savedOptions.disableLogs === 'boolean') this.$disableLogs.checked = savedOptions.disableLogs
    if (typeof savedOptions.openOutputOnComplete === 'boolean') this.$openOutputOnComplete.checked = savedOptions.openOutputOnComplete
    if (typeof savedOptions.isDara === 'boolean') this.$dara.checked = savedOptions.isDara
    if (savedOptions.projectType === 'ZZ' || savedOptions.projectType === 'HP') {
      this.$projectType.value = savedOptions.projectType
    }
    if (typeof savedOptions.customName === 'string') this.$customName.value = savedOptions.customName
    if (savedOptions.unityGameID && typeof savedOptions.unityGameID === 'object') {
      this.$unityAndroid.value = extractUnityGameID(savedOptions.unityGameID.Android, 'Android')
      this.$unityIOS.value = extractUnityGameID(savedOptions.unityGameID.IOS, 'IOS')
    }
    return true
  },
  saveBuildOptions() {
    try {
      window.localStorage.setItem(getBuildOptionsStorageKey(), JSON.stringify({
        bZip: this.$checkbox.checked,
        disableLogs: this.$disableLogs.checked,
        ...this.getBuildOptions(),
      }))
    } catch (error) {
      // The panel remains usable when persistent browser storage is unavailable.
    }
  },
  syncBuildOptions() {
    this.saveBuildOptions()
    Editor.Ipc.sendToMain('create_play_ad:configureBuild', {
      bZip: this.$checkbox.checked,
      disableLogs: this.$disableLogs.checked,
      ...this.getBuildOptions(),
    })
  },
  getPublishedGameName(webMobileDir) {
    const mainIndexPath = path.join(webMobileDir, 'assets/main/index.js')
    if (!fs.existsSync(mainIndexPath)) return ''
    const content = fs.readFileSync(mainIndexPath, 'utf8')
    const match = /GameTag\s*:\s*["']([^"']+)["']/.exec(content)
    return match ? match[1] : ''
  },
  updateSelectionSummary() {
    const options = this.getBuildOptions()
    this.$selectionSummary.innerText = Editor.T('create_play_ad.selectionSummary')
      .replace('{channels}', options.channels.length)
      .replace('{bonuses}', options.bonusTypes.length)
      .replace('{total}', options.channels.length * options.bonusTypes.length)
      .replace('{channelNames}', options.channels.join(', ') || '-')
    this.$projectType.disabled = this.bClick || options.isDara
  },
  updateUnityConfig() {
    const visible = this.$channelUnity.checked
    this.$unityConfig.hidden = !visible
    const configPath = path.join(Editor.Project.path, 'assets/scripts/gameCommon/BaseConfig.ts')
    let source = ''
    try {
      source = fs.readFileSync(configPath, 'utf8')
    } catch (error) {}
    const hasGameID = /export\s+const\s+GameID\s*=\s*\{/.test(source)
    this.$unityConfigStatus.classList.toggle('unity-warning', !hasGameID)
    this.$unityConfigStatus.innerText = hasGameID
      ? Editor.T('create_play_ad.unityGameIDHint')
      : Editor.T('create_play_ad.unityGameIDMissing')
    if (visible && !this.$unityAndroid.value && !this.$unityIOS.value) {
      const gameID = readUnityGameID(Editor.Project.path)
      this.$unityAndroid.value = gameID.Android
      this.$unityIOS.value = gameID.IOS
      this.syncBuildOptions()
    }
  },
  saveUnityGameID() {
    const gameID = {
      Android: extractUnityGameID(this.$unityAndroid.value, 'Android'),
      IOS: extractUnityGameID(this.$unityIOS.value, 'IOS'),
    }
    if (!gameID.Android || !gameID.IOS) {
      Editor.error(Editor.T('create_play_ad.unityGameIDRequired'))
      return
    }
    const configPath = path.join(Editor.Project.path, 'assets/scripts/gameCommon/BaseConfig.ts')
    try {
      const original = fs.readFileSync(configPath, 'utf8')
      let source = original
      const definition = /export\s+const\s+GameID\s*=\s*\{([^}]*)\}/.exec(source)
      const quote = (value) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
      if (definition) {
        let body = definition[1]
        for (const key of ['Android', 'IOS']) {
          const field = new RegExp(`(\\b${key}\\s*:\\s*)(['"])([^'"]*)\\2`)
          if (!field.test(body)) throw new Error(Editor.T('create_play_ad.unityGameIDFieldsMissing'))
          body = body.replace(field, (match, prefix, delimiter, value) =>
            value === gameID[key] ? match : prefix + quote(gameID[key]))
        }
        source = source.replace(definition[0], () => definition[0].replace(definition[1], () => body))
      } else {
        source += `${source.endsWith('\n') ? '' : '\n'}\nexport const GameID = {\n  Android: ${quote(gameID.Android)},\n  IOS: ${quote(gameID.IOS)},\n};\n`
      }
      const changed = source !== original
      if (changed) {
        fs.writeFileSync(configPath, source, 'utf8')
        this.unbuiltUnityConfig = true
      }
      const buildIndexPath = path.join(Editor.Project.path, 'build/web-mobile/index.html')
      const needsBuild = this.unbuiltUnityConfig || !fs.existsSync(buildIndexPath)
        || fs.statSync(configPath).mtimeMs > fs.statSync(buildIndexPath).mtimeMs
      this.$unityAndroid.value = gameID.Android
      this.$unityIOS.value = gameID.IOS
      this.syncBuildOptions()
      if (changed) Editor.success(Editor.T('create_play_ad.unityGameIDSaved'))
      this.$unityConfigStatus.innerText = Editor.T(needsBuild
        ? 'create_play_ad.unityConfigBuildRequired'
        : 'create_play_ad.unityGameIDSaved')
      this.updateUnityConfig()
      return { needsBuild }
    } catch (error) {
      Editor.error(`${Editor.T('create_play_ad.unityGameIDSaveFailed')} ${error.message || error}`)
      return false
    }
  },
  showBuildChannels(channels) {
    this.$buildChannels.innerText = Editor.T('create_play_ad.buildChannels')
      .replace('{channelNames}', Array.from(new Set(channels)).join(', ') || '-')
    this.$buildChannels.hidden = false
  },
  setBuildOptionsDisabled(disabled) {
    this.$btn.disabled = disabled
    this.$buildPublish.disabled = disabled
    this.$checkbox.readonly = disabled
    this.$disableLogs.readonly = disabled
    this.$openOutputOnComplete.readonly = disabled
    this.$highBonus.readonly = disabled
    this.$lowBonus.readonly = disabled
    this.$dara.readonly = disabled
    this.$channelAPL.readonly = disabled
    this.$channelMTG.readonly = disabled
    this.$channelMOLOCO.readonly = disabled
    this.$channelDAPI.readonly = disabled
    this.$channelFacebook.readonly = disabled
    this.$channelUnity.readonly = disabled
    this.$unityAndroid.disabled = disabled
    this.$unityIOS.disabled = disabled
    this.$saveUnityConfig.disabled = disabled
    this.$projectType.disabled = disabled || this.$dara.checked
    this.$customName.disabled = disabled
  },
  /** 增加checkbox监听 */
  initEvent() {
    this.$checkbox.addEventListener('change', () => {
      this.syncBuildOptions()
    })
    this.$disableLogs.addEventListener('change', () => {
      this.syncBuildOptions()
    })

    const syncBuildOptions = () => {
      this.updateSelectionSummary()
      this.syncBuildOptions()
    }
    this.$highBonus.addEventListener('change', syncBuildOptions)
    this.$openOutputOnComplete.addEventListener('change', syncBuildOptions)
    this.$lowBonus.addEventListener('change', syncBuildOptions)
    this.$dara.addEventListener('change', syncBuildOptions)
    this.$channelAPL.addEventListener('change', syncBuildOptions)
    this.$channelMTG.addEventListener('change', syncBuildOptions)
    this.$channelMOLOCO.addEventListener('change', syncBuildOptions)
    this.$channelDAPI.addEventListener('change', syncBuildOptions)
    this.$channelFacebook.addEventListener('change', syncBuildOptions)
    this.$channelUnity.addEventListener('change', syncBuildOptions)
    this.$channelUnity.addEventListener('change', () => this.updateUnityConfig())
    this.$saveUnityConfig.addEventListener('confirm', () => this.saveUnityGameID())
    const normalizeUnityID = (input, platform) => {
      input.value = extractUnityGameID(input.value, platform)
      syncBuildOptions()
    }
    this.$unityAndroid.addEventListener('change', () => normalizeUnityID(this.$unityAndroid, 'Android'))
    this.$unityIOS.addEventListener('change', () => normalizeUnityID(this.$unityIOS, 'IOS'))
    this.$projectType.addEventListener('change', syncBuildOptions)
    this.$customName.addEventListener('change', syncBuildOptions)
    this.$customName.addEventListener('input', syncBuildOptions)
  },

  // register your ipc messages here
  messages: {
    'build-start'(event, jobs) {
      this.showBuildChannels(jobs.filter((job) => job.channel).map((job) => job.channel))
      this.$progressList.innerHTML = jobs.map((job) => {
        const label = job.kind === 'build'
          ? Editor.T('create_play_ad.nativeBuildProgress')
          : job.fileName || `${job.channel} / ${Editor.T(job.bonusType === 'High' ? 'create_play_ad.bonusHigh' : 'create_play_ad.bonusLow')}`
        const sizeLabel = `<span class="job-size" id="size-${job.id}">${escapeHtml(Editor.T('create_play_ad.packageSize'))} --</span>`
        return `<div class="progress-row" id="job-${job.id}"><span class="job-name" title="${escapeHtml(label)}">${escapeHtml(label)}</span><div class="job-meter"><ui-progress id="progress-${job.id}" value="0" class="small"></ui-progress><span class="job-percent" id="progress-label-${job.id}">0%</span></div>${sizeLabel}</div>`
      }).join('')
      this.$proLabel.innerText = Editor.T('create_play_ad.building')
    },
    'build-job-names'(event, jobs) {
      jobs.forEach((job) => {
        const label = this.$progressList.querySelector(`#job-${job.id} .job-name`)
        if (label) {
          label.textContent = job.fileName
          label.title = job.fileName
        }
      })
    },
    'build-status'(event, status) {
      this.$proLabel.innerText = status
    },
    'build-progress'(event, jobId, progress, sizeBytes) {
      const progressBar = this.$progressList.querySelector(`#progress-${jobId}`)
      const progressLabel = this.$progressList.querySelector(`#progress-label-${jobId}`)
      if (progressBar) progressBar.value = progress
      if (progressLabel) progressLabel.innerText = `${progress}%`
      const sizeLabel = this.$progressList.querySelector(`#size-${jobId}`)
      if (sizeLabel && Number.isFinite(sizeBytes) && sizeBytes >= 0) {
        sizeLabel.innerText = `${Editor.T('create_play_ad.packageSize')} ${formatPackageSize(sizeBytes)}`
      }
      const row = this.$progressList.querySelector(`#job-${jobId}`)
      if (row) row.classList.toggle('job-complete', progress === 100)
    },
    'build-complete'() {
      if (this.buildingWebMobile) {
        this.unbuiltUnityConfig = false
        this.updateUnityConfig()
      }
      this.bClick = false
      this.setBuildOptionsDisabled(false)
      this.$proLabel.innerText = Editor.T('create_play_ad.buildEnd')
      Editor.success(Editor.T('create_play_ad.buildEnd'))
    },
    'build-task-failed'(event, jobId) {
      const row = this.$progressList.querySelector(`#job-${jobId}`)
      const progressLabel = this.$progressList.querySelector(`#progress-label-${jobId}`)
      if (row) row.classList.add('job-failed')
      if (progressLabel) progressLabel.innerText = Editor.T('create_play_ad.taskFailed')
    },
    'build-failed'(event, message) {
      this.bClick = false
      this.setBuildOptionsDisabled(false)
      this.$proLabel.innerText = message
    },
  }
});
