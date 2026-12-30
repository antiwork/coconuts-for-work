# Support mail that waits

For a company whose support is a Gmail inbox. It comes from Google Workspace, with no Mac and no AI.

**The company reads it itself.**

Call `connect_source` with Gmail. The person connects the account of the support inbox. Then save the widget with the
[sources for emails](../../../../docs/mcp.md#emails-and-spreadsheets): the count, and the emails with their subject, sender,
day and link. Make it `large`, so that the emails show. Everyone in the company sees them, so say so before you save it.

When the answer of the link asks for a token, this server cannot read Gmail. Then use the script.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Support", "content": {"tiles": [{"kind": "hero", "label": "Unread", "value": "{{unread}}"}]}, "data": {"unread": 5}}
```

## Script

When the person agrees, put this function in Apps Script of the account that gets the mail, with the address of
`webhook` as the script property `WEBHOOK` and a time trigger of 15 minutes. When you cannot write there, give the
person the script and the steps.

```javascript
function sendUnread() {
  const url = PropertiesService.getScriptProperties().getProperty('WEBHOOK');
  const unread = GmailApp.search('in:inbox is:unread', 0, 500).length;
  UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ unread }) });
}
```

## Prints

```json
{"unread": 5}
```

## Change it

- A label or a shared address: change the search, for example `label:support is:unread` or `to:help@example.com is:unread`.
- The script sends a count only.
- It counts up to 500 threads. Above that the number stays 500.
