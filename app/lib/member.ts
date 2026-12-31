import { add, putOrder, remove, resize, type Size } from './data';
import { inviteLink, Unpaired, type Mac } from './mac';
import { text } from './tunnel';

interface Tool { name: string; description: string; inputSchema: { required: string[]; properties: Record<string, { type?: string }> } }
interface Spec { hello: { protocolVersion: string; serverInfo: object; capabilities: object; instructions: string }; tools: Tool[] }
declare const MCP: { versions: string[]; mac: Spec; hosted: Spec };

const spec = (mac: Mac) => mac.hosted ? MCP.hosted : MCP.mac;

async function tools(mac: Mac) {
  // `chats`: the server has a bot, so a chat can get pictures. `personal`: the company of one person, so their agent need not ask who may see a widget.
  const { member_name, chats, personal } = await mac.member(), who = `For ${member_name}${personal ? ', in a company that nobody else can join or see' : ''}. `;
  return spec(mac).tools.filter(({ name }) => chats || name !== 'send_widgets').map((item) => ({ ...item, description: who + item.description }));
}

export async function call(mac: Mac, name: string, args: Record<string, unknown>) {
  const shape = spec(mac).tools.find((item) => item.name === name)?.inputSchema;
  if (!shape || !args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).some((key) => !Object.hasOwn(shape.properties, key)
        || (shape.properties[key].type === 'string' && typeof args[key] !== 'string'))
      || shape.required.some((key) => !Object.hasOwn(args, key))) throw new Error('The arguments do not fit this tool.');
  switch (name) {
    case 'save_widget': return mac.send('POST', '/v1/sessions/display', args);
    case 'set_data': return mac.send('POST', '/v1/sessions/set_data', args);
    case 'webhook': return mac.send('POST', '/v1/sessions/webhook', args);
    case 'connect_source': return mac.send('POST', '/v1/sessions/connect_source', args);
    case 'send_widgets': return mac.send('POST', '/v1/sessions/send_widgets', args);
    case 'record_usage': return mac.send('POST', '/v1/usage', args);
    case 'company_settings': case 'set_company_settings': {
      const path = `/v1/team/rooms/${encodeURIComponent((await mac.member()).room)}/settings`;
      return Object.keys(args).length ? mac.send('PUT', path, args) : mac.get(path);
    }
    case 'next_question': return mac.send('POST', '/v1/sessions/next', args);
    case 'answer': return mac.send('POST', '/v1/sessions/answer', args);
    case 'bento': return mac.get('/v1/bento' + (args.member ? `?member=${encodeURIComponent(String(args.member))}` : ''));
    case 'add_widget': return add(mac, String(args.key));
    case 'remove_widget': return remove(mac, String(args.key));
    case 'resize_widget': return resize(mac, String(args.key), args.size as Size);
    case 'order': return putOrder(mac, args.order as string[]);
    case 'people': return mac.get('/v1/people');
    case 'invite': {
      const made = await mac.send<{ phone: string; link: string; expires: number }>('POST', '/v1/device/invite', { phone: true });
      return { url: inviteLink(made, true), expires: made.expires };
    }
    case 'remove_access': {
      return mac.send('DELETE', `/v1/devices/${encodeURIComponent(String(args.device))}`, {});
    }
    case 'spend': {
      const { room } = await mac.member();
      const params = new URLSearchParams({ range: String(args.range ?? 'week') });
      if (args.tz !== undefined) params.set('tz', String(args.tz));
      return mac.get(`/v1/team/rooms/${encodeURIComponent(room)}/spend?${params}`);
    }
    default: throw new Error('No such tool.');
  }
}

const supported = MCP.versions;
const [current, ...legacy] = supported;
const protocol = 'io.modelcontextprotocol/protocolVersion';
const capabilities = 'io.modelcontextprotocol/clientCapabilities';
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function headerName(value: string | null) {
  if (!value?.startsWith('=?base64?') || !value.endsWith('?=')) return value;
  try {
    return text(Uint8Array.from(atob(value.slice(9, -2)), (c) => c.charCodeAt(0)));
  } catch { return undefined; }
}

export async function respond(mac: Mac, request: unknown, headers?: Headers) {
  const { id, method, params = {} } = record(request) ? request : {}, { hello, tools: offered } = spec(mac);
  const valid = typeof id === 'string' || Number.isSafeInteger(id);
  const reply = { jsonrpc: '2.0', ...(valid && { id }) };
  const fail = (code: number, message: string, status = 400, data?: object) =>
    ({ status, body: { ...reply, error: { code, message, data } } });
  if (!record(request) || request.jsonrpc !== '2.0' || typeof method !== 'string' || (!valid && id !== undefined)
    || 'result' in request || 'error' in request) return fail(-32600, 'Invalid request');
  if (!record(params)) return fail(-32602, 'Invalid params');
  const meta = record(params._meta) ? params._meta : {};
  const header = headers?.get('MCP-Protocol-Version');
  const version = meta[protocol] ?? header;
  const modern = version === current || method === 'server/discover';
  if (headers && ((header && meta[protocol] && header !== meta[protocol]) || (modern && !header)))
    return fail(-32020, 'MCP-Protocol-Version mismatch');
  if (version != null && (typeof version !== 'string' || !supported.includes(version)))
    return fail(-32022, 'Unsupported protocol version', 400, { requested: version, supported });
  if (modern) {
    if (meta[protocol] !== current || !record(meta[capabilities])) return fail(-32602, 'Missing MCP request metadata');
    const name = method === 'resources/read' ? params.uri : ['tools/call', 'prompts/get'].includes(method) ? params.name : null;
    if (headers && (headers.get('Mcp-Method') !== method || headerName(headers.get('Mcp-Name')) !== name))
      return fail(-32020, 'MCP header mismatch');
  }
  if (!valid) return method.startsWith('notifications/') ? { status: 202, body: null } : fail(-32600, 'Request ID required');
  const ok = (result: object) => ({ status: 200, body: { ...reply, result: modern
    ? { resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': hello.serverInfo }, ...result } : result } });
  if (!modern && method === 'initialize') return ok({ ...hello, protocolVersion:
    typeof params.protocolVersion === 'string' && legacy.includes(params.protocolVersion) ? params.protocolVersion : hello.protocolVersion });
  if (method === 'server/discover') return ok({ supportedVersions: supported, capabilities: hello.capabilities, instructions: hello.instructions });
  if (!modern && method === 'ping') return ok({});
  try {
    if (method === 'tools/list') return ok({ tools: await tools(mac) });
    if (method !== 'tools/call') return fail(-32601, 'No such method.', modern ? 404 : 200);
    if (!offered.some((item) => item.name === params.name) || (params.arguments !== undefined && !record(params.arguments))) return fail(-32602, 'No such tool or invalid arguments.', modern ? 400 : 200);
    const data = await call(mac, String(params.name), params.arguments ?? {});
    return ok({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
  } catch (error) {
    if (headers && error instanceof Unpaired) throw error;
    const message = error instanceof Error ? error.message : 'Could not reach the company.';
    return method === 'tools/list' ? fail(-32603, message, 200) : ok({ content: [{ type: 'text', text: message }], isError: true });
  }
}
