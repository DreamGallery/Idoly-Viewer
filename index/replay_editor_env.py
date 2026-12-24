"""Shared environment for offline Unity Editor exports."""
import os


def editor_environment():
    # Mono enumerates every inherited variable during Bee compilation. Native
    # plugins can leave non-UTF-8 values there, which aborts script compilation.
    keep = ('HOME', 'TMPDIR', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'SystemRoot', 'TEMP', 'TMP',
            'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'USERPROFILE', 'XDG_RUNTIME_DIR', 'DISPLAY')
    return {**{k: os.environ[k] for k in keep if k in os.environ}, 'LANG': 'en_US.UTF-8', 'LC_ALL': 'en_US.UTF-8'}
