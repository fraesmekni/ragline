import {
  type ChatStore,
  type Conversation,
  lastActive,
  MAX_CHATS,
  type Message,
  newId,
  rememberActive,
  settle,
  titleFor,
  trimmed,
} from "./chatData";

/** Chats are saved in this browser only: nothing is stored on the server. */
const STORAGE_KEY = "ragline-chats";
/** The single conversation saved by earlier versions of the app. */
const OLD_KEY = "ragline-chat";

function loadConversations(): Conversation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Conversation[];
    const chats = Array.isArray(saved)
      ? saved
          .filter((c) => c && typeof c.id === "string" && Array.isArray(c.messages))
          .map((c) => ({ ...c, messages: settle(c.messages) }))
      : [];

    // Bring over the conversation saved by earlier versions.
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "[]") as Message[];
    localStorage.removeItem(OLD_KEY);
    const first = Array.isArray(old) ? old.find((m) => m.role === "user") : undefined;
    if (first) {
      const now = Date.now();
      chats.unshift({
        id: newId(),
        title: titleFor(first.content),
        createdAt: now,
        updatedAt: now,
        messages: settle(old),
      });
    }
    return chats;
  } catch {
    // A broken entry: start fresh.
    return [];
  }
}

/** Keeps chats in the browser's localStorage. */
export const chatStore: ChatStore = {
  async load() {
    const chats = loadConversations();
    return { chats, activeId: lastActive(chats) };
  },

  async save(all) {
    const kept = [...all]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CHATS)
      .map(trimmed);
    // When the browser's storage is full, keep the most recent chats.
    for (
      let keep = kept.length;
      keep >= 0;
      keep = keep === 0 ? -1 : Math.floor(keep / 2)
    ) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(kept.slice(0, keep)));
        return;
      } catch {
        // Full: try again with fewer chats.
      }
    }
  },

  setActive: rememberActive,
};
