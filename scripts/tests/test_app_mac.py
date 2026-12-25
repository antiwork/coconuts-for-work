"""The Mac build of the app (scripts/app.py mac): Mac Catalyst, a folder of applications, and the key that makes profiles."""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app  # noqa: E402


class Mac(unittest.TestCase):
    def build(self, **environment) -> tuple[list[tuple], dict, Path]:
        commands, seen = [], {}

        def run(*command, **_):
            commands.append(command)
            if command[:2] == ('npx', 'expo'):
                seen['mac'] = os.environ.get('COCONUTS_MAC')

        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        with mock.patch.dict(os.environ, {'COCONUTS_MAC_APPS': str(folder), 'COCONUTS_ASC_KEY': '', **environment}), \
                mock.patch.object(app, 'run', run), mock.patch.object(app, 'env'):
            app.mac({'apple_team_id': 'A1B2C3D4E5'})
        return commands, seen, folder

    def test_the_mac_build_is_mac_catalyst_put_in_a_folder_of_applications_and_opened(self):
        commands, seen, folder = self.build()
        self.assertEqual(seen['mac'], '1')
        xcodebuild = next(command for command in commands if command[0] == 'xcodebuild')
        self.assertIn('platform=macOS,variant=Mac Catalyst', xcodebuild)
        self.assertIn('-allowProvisioningUpdates', xcodebuild)
        self.assertNotIn('-authenticationKeyPath', xcodebuild)
        self.assertIn(('ditto', str(app.APP / 'ios/build/Build/Products/Release-maccatalyst/Coconuts.app'), str(folder / 'Coconuts.app')), commands)
        self.assertEqual(commands[-1], ('open', str(folder / 'Coconuts.app')))

    def test_an_app_store_connect_key_makes_the_profile_when_it_is_set(self):
        commands, _, _ = self.build(COCONUTS_ASC_KEY='/keys/AuthKey.p8', COCONUTS_ASC_KEY_ID='KEY', COCONUTS_ASC_ISSUER='ISSUER')
        xcodebuild = next(command for command in commands if command[0] == 'xcodebuild')
        self.assertIn('-authenticationKeyPath', xcodebuild)
        self.assertEqual(xcodebuild[xcodebuild.index('-authenticationKeyIssuerID') + 1], 'ISSUER')


if __name__ == '__main__':
    unittest.main()
