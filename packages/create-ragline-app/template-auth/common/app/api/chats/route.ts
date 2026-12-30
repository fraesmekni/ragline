import { listChats } from "@/lib/chats";
import { errorResponse } from "@/lib/server";
import { currentUser } from "@/lib/user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in user's chats, most recent first. */
export async function GET(): Promise<Response> {
  try {
    const user = await currentUser();
    return Response.json({ chats: await listChats(user.id) });
  } catch (err) {
    return errorResponse(err);
  }
}
