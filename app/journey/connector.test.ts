import { test } from 'node:test';
import { hosted } from './connector';
import { control, CONTROL, journey, site, useScratch } from './scratch';

useScratch({ mac: true });

test('hosted connector uses OAuth, saves as the paired member and stops on command revocation', { timeout: 150_000 }, () => journey('hosted', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Rey'));
  await page.getByTestId('widget-finance').waitFor();
  await hosted(page, site, CONTROL);
}));
