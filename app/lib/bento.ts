// The bento: the one screen of a paired phone (docs/expo.md, "The bento"). It is the list of the widgets of the
// member, as `GET /v1/team/rooms/<company>/widgets` gives it (backend/coconut/widgets.py): the sessions of the agents,
// the top priority, then each session on the bento of the member, in the order of the member: the starting set that
// the company gave, as the member changed it (backend/coconut/bento.py). The app adds no widget and drops none. A
// question in the Ask field is one more session at once.

export type SessionRow = {
  kind: "direct" | "group";
  private: boolean;
  state: "working" | "waiting";
  since: string;
  agent?: string;
  title?: string;
  chat?: string;
  thread?: string;
};
export type Sessions = { working: number; waiting: number; items: SessionRow[] };

export type TopPriority = {
  state: "ok" | "none" | "signed_out" | "unread";
  as_of: string | null;
  repository?: string;
  number?: number;
  title?: string;
  url?: string;
  key?: string;
};

// One tile of a board, cut by the service to what a widget shows (skills/coconut/references/board-page.md).
export type BoardTile = {
  id: string;
  kind: "hero" | "stat" | "list";
  label: string;
  aside?: string;
  value?: string;
  unit?: string;
  note?: string;
  tone?: "good" | "bad" | "calm" | "alt" | "warm";
  note_tone?: "good" | "bad";
  delta?: { text: string; up: boolean; rise: boolean; label: string };
  bars?: number[];
  count?: number;
  rows?: { title: string; detail: string; urgent: boolean }[];
  empty?: string;
};

export type Display = {
  key: string;
  title: string;
  updated_at: string;
  pinned: boolean;
  agent: string;
  chat: string;
  accent: "" | "green" | "blue" | "violet";
  tiles: BoardTile[];
};

export type Open =
  | { kind: "chat"; chat: string; page?: string; thread?: string }
  | { kind: "none" }
  | { kind: "issue"; key: string; url: string }
  | { kind: "page"; page: string }
  | { kind: "chats" }
  | { kind: "issues" };

export type Widget = {
  id: string;
  kind: "sessions" | "top_priority" | "display" | "asked";
  title: string;
  size: "small" | "medium" | "large";
  as_of: string | null;
  // False for a session of the company that is not on the bento of the member, which the member can add.
  layout?: boolean;
  // The company gives this session to each bento: a member moves it and does not remove it.
  pinned?: boolean;
  page?: string | null;
  picture?: boolean;
  open: Open;
  // A session that a member started with a question (backend/coconut/bento.py).
  state?: "working" | "ready" | "failed";
  reason?: string;
  line?: string;
  asked_at?: string;
  by?: { member: string; name: string };
  display?: { accent: Display["accent"]; tiles: BoardTile[] } | null;
  cost?: { cost_usd: number; cost_known: boolean; cost_estimated: boolean; tokens: number; turns: number } | null;
};

export type Glance = {
  room: string;
  name: string;
  member: string;
  member_name: string;
  as_of: string;
  layout: { id: string; name: string; by?: string };
  widgets: Widget[];
  sessions: Sessions;
  top_priority: TopPriority;
  displays: Display[];
};

// A question on its way to the Mac: a tile at once, with the question as its title, until the Mac answers with the
// session (a moment), or says why not.
export type Sending = { id: string; question: string; at: number; agent: string; error: string };

export type Tile =
  | { kind: "sending"; id: string; sending: Sending }
  | { kind: "asked"; id: string; widget: Widget; mine: boolean }
  | { kind: "sessions"; id: string; widget: Widget; sessions: Sessions }
  | { kind: "top_priority"; id: string; widget: Widget; top: TopPriority }
  | { kind: "display"; id: string; widget: Widget; display: Display };

// The tiles of the grid, in their order: a question on its way first (the newest first), then the sessions on the
// bento of the member as the service orders them. A session of the company that is not on the bento, a widget of a
// kind that this app does not know yet, and a display without its data are left out and never break the grid.
export const tilesOf = (glance: Glance, sending: Sending[] = []): Tile[] => {
  const tiles: Tile[] = [...sending]
    .sort((a, b) => b.at - a.at)
    .map((one) => ({ kind: "sending", id: one.id, sending: one }));
  for (const widget of glance.widgets) {
    if (widget.layout === false) continue;
    if (widget.kind === "sessions") tiles.push({ kind: "sessions", id: widget.id, widget, sessions: glance.sessions });
    else if (widget.kind === "top_priority") {
      tiles.push({ kind: "top_priority", id: widget.id, widget, top: glance.top_priority });
    } else if (widget.kind === "asked") {
      tiles.push({ kind: "asked", id: widget.id, widget, mine: !widget.by || widget.by.member === glance.member });
    } else if (widget.kind === "display") {
      const display = glance.displays.find((one) => one.key === widget.page);
      if (display) tiles.push({ kind: "display", id: widget.id, widget, display });
    }
  }
  return tiles;
};

// A session works: the grid then reads the bento again each few seconds, so the answer comes by itself.
export const anyWorking = (glance: Glance) =>
  glance.widgets.some((widget) => widget.kind === "asked" && widget.state === "working");

// "$0.04", "about $1.20", "under $0.01": what a session cost, and nothing while the company does not count it.
export const costOf = (cost: Widget["cost"]): string => {
  if (!cost || !cost.cost_known) return "";
  if (cost.cost_usd > 0 && cost.cost_usd < 0.01) return "under $0.01";
  return `${cost.cost_estimated ? "about " : ""}$${cost.cost_usd.toFixed(2)}`;
};

// The sessions that a tile lists, the ones that work first, then the newest: `most` rows at most.
export const sessionRows = (sessions: Sessions, most = 3): SessionRow[] =>
  [...sessions.items]
    .sort((a, b) => Number(b.state === "working") - Number(a.state === "working") || b.since.localeCompare(a.since))
    .slice(0, most);

export const sessionsLine = (sessions: Sessions): string =>
  sessions.working > 0 ? "working now" : sessions.waiting > 0 ? "waiting for an agent" : "No agent works now";

// What a display shows first: its first tile, as the board orders them.
export const leadOf = (display: Display): BoardTile | null => display.tiles[0] ?? null;

// The heights of the bars of a tile, from 0 to 1, with a floor so that a bar of zero still shows.
export const barHeights = (bars: number[]): number[] => {
  const top = Math.max(...bars, 0);
  return bars.map((bar) => (top <= 0 ? 0.08 : Math.max(Math.max(bar, 0) / top, 0.08)));
};

// Two columns on a phone, more on a wide screen: a column is at least 168 points, and at most six fit. Large text
// needs wider columns, down to one.
export const columnsFor = (width: number, fontScale = 1) => {
  const least = 168 * Math.min(Math.max(fontScale, 1), 2);
  return Math.min(Math.max(Math.floor((width - 16) / least), 1), 6);
};

// "now", "12 s", "4 min", "3 h", "2 d": how long ago, as the tiles say it.
export const ageOf = (at: string | number | null | undefined, now: number): string => {
  const then = typeof at === "number" ? at : at ? Date.parse(at) : NaN;
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(Math.floor((now - then) / 1000), 0);
  if (seconds < 5) return "now";
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86400)} d`;
};

export const agoOf = (at: string | number | null | undefined, now: number): string => {
  const age = ageOf(at, now);
  return age === "" ? "" : age === "now" || age.endsWith(" s") ? "Just now" : `${age} ago`;
};

// A widget shows how old it is, and after 45 minutes without a new answer it says that it is stale.
export const STALE = 45 * 60 * 1000;
export const isStale = (asOf: string, now: number) => now - Date.parse(asOf) > STALE;
