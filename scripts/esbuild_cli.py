"""ESBUILD AS NPM INSTALLED IT, ON ANY SYSTEM: the launcher in node_modules/.bin. The package's own bin/esbuild is a node
script on Windows but the native binary on Linux and macOS, so running it through node works on Windows alone."""
import os
from pathlib import Path


def esbuild(repo: Path) -> list[str]:
    """The command that runs esbuild from `repo`'s node_modules: its arguments follow."""
    return [str(repo / "node_modules" / ".bin" / ("esbuild.cmd" if os.name == "nt" else "esbuild"))]
