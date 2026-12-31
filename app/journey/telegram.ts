import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// Telegram, as a test plays it for `--telegram`. `got`: what the bot sent to a chat. `open`: a person opens a link to the
// bot and presses Start, and the answer is what the bot writes back.
export async function playTelegram(port = 0) {
  let hook = '';
  const got: { chat: number; words: string; pictures: Buffer[] }[] = [];
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const type = request.headers['content-type'] ?? '', body = Buffer.concat(parts), method = request.url!.replace('/botscratch/', '');
    const form = type.startsWith('multipart/') ? await new Response(body, { headers: { 'Content-Type': type } }).formData() : null;
    const picture = async (name: string) => Buffer.from(await (form!.get(name) as File).arrayBuffer());
    let result: unknown = true;
    if (method === 'getMe') result = { username: 'widgets_bot' };
    else if (method === 'getWebhookInfo') result = { url: hook };
    else if (method === 'setWebhook') hook = JSON.parse(String(body)).url;
    else if (method === 'sendPhoto') got.push({ chat: Number(form!.get('chat_id')), words: String(form!.get('caption')), pictures: [await picture('photo')] });
    else if (method === 'sendMediaGroup') {
      const media: { media: string; caption?: string }[] = JSON.parse(String(form!.get('media')));
      got.push({ chat: Number(form!.get('chat_id')), words: media[0].caption ?? '', pictures: await Promise.all(media.map((one) => picture(one.media.replace('attach://', '')))) });
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  }).listen(port, '127.0.0.1').unref();
  await once(server, 'listening');
  const open = async (link: string, chat: { id: number; title?: string; first_name?: string }): Promise<string> => {
    const { searchParams } = new URL(link), type = chat.id > 0 ? 'private' : 'supergroup';
    const answer = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ update_id: 1, message: { text: `/start ${searchParams.get('start') ?? searchParams.get('startgroup')}`, chat: { ...chat, type } } }) });
    return (await answer.json()).text;
  };
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got, open };
}
