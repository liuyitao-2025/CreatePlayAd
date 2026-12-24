!function () {
    const VERSION_TOKEN_PATTERN = /\.([0-9a-fA-F]{5,})\.(?=[^./]+$)/;
    const urlCache = Object.create(null);
    const loadedScripts = Object.create(null);
    const downloader = cc.assetManager.downloader;

    function getPack() {
        return window.__playAdPack;
    }

    function getResMap() {
        return window.__res || Object.create(null);
    }

    function normalizePath(input) {
        return String(input || '')
            .replace(/\\/g, '/')
            .replace(/^\.\//, '')
            .replace(/^\//, '')
            .split('?')[0]
            .split('#')[0];
    }

    function versionlessPath(input) {
        return normalizePath(input).replace(VERSION_TOKEN_PATTERN, '.');
    }

    function getExtension(input) {
        return (cc.path.extname(input || '') || '').toLowerCase();
    }

    function stripExtension(input) {
        const normalized = normalizePath(input);
        const idx = normalized.lastIndexOf('.');
        return idx === -1 ? normalized : normalized.substring(0, idx);
    }

    function resolveResPath(requestPath) {
        const resMap = getResMap();
        const normalized = normalizePath(requestPath);
        if (resMap[normalized]) {
            return normalized;
        }

        const stripped = versionlessPath(normalized);
        for (const key in resMap) {
            if (normalized.endsWith(key) || stripped.endsWith(versionlessPath(key))) {
                return key;
            }
        }

        throw new Error(`Missing resource: ${requestPath}`);
    }

    function hasVideoSibling(requestPath) {
        const resMap = getResMap();
        const base = stripExtension(requestPath);
        return !!(resMap[base + '.mp4'] || resMap[base + '.webm'] || resMap[base + '.ogv']);
    }

    function decodeBase64(base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    function getBinaryBytes(requestPath) {
        const key = resolveResPath(requestPath);
        return decodeBase64(getResMap()[key]);
    }

    function getBinaryArrayBuffer(requestPath) {
        const bytes = getBinaryBytes(requestPath);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }

    function guessMime(requestPath) {
        return getPack().guessMime(requestPath);
    }

    function createBinaryObjectURL(requestPath, mimeType) {
        const resolved = resolveResPath(requestPath);
        if (!urlCache[resolved]) {
            urlCache[resolved] = URL.createObjectURL(
                new Blob([getBinaryBytes(resolved)], { type: mimeType || guessMime(resolved) })
            );
        }
        return urlCache[resolved];
    }

    function onError(callback, error) {
        if (callback) {
            callback(error);
        }
    }

    function downloadText(url, options, onComplete) {
        try {
            onComplete(null, getPack().getText(url));
        } catch (error) {
            onError(onComplete, error);
        }
    }

    function downloadJson(url, options, onComplete) {
        try {
            onComplete(null, getPack().getJSON(url));
        } catch (error) {
            onError(onComplete, error);
        }
    }

    function downloadArrayBuffer(url, options, onComplete) {
        try {
            onComplete(null, getBinaryBytes(url));
        } catch (error) {
            try {
                onComplete(null, getPack().getBytes(url));
            } catch (innerError) {
                onError(onComplete, innerError);
            }
        }
    }

    function arrayBufferHandler(url, options, callback) {
        const img = new Image();

        function loadCallback() {
            img.removeEventListener('load', loadCallback);
            img.removeEventListener('error', errorCallback);
            callback(null, img);
        }

        function errorCallback() {
            img.removeEventListener('load', loadCallback);
            img.removeEventListener('error', errorCallback);
            callback(new Error(`Load image (${url}) failed`));
        }

        try {
            img.addEventListener('load', loadCallback);
            img.addEventListener('error', errorCallback);
            img.src = createBinaryObjectURL(url);
        } catch (error) {
            img.removeEventListener('load', loadCallback);
            img.removeEventListener('error', errorCallback);
            onError(callback, error);
        }
    }

    function downloadWebAudio(url, options, onComplete) {
        try {
            const context = new (window.AudioContext || window.webkitAudioContext)();
            const data = getBinaryArrayBuffer(url);
            context.decodeAudioData(
                data,
                function (buffer) {
                    onComplete(null, buffer);
                },
                function (error) {
                    onComplete(error, null);
                }
            );
        } catch (error) {
            onComplete(error, null);
        }
    }

    function loadOgg(url, options, onComplete) {
        if (hasVideoSibling(url)) {
            try {
                onComplete(null, createBinaryObjectURL(url, 'video/ogg'));
            } catch (error) {
                onError(onComplete, error);
            }
            return;
        }

        downloadWebAudio(url, options, onComplete);
    }

    function loadScript(url) {
        getPack().executeScript(url);
    }

    function downloadBundleHandler(nameOrUrl, options, onComplete) {
        const bundleName = cc.path.basename(nameOrUrl);
        const version = options.version || cc.assetManager.downloader.bundleVers[bundleName];
        const suffix = version ? `.${version}` : '';
        const url = `assets/${bundleName}`;
        const js = `${url}/index${suffix}.js`;

        if (!loadedScripts[js]) {
            loadScript(js);
            loadedScripts[js] = true;
        }

        options.__cacheBundleRoot__ = bundleName;
        const config = `${url}/config${suffix}.json`;
        downloadJson(config, options, function (err, data) {
            if (err) {
                onComplete && onComplete(err);
                return;
            }
            data.base = `${url}/`;
            onComplete && onComplete(null, data);
        });
    }

    function getFontFamily(fontHandle) {
        let ttfIndex = fontHandle.lastIndexOf('.ttf');
        if (ttfIndex === -1) {
            ttfIndex = fontHandle.lastIndexOf('.tmp');
        }
        if (ttfIndex === -1) {
            return fontHandle;
        }

        const slashPos = fontHandle.lastIndexOf('/');
        if (slashPos === -1) {
            return fontHandle.substring(0, ttfIndex) + '_LABEL';
        }
        return fontHandle.substring(slashPos + 1, ttfIndex) + '_LABEL';
    }

    function downloadFont(url, options, onComplete) {
        const fontFamilyName = getFontFamily(url);

        try {
            const fontFace = new FontFace(fontFamilyName, `url(${createBinaryObjectURL(url)})`);
            document.fonts.add(fontFace);
            fontFace.load();
            fontFace.loaded.then(function () {
                onComplete(null, fontFamilyName);
            }, function () {
                cc.warnID(4933, fontFamilyName);
                onComplete(null, fontFamilyName);
            });
        } catch (error) {
            onError(onComplete, error);
        }
    }

    function downloadVideo(url, options, onComplete) {
        try {
            const ext = getExtension(url);
            const mimeType = ext === '.webm' ? 'video/webm' : (ext === '.ogv' || ext === '.ogg' ? 'video/ogg' : 'video/mp4');
            onComplete(null, createBinaryObjectURL(url, mimeType));
        } catch (error) {
            onError(onComplete, error);
        }
    }

    downloader.register('bundle', downloadBundleHandler);
    downloader.register('.png', arrayBufferHandler);
    downloader.register('.jpg', arrayBufferHandler);
    downloader.register('.jpeg', arrayBufferHandler);
    downloader.register('.gif', arrayBufferHandler);
    downloader.register('.webp', arrayBufferHandler);
    downloader.register('.ttf', downloadFont);
    downloader.register('.otf', downloadFont);
    downloader.register('.woff', downloadFont);
    downloader.register('.woff2', downloadFont);
    downloader.register('.plist', downloadText);
    downloader.register('.atlas', downloadText);
    downloader.register('.json', downloadJson);
    downloader.register('.bin', downloadArrayBuffer);
    downloader.register('.dbbin', downloadArrayBuffer);
    downloader.register('.skel', downloadArrayBuffer);
    downloader.register('.wasm', downloadArrayBuffer);
    downloader.register('.mp3', downloadWebAudio);
    downloader.register('.ogg', loadOgg);
    downloader.register('.wav', downloadWebAudio);
    downloader.register('.mp4', downloadVideo);
    downloader.register('.ogv', downloadVideo);
    downloader.register('.webm', downloadVideo);
}();
