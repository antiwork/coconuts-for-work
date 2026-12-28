import assert from 'node:assert/strict';
import test from 'node:test';

import { clientName } from '../connector/access';

// The build gives the return address of each AI client (scripts/connect.py).
Object.assign(globalThis, { CALLBACKS: { ChatGPT: 'https://chatgpt.com/connector_platform_oauth_redirect' } });

test('ChatGPT may return to the address that it gives one connection, and no other address passes', () => {
  assert.equal(clientName('https://chatgpt.com/connector_platform_oauth_redirect'), 'ChatGPT');
  assert.equal(clientName('https://chatgpt.com/connector/oauth/-5IUCEy_5tSO'), 'ChatGPT');
  for (const other of ['https://chatgpt.com.example/connector/oauth/abc', 'https://chatgpt.com/connector/oauth/',
    'https://chatgpt.com/connector/oauth/abc/def', 'https://chatgpt.com/connector/oauth/abc?next=https://example.com',
    'https://chatgpt.com/connector/oauth/..', 'http://chatgpt.com/connector/oauth/abc'])
    assert.throws(() => clientName(other), /invalid_redirect_uri/, other);
  Object.assign(globalThis, { CALLBACKS: {} });
  assert.throws(() => clientName('https://chatgpt.com/connector/oauth/abc'), /invalid_redirect_uri/);
});
