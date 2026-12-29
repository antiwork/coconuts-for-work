"""The MCP tools of a company with no Mac are those of a paired device, in words that fit."""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

import mcp_spec as mcp  # noqa: E402


class HostedTools(unittest.TestCase):
    def test_a_company_with_no_mac_gets_tools_that_name_no_mac(self):
        spec = mcp.hosted()
        paired = [tool['name'] for tool in mcp.widget_tools(paired=True)]
        self.assertEqual([tool['name'] for tool in spec['tools']], ['record_usage', 'company_settings', 'set_company_settings', 'next_question', 'answer', *paired, 'people', 'invite', 'remove_access'])
        for word in 'Mac', '`coconuts', 'command':
            self.assertNotIn(word, json.dumps(spec))
        for tool in spec['tools']:
            self.assertFalse({'company', 'wait'} & set(tool['inputSchema']['properties']), tool['name'])

    def test_each_tool_says_what_it_does_to_the_data(self):
        tools = mcp.hosted()['tools']
        self.assertEqual({tool['name'] for tool in tools if tool['annotations']['readOnlyHint']}, {'bento', 'spend', 'people', 'company_settings'})
        for tool in tools:
            self.assertTrue(tool['title'], tool['name'])
            self.assertFalse(tool['annotations']['readOnlyHint'] and tool['annotations']['destructiveHint'], tool['name'])

    def test_the_introduction_and_not_save_widget_says_how_to_work(self):
        spec = mcp.hosted()
        saves = json.dumps(next(tool for tool in spec['tools'] if tool['name'] == 'save_widget'))
        for order in 'Wire the source', 'After a yes, do it all', 'Never write the webhook address in a chat', 'Report only measured usage', 'Get the permission of the person':
            self.assertNotIn(order, saves)
            self.assertIn(order, spec['hello']['instructions'])
        for order in 'with permission', 'Never guess', 'send only':
            self.assertNotIn(order, saves)
        for fact in 'no script', 'cost money', 'costs money', 'The company starts no AI', 'Everyone in the company':
            self.assertIn(fact, saves)

    def test_save_widget_names_the_colors_of_the_company(self):
        colors = re.search(r"ACCENTS = \[(.*)\]", (ROOT / 'app/connector/tiles.ts').read_text())[1].replace("'", '').split(', ')
        given = next(tool for tool in mcp.hosted()['tools'] if tool['name'] == 'save_widget')['inputSchema']['properties']
        self.assertEqual(given['color']['enum'], colors)
        self.assertEqual(given['first_view']['properties']['accent']['enum'], colors)
        self.assertNotIn('color', mcp.widget_tools(paired=True)[0]['inputSchema']['properties'])  # A Mac service from before takes none.

    def test_set_data_does_not_say_how_harmless_it_is(self):
        told = next(tool for tool in mcp.hosted()['tools'] if tool['name'] == 'set_data')['description']
        self.assertNotIn('Free', told)
        self.assertNotIn('Use the tool', told)

    def test_only_a_server_that_reads_github_offers_sources(self):
        for sources in False, True:
            saves = next(tool for tool in mcp.hosted(sources=sources)['tools'] if tool['name'] == 'save_widget')
            self.assertEqual('sources' in saves['inputSchema']['properties'], sources)
            self.assertEqual('give sources' in saves['description'], sources)


if __name__ == '__main__':
    unittest.main()
