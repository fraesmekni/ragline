import {
  type ChatStore,
  type Conversation,
  lastActive,
  rememberActive,
  settle,
  trimmed,
} from "./chatData";

/** Signed out, e.g. the session expired: go back to the login page. */
function checkSignedIn(res: Response): Response {
  if (res.status === 401) window.location.assign("/login");
  return res;
}

async function failure(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(body.error ?? `The server answered ${res.status}.`);
}

/** Keeps chats in the database, so they follow the user to every device. */
export const chatStore: ChatStore = {
  async load() {
    const res = checkSignedIn(await fetch("/api/chats", { cache: "no-store" }));
    if (!res.ok) throw await failure(res);
    const { chats } = (await res.json()) as { chats: Conversation[] };
    const settled = chats.map((c) => ({ ...c, messages: settle(c.messages) }));
    return { chats: settled, activeId: lastActive(settled) };
  },

  async save(_all, changed, deleted) {
    const requests = [
      ...changed.map((chat) =>
        fetch(`/api/chats/${encodeURIComponent(chat.id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(trimmed(chat)),
        }),
      ),
      ...deleted.map((id) =>
        fetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" }),
      ),
    ];
    for (const res of await Promise.all(requests)) {
      if (!checkSignedIn(res).ok) throw await failure(res);
    }
  },

  setActive: rememberActive,
};
