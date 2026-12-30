import { isChatId, toConversation } from "@/lib/chat-validation";
import { deleteChat, saveChat } from "@/lib/chats";
import { errorResponse, UserError } from "@/lib/server";
import { currentUser } from "@/lib/user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The largest chat accepted, in bytes of JSON. */
const MAX_BYTES = 2_000_000;

type Context = { params: Promise<{ id: string }> };

async function chatId(context: Context): Promise<string> {
  const { id } = await context.params;
  if (!isChatId(id)) throw new UserError("Unknown chat.", 404);
  return id;
}

/** Saves one of the signed-in user's chats, creating it if it is new. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    const user = await currentUser();
    const id = await chatId(context);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) {
      throw new UserError("This chat is too long to save.", 413);
    }
    const body = await request.text();
    if (body.length > MAX_BYTES)
      throw new UserError("This chat is too long to save.", 413);
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      throw new UserError("Send the chat as JSON.");
    }
    await saveChat(user.id, toConversation(id, data));
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Deletes one of the signed-in user's chats. */
export async function DELETE(_request: Request, context: Context): Promise<Response> {
  try {
    const user = await currentUser();
    await deleteChat(user.id, await chatId(context));
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
