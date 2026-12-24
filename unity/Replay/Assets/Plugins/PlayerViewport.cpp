#ifdef __EMSCRIPTEN__
#include <emscripten/html5.h>

// PlayerViewport owns the fullscreen element and the canvas dimensions.
// Unregister only this Unity instance's Emscripten callback. Otherwise the
// engine rebinds its back buffer mid-frame when the wrapper enters or exits.
extern "C" void ReplayUseHostFullscreen()
{
    emscripten_set_fullscreenchange_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT,
        nullptr, EM_TRUE, nullptr);
}
#endif
