import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut.push_relay import notification_content, notification_text


class Push(unittest.TestCase):
    def test_a_widget_refresh_has_no_alert_or_content(self):
        widget = {'version': 1, 'kind': 'widgets', 'device_id': 'phone'}
        payload = {'coconut': widget, 'aps': {'alert': {'body': 'Private'}}, 'navigate': 'do not forward'}
        self.assertEqual(json.loads(notification_content(payload)), {'coconut': widget})

    def test_an_issue_alert_keeps_its_words(self):
        title = notification_text('Fix **checkout**')
        self.assertEqual(title, 'Fix checkout')
        alert = {'aps': {'alert': {'title': title, 'body': 'Issue assigned'}}}
        self.assertEqual(json.loads(notification_content(alert)), alert)
