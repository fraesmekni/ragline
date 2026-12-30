import type { Conversation } from "@/components/chatData";
import { getPool } from "./db";

/** The most chats listed per user, most recent first. */
const MAX_CHATS = 50;

const cache = globalThis as typeof globalThis & { __chatsTable?: Promise<unknown> };

/** Creates the chats table on first use. */
function ready() {
  cache.__chatsTable ??= getPool()
    .query(
      `CREATE TABLE IF NOT EXISTS app_chats (
         user_id text NOT NULL,
         id text NOT NULL,
         title text NOT NULL,
         created_at bigint NOT NULL,
         updated_at bigint NOT NULL,
         messages jsonb NOT NULL,
         PRIMARY KEY (user_id, id)
       );
       CREATE INDEX IF NOT EXISTS app_chats_recent ON app_chats (user_id, updated_at DESC);`,
    )
    .catch((err: unknown) => {
      cache.__chatsTable = undefined;
      throw err;
    });
  return cache.__chatsTable;
}

/** One user's chats, most recent first. */
export async function listChats(userId: string): Promise<Conversation[]> {
  await ready();
  const { rows } = await getPool().query<{
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
    messages: Conversation["messages"];
  }>(
    `SELECT id, title, created_at, updated_at, messages FROM app_chats
     WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2`,
    [userId, MAX_CHATS],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    messages: r.messages,
  }));
}

/** Creates or replaces one of a user's chats. */
export async function saveChat(userId: string, chat: Conversation): Promise<void> {
  await ready();
  await getPool().query(
    `INSERT INTO app_chats (user_id, id, title, created_at, updated_at, messages)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, id) DO UPDATE SET
       title = EXCLUDED.title, updated_at = EXCLUDED.updated_at, messages = EXCLUDED.messages`,
    [
      userId,
      chat.id,
      chat.title,
      chat.createdAt,
      chat.updatedAt,
      JSON.stringify(chat.messages),
    ],
  );
}

/** Deletes one of a user's chats. Does nothing if it doesn't exist. */
export async function deleteChat(userId: string, id: string): Promise<void> {
  await ready();
  await getPool().query("DELETE FROM app_chats WHERE user_id = $1 AND id = $2", [
    userId,
    id,
  ]);
}
