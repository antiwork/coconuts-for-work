#!/usr/bin/env python3
"""Remove this project's local data: .runtime (the companies of `npm run company`, and the data of a Mac service that
an earlier checkout installed). The folders of the person's agents stay."""

from __future__ import annotations

import argparse
from pathlib import Path
import shutil
import subprocess


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".runtime"
DEPLOYMENT_FILES = {'ssh', 'remote.json', 'iphone.json', 'iphone.lock'}


def running() -> list[str]:
    """The programs that still run from this checkout: a company of `npm run company`, or the retired Mac service."""
    found = subprocess.run(['pgrep', '-fl', str(ROOT)], capture_output=True, text=True).stdout
    return [line for line in found.splitlines() if 'cleanup.py' not in line]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--yes", action="store_true", help="Delete the local runtime.")
    parser.add_argument("--builds", action="store_true", help="Also delete local build output.")
    parser.add_argument("--keep-deployment", action="store_true",
                        help="Keep the old deployment files (ssh, remote.json, iphone.json, iphone.lock) "
                             "while removing local execution and data.")
    args = parser.parse_args()
    if RUNTIME.is_symlink():
        raise SystemExit("The runtime is a symbolic link. Cleanup did not follow it.")
    targets = [RUNTIME]
    if args.keep_deployment:
        targets = [path for path in sorted(RUNTIME.iterdir()) if path.name not in DEPLOYMENT_FILES] if RUNTIME.exists() else []
    if args.builds:
        targets.extend([ROOT / ".build"])
    for target in targets:
        print(f"Remove: {target}")
    if not args.yes:
        print("This preview changed nothing. Add --yes to delete these files.")
        return
    for target in targets:
        if target.is_symlink():
            raise SystemExit(f"Cleanup did not follow a symbolic link: {target}")
    if busy := running():
        raise SystemExit('These still run from this checkout. Stop them first; cleanup changed nothing:\n' + '\n'.join(busy))
    for target in targets:
        if target.is_symlink():
            raise SystemExit(f"Cleanup did not follow a symbolic link: {target}")
        if target.exists():
            if target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink()
    print("Removed the local Coconuts data. The source files and the folders of your agents remain.")
    if args.keep_deployment:
        print("Kept the old deployment files.")


if __name__ == "__main__":
    main()
