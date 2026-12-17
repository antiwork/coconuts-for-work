"""End to end: an MCP client takes a question of a company, saves its widget and answers it (backend/coconut/mcp.py).

The test starts `python -m coconut.mcp` as Claude Code or Codex would, and speaks MCP to it on its standard input and
output. The service is the real one of a scratch Mac."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import BACKEND, ScratchCase, wait_for  # noqa: E402


class Mcp(ScratchCase):
    def setUp(self):
        super().setUp()
        self.server = subprocess.Popen(
            [sys.executable, '-m', 'coconut.mcp', '--data-dir', str(self.scratch.data), '--home', self.home],
            cwd=BACKEND, env=self.scratch.environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.addCleanup(self.stop)
        self.number = 0

    def stop(self):
        self.server.stdin.close()
        self.server.wait(timeout=10)
        self.server.stdout.close()

    def rpc(self, method, params=None):
        self.number += 1
        self.server.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': self.number, 'method': method,
                                            'params': params or {}}) + '\n')
        self.server.stdin.flush()
        answer = json.loads(self.server.stdout.readline())
        self.assertEqual(answer['id'], self.number)
        return answer

    def tool(self, name, **arguments):
        result = self.rpc('tools/call', {'name': name, 'arguments': arguments})['result']
        return result['isError'], result['content'][0]['text']

    def test_a_client_takes_a_question_saves_its_widget_and_answers(self):
        started = self.rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}})['result']
        self.assertEqual(started['serverInfo']['name'], 'coconuts')
        self.assertEqual([tool['name'] for tool in self.rpc('tools/list')['result']['tools']],
                         ['next_question', 'answer', 'save_widget', 'bento', 'spend'])
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        widget = self.ann.send('POST', f'{self.base}/widgets', {'text': 'What grew this week?'})['widget']
        failed, text = self.tool('next_question', wait=20)
        self.assertFalse(failed, text)
        question = json.loads(text)
        self.assertEqual((question['question'], question['asked_by']), ('What grew this week?', 'Ann'))
        key = question['rules'].split('the key `')[1].split('`')[0]
        self.assertEqual(self.tool('save_widget', key=key, title='Growth', content='<h1>Up 4%</h1>')[0], False)
        self.assertEqual(self.tool('answer', id=question['id'], text='Growth is in the widget.'),
                         (False, '{"answered": true}'))
        ready = wait_for(lambda: [item for item in self.ann.get(f'{self.base}/widgets')['widgets']
                                  if item['id'] == widget['id'] and item['state'] == 'ready' and item['picture']],
                         'the widget of the answer')[0]
        self.assertEqual((ready['title'], ready['line'], ready['id'], ready['picture']),
                         ('Growth', 'Growth is in the widget.', key, True))
        # The same question is answered once, and the bento and the spend read through the same server.
        self.assertTrue(self.tool('answer', id=question['id'], text='Again.')[0])
        failed, text = self.tool('bento', member='Ann')
        self.assertIn(widget['id'], [item['id'] for item in json.loads(text)['widgets']])
        self.assertFalse(self.tool('spend', range='day')[0])
        self.assertEqual(self.rpc('tools/call', {'name': 'none', 'arguments': {}})['error']['code'], -32602)


if __name__ == '__main__':
    unittest.main()
