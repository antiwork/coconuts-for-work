import { add, putOrder, remove, resize, type Size } from './data';
import { type Mac } from './mac';

interface Tool { name: string; description: string; inputSchema: { required: string[]; properties: Record<string, { type?: string }> } }
declare const MCP: { hello: { protocolVersion: string }; tools: Tool[] };

export const hello = MCP.hello;

async function company(mac: Mac) {
  const { rooms } = await mac.get<{ rooms: { room: string; member: string; member_name: string }[] }>('/v1/team/rooms');
  if (!rooms[0]) throw new Error('This device is no longer paired.');
  return rooms[0];
}

export async function tools(mac: Mac) {
  const { member_name } = await company(mac);
  return MCP.tools.map((item) => ({ ...item, description: `For ${member_name}. ${item.description}` }));
}

export const known = (name: unknown) => MCP.tools.some((item) => item.name === name);

export async function call(mac: Mac, name: string, args: Record<string, unknown>) {
  const spec = MCP.tools.find((item) => item.name === name)?.inputSchema;
  if (!spec || !args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).some((key) => !Object.hasOwn(spec.properties, key)
        || (spec.properties[key].type === 'string' && typeof args[key] !== 'string'))
      || spec.required.some((key) => !Object.hasOwn(args, key))) throw new Error('The arguments do not fit this tool.');
  switch (name) {
    case 'save_widget': return mac.send('POST', '/v1/sessions/display', args);
    case 'bento': return mac.get('/v1/bento' + (args.member ? `?member=${encodeURIComponent(String(args.member))}` : ''));
    case 'add_widget': return add(mac, String(args.key));
    case 'remove_widget': return remove(mac, String(args.key));
    case 'resize_widget': return resize(mac, String(args.key), args.size as Size);
    case 'order': return putOrder(mac, args.order as string[]);
    case 'spend': {
      const { room } = await company(mac);
      return mac.get(`/v1/team/rooms/${encodeURIComponent(room)}/spend?range=${encodeURIComponent(String(args.range ?? 'week'))}`);
    }
    default: throw new Error('No such tool.');
  }
}
