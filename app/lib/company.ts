import type { Glance, Widget } from "./bento";
import { text } from "./core";
import type { Mac } from "./mac";

export type Shown = { title: string; html: string } | { title: string; html: null };

// What a session shows, whole, as one HTML file that the Mac bakes with its own policy (backend/coconut/page_index.py).
// The service names it a page with a key. A tile whose file is gone never breaks: it says why (AGENTS.md, "Design
// rules").
export const readDisplay = async (mac: Mac, key: string): Promise<Shown> => {
  const { documents = [] } = await mac.json<{ documents?: { id: string; key?: string; title: string }[] }>(
    "/v1/documents",
  );
  const page = documents.find((document) => document.key === key);
  if (!page) return { title: "", html: null };
  return { title: page.title, html: await mac.page(`/v1/documents/${encodeURIComponent(page.id)}/page`) };
};

export type CompanyOfMember = { room: string; name: string; member: string; agents: { id: string; name: string }[] };

export const readCompany = async (mac: Mac): Promise<CompanyOfMember | null> => {
  const { rooms = [] } = await mac.json<{
    rooms?: {
      room: string;
      name: string;
      state: string;
      member_name?: string;
      bots?: { id: string; name: string }[];
    }[];
  }>("/v1/team/rooms");
  const company = rooms.find((room) => room.state === "active");
  if (!company) return null;
  return {
    room: company.room,
    name: company.name,
    member: company.member_name ?? "",
    agents: (company.bots ?? []).map(({ id, name }) => ({ id, name })),
  };
};

// The widgets of this member: the one read of the bento.
export const readGlance = (mac: Mac, room: string): Promise<Glance> =>
  mac.json<Glance>(`/v1/team/rooms/${encodeURIComponent(room)}/widgets`);

// A question for an agent of the company. It starts a session, and the Mac answers at once with that session as a
// widget in the state `working` (backend/coconut/bento.py). No chat opens: the session is a tile of the bento.
export const ask = async (mac: Mac, room: string, agent: string, question: string): Promise<Widget> => {
  const reply = await mac.request("POST", `/v1/team/rooms/${encodeURIComponent(room)}/widgets`, {
    text: question,
    agent,
  });
  const body = JSON.parse(text(reply.body)) as { widget?: Widget; error?: string };
  if (reply.status !== 200 || !body.widget) {
    throw new Error(body.error || `Your Mac answered with an error (${reply.status}).`);
  }
  return body.widget;
};
