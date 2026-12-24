// The name of a company in its address, `<name>.<zone>`. The server and the app have the same rule.
const KEPT = ['www', 'app', 'api', 'admin', 'mail', 'status', 'help', 'docs', 'support', 'signin', 'login'];
export const named = (value: string) => /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(value) && !KEPT.includes(value);
