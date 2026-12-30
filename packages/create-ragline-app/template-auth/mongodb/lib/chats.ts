import type { Conversation } from "@/components/chatData";
import { getDb } from "./db";

/** The most chats listed per user, most recent first. */
const MAX_CHATS = 50;

interface ChatDoc extends Omit<Conversation, "id"> {
  _id: string;
  userId: string;
  chatId: string;
}

const cache = globalThis as typeof globalThis & { __chatsIndex?: Promise<unknown> };

function collection() {
  const chats = getDb().collection<ChatDoc>("app_chats");
  cache.__chatsIndex ??= chats
    .createIndex({ userId: 1, updatedAt: -1 })
    .catch((err: unknown) => {
      cache.__chatsIndex = undefined;
      throw err;
    });
  return cache.__chatsIndex.then(() => chats);
}

/** One user's chats, most recent first. */
export async function listChats(userId: string): Promise<Conversation[]> {
  const docs = await (
    await collection()
  )
    .find({ userId })
    .sort({ updatedAt: -1 })
    .limit(MAX_CHATS)
    .toArray();
  return docs.map(({ chatId, title, createdAt, updatedAt, messages }) => ({
    id: chatId,
    title,
    createdAt,
    updatedAt,
    messages,
  }));
}

/** Creates or replaces one of a user's chats. */
export async function saveChat(userId: string, chat: Conversation): Promise<void> {
  const { id, ...rest } = chat;
  await (
    await collection()
  ).replaceOne(
    { _id: `${userId}/${id}` },
    { ...rest, userId, chatId: id },
    { upsert: true },
  );
}

/** Deletes one of a user's chats. Does nothing if it doesn't exist. */
export async function deleteChat(userId: string, id: string): Promise<void> {
  await (await collection()).deleteOne({ _id: `${userId}/${id}` });
}
