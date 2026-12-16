#!/usr/bin/env python3
"""Build the `coconuts` command of a Mac: the tool, the relay sidecar, the team helper and the source package.

The folder, which install.sh puts at ~/Library/Coconuts:
  Coconuts/Contents/Info.plist                         the version, the company values and the update feed
  Coconuts/Contents/Helpers/coconut                    the tool that the LaunchAgents run (mac/Sources/CoconutTool)
  Coconuts/Contents/Helpers/coconuts                   the name of the tool that a person or an agent types: a link to it
  Coconuts/Contents/Helpers/tunnel-sidecar             the relay sidecar (scripts/tunnel-sidecar.swift)
  Coconuts/Contents/Helpers/team-helper                the helper of the team log (scripts/team-helper.swift)
  Coconuts/Contents/Resources/coconut-source.tar.gz    the source package (package()), which `coconuts update` installs
  Coconuts/Contents/Resources/package.json             its package ID
  Coconuts/Contents/Resources/deploy.py                the scripts/deploy.py that installs it

Each binary is universal (arm64 and x86_64). Without --identity, each binary has an ad-hoc signature.
`coconuts install` writes the LaunchAgents of the service and of the hourly update (LaunchAgents.swift).

The folder belongs to one company (docs/company.md): its id, its launchd labels, its update feed and key, its relay,
and the company file in its source package all come from the company file. A clone without one builds the example
company, which takes no signing identity.

A release signs each binary with the Developer ID Application certificate and the hardened runtime, notarizes the
archive with `notarytool` and an App Store Connect API key, and makes the zip archive that `coconuts update` downloads.
A folder of binaries has no place for a stapled ticket: Gatekeeper reads the ticket from Apple when it asks.

  mac_command.py build --identity <SHA-1 of the Developer ID identity>
  mac_command.py notarize --key AuthKey.p8 --key-id <id> --issuer <issuer>
  mac_command.py archive

The version is the day of the build in UTC, as 2026.12.9.
The build number is the commit count of HEAD.
"""
from __future__ import annotations

from pathlib import Path
import argparse
import hashlib
import io
import json
import plistlib
import shutil
import subprocess
import tarfile
import tempfile
import time

import company as companies
from team import SOURCES as TEAM_HELPER_SOURCES
from tunnel import SOURCES as SIDECAR_SOURCES

ROOT = Path(__file__).resolve().parents[1]
MAC = ROOT / 'mac'
try:
    # A build of the command needs the keys of a publisher, not only the relay of a server.
    COMPANY = companies.load(publisher=True)
except companies.CompanyError as error:
    raise SystemExit(f'company: {error}') from None
VALUES = companies.values(COMPANY)
BUNDLE_ID = VALUES['mac_id']
MINIMUM_SYSTEM = '15.0'
ARCHITECTURES = ('arm64', 'x86_64')
# The update feed serves each archive as a Workers Static Asset, and Cloudflare accepts at most 25 MiB per file.
ARCHIVE_LIMIT = 25 * 1024 * 1024
# The update feed: the Worker of the updates (updates/) serves it and the archives next to it (scripts/mac_feed.py).
FEED_URL = VALUES['feed_url']
# The public half of the EdDSA key in the secret SPARKLE_ED_PRIVATE_KEY. `coconuts update` installs only archives that
# it signed (CommandUpdate.swift).
ED_PUBLIC_KEY = VALUES['sparkle_public_key']
# SwiftPM keeps its build here.
SCRATCH = MAC / '.build'


def run(arguments: list, **options) -> subprocess.CompletedProcess:
    return subprocess.run([str(argument) for argument in arguments], check=True, **options)


def version() -> str:
    """The day of the build in UTC: year, month and day without leading zeros. `coconuts update` orders updates by
    the build number, so two builds of one day share this version and differ in the build."""
    day = time.gmtime()
    return f'{day.tm_year}.{day.tm_mon}.{day.tm_mday}'


def build_number() -> str:
    """The number of commits on HEAD. It grows with each merge to main, as `coconuts update` needs. CI needs the full history."""
    return run(['git', '-C', ROOT, 'rev-list', '--count', 'HEAD'], capture_output=True, text=True).stdout.strip()


def info_plist(version: str, build: str) -> dict:
    return {
        'CFBundleDevelopmentRegion': 'en',
        'CFBundleIdentifier': BUNDLE_ID,
        'CFBundleInfoDictionaryVersion': '6.0',
        'CFBundleName': 'Coconuts',
        'CFBundleShortVersionString': version,
        'CFBundleVersion': build,
        'LSMinimumSystemVersion': MINIMUM_SYSTEM,
        # The feed and the key of `coconuts update` (mac/Sources/CoconutTool/main.swift, swapCommand).
        'CoconutFeedURL': FEED_URL,
        'CoconutPublicEDKey': ED_PUBLIC_KEY,
        # The relay that keeps a pairing code until the Mac answers it (PairingCode.swift).
        'CoconutPushRelayURL': VALUES['relay_url'],
        # The start of the launchd labels of this company (mac/Sources/CoconutKit/Company.swift). The tool reads it
        # here, and the id is its preference domain.
        'CoconutLabelPrefix': VALUES['label_prefix'],
    }


def swift_products() -> Path:
    """Build the `coconut` tool for both architectures. Return the folder of the products. sign() signs it."""
    command = ['swift', 'build', '-c', 'release', '--package-path', MAC, '--scratch-path', SCRATCH]
    for architecture in ARCHITECTURES:
        command += ['--arch', architecture]
    run(command + ['--product', 'CoconutTool'])
    return Path(run(command + ['--show-bin-path'], capture_output=True, text=True).stdout.strip())


def compile_helper(sources: list, output: Path, scratch: Path) -> None:
    """Compile the Swift sources of a helper into one binary for both architectures."""
    slices = []
    for architecture in ARCHITECTURES:
        binary = scratch / f'{output.name}-{architecture}'
        run(['xcrun', 'swiftc', '-parse-as-library', '-O', '-target', f'{architecture}-apple-macos{MINIMUM_SYSTEM}',
             *sources, '-o', binary])
        slices.append(binary)
    run(['lipo', '-create', *slices, '-output', output])


def assemble(output: Path, version: str, build: str) -> Path:
    root = output / 'Coconuts'
    if root.exists():
        shutil.rmtree(root)
    contents = root / 'Contents'
    for folder in ('Helpers', 'Resources'):
        (contents / folder).mkdir(parents=True)
    with tempfile.TemporaryDirectory() as temporary:
        scratch = Path(temporary)
        built = swift_products()
        shutil.copy2(built / 'CoconutTool', contents / 'Helpers/coconut')
        # The command is `coconuts`. The file keeps the earlier name, which the LaunchAgents and older guides use, and
        # the new name is a link beside it, so one binary answers to both.
        (contents / 'Helpers/coconuts').symlink_to('coconut')
        compile_helper(SIDECAR_SOURCES, contents / 'Helpers/tunnel-sidecar', scratch)
        # The service of a Mac without the Command Line Tools uses this helper (backend/coconut/team_helper.py).
        compile_helper(companies.sources(TEAM_HELPER_SOURCES, scratch, COMPANY), contents / 'Helpers/team-helper', scratch)
    bundle_source(contents / 'Resources')
    with (contents / 'Info.plist').open('wb') as handle:
        plistlib.dump(info_plist(version, build), handle)
    return root


def source_files() -> dict[str, bytes]:
    """The files of the source package, by their path in the repository. scripts/deploy.py allowed_path() takes each."""
    candidates = [ROOT / name for name in ('README.md', 'Start Coconut.command', 'Uninstall Coconut.command')]
    candidates += list((ROOT / 'backend/coconut').rglob('*.py'))
    candidates.append(ROOT / 'backend/coconut/prices.json')
    candidates += list((ROOT / 'scripts').glob('*.py'))
    candidates += list((ROOT / 'scripts').glob('*.swift'))
    # The tunnel sidecar compiles the shared Noise and frame code with scripts/tunnel-sidecar.swift.
    candidates += list((ROOT / 'tunnel').glob('*.swift'))
    # The kit of a page and its licenses, for the index.html of a page folder. See backend/coconut/page_index.py.
    kit = ROOT / 'kit'
    candidates += [path for path in kit.iterdir() if path.suffix in ('.js', '.css', '.txt')]
    candidates += list((ROOT / 'docs').rglob('*.md'))
    # The copy of mote that the runner starts (backend/coconut/runner/mote.py, scripts/vendor_mote.py).
    mote = ROOT / 'vendor/mote'
    candidates += [path for path in mote.rglob('*') if path.suffix in ('.py', '.md')] + [mote / 'LICENSE', mote / 'VERSION']
    # The skills that the agents read from the install folder.
    # The guides are .md files. A guide can name one .html template that the agent reads (a dashboard page). Nothing serves it.
    candidates += [path for path in (ROOT / 'skills').rglob('*') if path.suffix in ('.md', '.html')]
    candidates.append(ROOT / 'exact/starter-layout.json')
    # The loader of the company file (scripts/company.py) reads these two.
    candidates += [ROOT / 'company.example.json', ROOT / 'company.schema.json']
    files = {}
    for path in sorted(candidates):
        relative = path.relative_to(ROOT)
        if any(part.startswith('.') or part == '__pycache__' for part in relative.parts):
            continue
        if any(parent.is_symlink() for parent in [path, *path.parents] if parent != ROOT and ROOT in parent.parents):
            raise SystemExit('The source package cannot contain symbolic links.')
        if not path.is_file():
            raise SystemExit('A required source file is missing.')
        files[relative.as_posix()] = path.read_bytes()
    # The company of this build: the service and the scripts of the install read it (backend/coconut/company.py), and
    # scripts/deploy.py refuses a package of the example company.
    files['company.json'] = (json.dumps(COMPANY, indent=2) + '\n').encode()
    for name in files:
        # A guide names the hosts and the ids of the example company. The install gets the ones of its own.
        if name.endswith('.md') and not name.startswith('vendor/'):
            files[name] = companies.render_text(files[name].decode('utf-8'), COMPANY).encode('utf-8')
    for name in companies.PACKAGED:
        files[name] = companies.render(name, files[name].decode('utf-8'), COMPANY).encode('utf-8')
    return files


def package(destination: Path) -> dict:
    """Write the source package that scripts/deploy.py receive installs. Return its package ID and size."""
    files = source_files()
    hashes = {name: hashlib.sha256(content).hexdigest() for name, content in files.items()}
    package_id = hashlib.sha256(json.dumps(hashes, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    manifest = json.dumps(dict(version=1, files=hashes), sort_keys=True).encode()
    if destination.is_symlink():
        raise SystemExit('The package file must not be a symbolic link.')
    with tarfile.open(destination, 'w:gz', format=tarfile.USTAR_FORMAT) as archive:
        for name, data in [('deployment.json', manifest), *files.items()]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o700 if name.endswith('.command') else 0o600
            archive.addfile(info, io.BytesIO(data))
    destination.chmod(0o600)
    return dict(package_id=package_id, file_count=len(files), bytes=destination.stat().st_size)


def bundle_source(resources: Path) -> str:
    """Add the source package, its ID and its installer. Return the package ID."""
    metadata = package(resources / 'coconut-source.tar.gz')
    (resources / 'package.json').write_text(json.dumps({'package_id': metadata['package_id']}) + '\n')
    shutil.copy2(ROOT / 'scripts/deploy.py', resources / 'deploy.py')
    return metadata['package_id']


def sign(root: Path, identity: str) -> None:
    """Sign each binary with the hardened runtime that notarization requires. Its identifier is the id of the company
    and its name. An ad-hoc signature (`-`) has no timestamp."""
    if identity == '-':
        options = ['--force', '--options', 'runtime', '--sign', identity, '--timestamp=none']
    else:
        options = ['--force', '--options', 'runtime', '--sign', identity, '--timestamp']
    for code in sorted(code for code in (root / 'Contents/Helpers').iterdir() if not code.is_symlink()):
        run(['codesign', *options, '--identifier', f'{BUNDLE_ID}.{code.name}', code])
        run(['codesign', '--verify', '--strict', code])


def archive(root: Path, destination: Path, limit: int | None = None) -> Path:
    """Zip the folder with ditto, which keeps the signatures and the symbolic link.

    With a limit, a larger archive stops the release.
    """
    destination.unlink(missing_ok=True)
    run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', root, destination])
    if limit is not None and (size := destination.stat().st_size) > limit:
        raise SystemExit(f'{destination.name} has {size / 1048576:.1f} MiB. The update feed accepts at most '
                         f'{limit / 1048576:.0f} MiB for each file.')
    return destination


def archive_name(root: Path) -> str:
    """Coconuts-<version>-<build>.zip."""
    with (root / 'Contents/Info.plist').open('rb') as handle:
        info = plistlib.load(handle)
    return f"Coconuts-{info['CFBundleShortVersionString']}-{info['CFBundleVersion']}.zip"


def notarize(root: Path, key: Path, key_id: str, issuer: str) -> None:
    """Send the binaries to the notary service in an archive and wait for the result. Nothing is stapled: a folder of
    binaries has no place for a ticket, and Gatekeeper asks Apple for it."""
    with tempfile.TemporaryDirectory() as temporary:
        upload = archive(root, Path(temporary) / 'Coconuts.zip')
        credentials = ['--key', key, '--key-id', key_id, '--issuer', issuer]
        result = subprocess.run(['xcrun', 'notarytool', 'submit', str(upload), *map(str, credentials), '--wait',
                                 '--timeout', '30m', '--output-format', 'json'], capture_output=True, text=True)
        try:
            submission = json.loads(result.stdout)
        except ValueError:
            raise SystemExit('notarytool did not submit the command: ' + (result.stderr or result.stdout).strip()) from None
        if submission.get('status') != 'Accepted':
            # The log names each file that the notary service refused, and why.
            log = subprocess.run(['xcrun', 'notarytool', 'log', submission.get('id', ''), *map(str, credentials)],
                                 capture_output=True, text=True)
            raise SystemExit(f"The notary service did not accept the command: {submission.get('status')} "
                             f"{submission.get('message', '')}\n{log.stdout}{log.stderr}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['build', 'notarize', 'archive'])
    parser.add_argument('--output', type=Path, default=ROOT / 'build/mac', help='The folder that gets Coconuts/.')
    parser.add_argument('--version', help='build: CFBundleShortVersionString. Defaults to the day of the build in UTC, as 2026.12.9.')
    parser.add_argument('--build', help='build: CFBundleVersion. Defaults to the commit count of HEAD.')
    parser.add_argument('--identity', default='-', help='build: a codesign identity. Defaults to an ad-hoc signature.')
    parser.add_argument('--key', type=Path, help='notarize: the App Store Connect API key file (.p8).')
    parser.add_argument('--key-id', help='notarize: the ID of the API key.')
    parser.add_argument('--issuer', help='notarize: the issuer ID of the API key.')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    output = args.output.resolve()
    if args.command == 'build':
        if args.identity != '-':
            try:
                companies.refuse_example(COMPANY, 'A signed coconuts command')
            except companies.CompanyError as error:
                raise SystemExit(str(error)) from None
        root = assemble(output, args.version or version(), args.build or build_number())
        sign(root, args.identity)
        print(root)
    elif args.command == 'notarize':
        if not (args.key and args.key_id and args.issuer):
            parser.error('notarize needs --key, --key-id and --issuer.')
        notarize(output / 'Coconuts', args.key, args.key_id, args.issuer)
        print('Notarized ' + str(output / 'Coconuts'))
    else:
        root = output / 'Coconuts'
        print(archive(root, output / archive_name(root), ARCHIVE_LIMIT))


if __name__ == '__main__':
    main()
