mergeInto(LibraryManager.library, {
    ReplayResource: function (url) {
        var resolve = Module.canvas["replayResource"];
        if (!resolve) return 0;
        var target = resolve(UTF8ToString(url));
        if (!target) return 0;
        // IL2CPP releases strings returned by a WebGL plugin.
        var length = lengthBytesUTF8(target) + 1;
        var result = _malloc(length);
        stringToUTF8(target, result, length);
        return result;
    },
    ReplayTexturePath: function (native) {
        var canvas = Module.canvas;
        var path = native ? "astc" : "rgba";
        if (canvas.dataset.replayTexture !== path) canvas.dataset.replayTexture = path;
    },
    ReplayMonitor: function (id) {
        var video = Module.canvas["concertVideo"];
        if (!video || video.readyState < 2 || video.seeking || video.currentTime === Module.canvas["concertTime"]) return;
        var gl = GLctx;
        var prev = gl.getParameter(gl.TEXTURE_BINDING_2D);
        var flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
        try {
            gl.bindTexture(gl.TEXTURE_2D, GL.textures[id]);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,video);
            Module.canvas["concertTime"] = video.currentTime;
        } catch (error) {
            // An unusable optional screen must not abort the Unity render loop.
            Module.canvas["concertVideo"] = null;
            Module.canvas.dispatchEvent(new CustomEvent("monitor-error"));
        } finally {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
            gl.bindTexture(gl.TEXTURE_2D,prev);
        }
    },
    ReplayModelHit: function () {
        Module.canvas.dispatchEvent(new CustomEvent("model-hit", {bubbles:true}));
    },
    ReplayPresented: function (stamp, width, height) {
        Module.canvas.dataset.renderSize = width + "x" + height;
        Module.canvas.dataset.presentedUs = String(stamp);
    },
    ReplayPrepared: function (loaded, total, failed) {
        Module.canvas.dispatchEvent(new CustomEvent("replay-prepared", {
            detail: {loaded: loaded, total: total, failed: !!failed}
        }));
    },
    ReplayAssets: function (loaded, total) {
        Module.canvas.dispatchEvent(new CustomEvent("replay-assets", {
            bubbles: true,
            detail: {loaded: loaded, total: total}
        }));
    },
    ReplayStatus: function (waiting, missing) {
        Module.canvas.dispatchEvent(new CustomEvent("replay-status", {
            detail: {waiting: !!waiting, missing: !!missing}
        }));
    }
});
