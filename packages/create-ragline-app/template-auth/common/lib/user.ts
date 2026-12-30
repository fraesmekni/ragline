import { headers } from "next/headers";
import { authReady, getAuth } from "./auth";
import { UserError } from "./errors";

/** A signed-in user. */
export interface AppUser {
  id: string;
  name: string;
  email: string;
}

/** This app has login: each user has their own documents and chats. */
export const authEnabled = true;

/** The signed-in user, or null when no one is signed in. */
export async function sessionUser(): Promise<AppUser | null> {
  await authReady();
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email } = session.user;
  return { id, name, email };
}

/** The signed-in user. Fails with a 401 error when no one is signed in. */
export async function currentUser(): Promise<AppUser> {
  const user = await sessionUser();
  if (!user) throw new UserError("You're signed out. Sign in again.", 401);
  return user;
}
