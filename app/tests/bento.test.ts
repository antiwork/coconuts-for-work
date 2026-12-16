import {
  ageOf,
  agoOf,
  anyWorking,
  barHeights,
  columnsFor,
  costOf,
  isStale,
  sessionRows,
  sessionsLine,
  tilesOf,
  type Sending,
} from "@/lib/bento";
import { glance } from "./glance";

const NOW = Date.parse("2026-12-16T10:00:00Z");
const sending = (change: Partial<Sending> = {}): Sending => ({
  id: "sending:1",
  question: "How many sales came in today?",
  at: NOW,
  agent: "Juno",
  error: "",
  ...change,
});

describe("the tiles of the bento", () => {
  it("are the sessions of the service in its order, and the app adds none", () => {
    const tiles = tilesOf(glance());
    expect(tiles.map((tile) => tile.id)).toEqual([
      "sessions",
      "top-priority",
      "page:finance",
      "page:support",
      "ask:c1",
      "ask:c2",
      "ask:c3",
    ]);
    const finance = tiles[2];
    expect(finance.kind === "display" && finance.display.tiles[0].value).toBe("$1,284");
  });

  it("leave out a session that is not on the bento, a display without its data and a kind that the app does not know", () => {
    const ids = tilesOf(glance()).map((tile) => tile.id);
    expect(ids).not.toContain("page:hiring");
    expect(ids).not.toContain("page:gone");
    expect(ids).not.toContain("later");
  });

  it("start with a question on its way, the newest first", () => {
    const tiles = tilesOf(glance(), [sending({ id: "sending:1", at: 1 }), sending({ id: "sending:2", at: 2 })]);
    expect(tiles.slice(0, 3).map((tile) => tile.id)).toEqual(["sending:2", "sending:1", "sessions"]);
  });
});

describe("a session that a member asked for", () => {
  it("makes the grid read again soon while it works", () => {
    const answer = glance();
    expect(anyWorking(answer)).toBe(true);
    answer.widgets = answer.widgets.filter((widget) => widget.state !== "working");
    expect(anyWorking(answer)).toBe(false);
  });

  it("says what it cost, and nothing while the company does not count it", () => {
    const cost = { cost_usd: 0.04, cost_known: true, cost_estimated: false, tokens: 9000, turns: 1 };
    expect(costOf(cost)).toBe("$0.04");
    expect(costOf({ ...cost, cost_usd: 1.2, cost_estimated: true })).toBe("about $1.20");
    expect(costOf({ ...cost, cost_usd: 0.004 })).toBe("under $0.01");
    expect(costOf({ ...cost, cost_known: false })).toBe("");
    expect(costOf(null)).toBe("");
  });
});

describe("the sessions tile", () => {
  it("lists the sessions that work first, and says how many", () => {
    const { sessions } = glance();
    expect(sessionRows(sessions).map((row) => row.state)).toEqual(["working", "waiting"]);
    expect(sessionRows(sessions, 1)).toHaveLength(1);
    expect(sessionsLine(sessions)).toBe("working now");
    expect(sessionsLine({ working: 0, waiting: 2, items: [] })).toBe("waiting for an agent");
    expect(sessionsLine({ working: 0, waiting: 0, items: [] })).toBe("No agent works now");
  });
});

describe("the grid", () => {
  it("has two columns on a phone and more on a wide screen", () => {
    expect(columnsFor(393)).toBe(2);
    expect(columnsFor(360)).toBe(2);
    expect(columnsFor(768)).toBe(4);
    expect(columnsFor(1440)).toBe(6);
  });

  it("has fewer columns for large text, down to one", () => {
    expect(columnsFor(393, 1.6)).toBe(1);
    expect(columnsFor(768, 2)).toBe(2);
    expect(columnsFor(200, 3)).toBe(1);
  });

  it("draws bars from the tallest, with a floor", () => {
    expect(barHeights([0, 4, 8])).toEqual([0.08, 0.5, 1]);
    expect(barHeights([0, 0])).toEqual([0.08, 0.08]);
  });
});

describe("the age of a tile", () => {
  it("is said in seconds, minutes, hours and days", () => {
    expect(ageOf("2026-12-16T09:59:48Z", NOW)).toBe("12 s");
    expect(ageOf("2026-12-16T09:56:00Z", NOW)).toBe("4 min");
    expect(ageOf("2026-12-16T07:00:00Z", NOW)).toBe("3 h");
    expect(ageOf("2026-12-14T10:00:00Z", NOW)).toBe("2 d");
    expect(ageOf(NOW - 2000, NOW)).toBe("now");
    expect(ageOf(null, NOW)).toBe("");
    expect(ageOf("no date", NOW)).toBe("");
  });

  it("is said as a time ago, and stale after 45 minutes", () => {
    expect(agoOf("2026-12-16T09:59:48Z", NOW)).toBe("Just now");
    expect(agoOf("2026-12-16T09:48:00Z", NOW)).toBe("12 min ago");
    expect(isStale("2026-12-16T09:48:00Z", NOW)).toBe(false);
    expect(isStale("2026-12-16T09:00:00Z", NOW)).toBe(true);
  });
});
