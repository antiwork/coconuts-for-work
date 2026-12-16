import { fireEvent, render, screen } from "@testing-library/react-native";
import { AskField } from "@/components/ask-field";
import { TileView, type Opened } from "@/components/tile";
import { tilesOf, type Sending } from "@/lib/bento";
import { glance } from "./glance";

const NOW = Date.parse("2026-12-16T10:00:00Z");

const draw = async (sending: Sending[] = []) => {
  const opened: Opened[] = [];
  const again = jest.fn();
  await render(
    <>
      {tilesOf(glance(), sending).map((tile, index) => (
        <TileView key={tile.id} tile={tile} index={index} now={NOW} open={(one) => opened.push(one)} again={again} />
      ))}
    </>,
  );
  return { opened, again };
};

describe("the tiles", () => {
  it("show the sessions, and a row opens its session", async () => {
    const { opened } = await draw();
    expect(screen.getByText(/working now/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Refund for order 1042"));
    expect(opened).toEqual([{ kind: "session", id: "t-acme-juno:t7", title: "Refund for order 1042" }]);
  });

  it("show the top priority issue, which opens on GitHub", async () => {
    const { opened } = await draw();
    expect(screen.getByText("acme/app#12")).toBeTruthy();
    await fireEvent.press(screen.getByText("Checkout fails for cards from Canada"));
    expect(opened).toEqual([{ kind: "link", url: "https://github.com/acme/app/issues/12" }]);
  });

  it("draw a display from its board: the label, the number, the change, the list and how old it is", async () => {
    const { opened } = await draw();
    expect(screen.getByText("Sales today")).toBeTruthy();
    expect(screen.getByText("$1,284")).toBeTruthy();
    expect(screen.getByText("▲ 12%")).toBeTruthy();
    expect(screen.getByText("12 min ago · Juno")).toBeTruthy();
    expect(screen.getByText("Where is my download?")).toBeTruthy();
    expect(screen.getByText("Stale · 2 h ago · Juno")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("tile-page:finance"));
    expect(opened).toEqual([{ kind: "session", id: "page:finance", title: "Finance", display: "finance" }]);
  });

  it("show a question at once as a tile that works, and a question that was not sent is sent again", async () => {
    const base = { question: "What is new?", at: NOW, agent: "Juno" };
    const { opened, again } = await draw([
      { ...base, id: "sending:1", error: "" },
      { ...base, id: "sending:2", error: "Your Mac did not answer." },
    ]);
    expect(screen.getAllByText("What is new?")).toHaveLength(2);
    await fireEvent.press(screen.getByTestId("tile-sending:2"));
    expect(again).toHaveBeenCalledWith("sending:2");
    expect(opened).toEqual([]);
  });

  it("show a session that a member asked for: working, then its answer with who asked and what it cost", async () => {
    const { opened } = await draw();
    expect(screen.getByText("How many sales came in today?")).toBeTruthy();
    expect(screen.getByText("Working")).toBeTruthy();
    expect(screen.getByText("7 orders")).toBeTruthy();
    expect(screen.getByText("30 min ago · Ben · $0.04")).toBeTruthy();
    expect(screen.getByText("The agent did not answer. Write in the chat of this session to ask again.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("tile-ask:c2"));
    expect(opened).toEqual([
      {
        kind: "session",
        id: "ask:c2",
        title: "Refunds this week",
        display: "widget-c2",
        question: "Refunds this week",
      },
    ]);
  });
});

describe("the Ask field", () => {
  it("names the agent, sends the question without the blanks around it, and is empty again", async () => {
    const ask = jest.fn();
    await render(<AskField agent="Juno" ask={ask} />);
    const field = screen.getByPlaceholderText("Ask Juno");
    await fireEvent.press(screen.getByTestId("ask-send"));
    expect(ask).not.toHaveBeenCalled();
    await fireEvent.changeText(field, "  How many sales came in today? ");
    await fireEvent.press(screen.getByTestId("ask-send"));
    expect(ask).toHaveBeenCalledWith("How many sales came in today?");
    expect(screen.getByPlaceholderText("Ask Juno").props.value).toBe("");
  });
});
