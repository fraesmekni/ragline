/** A signed-in user. */
export interface AppUser {
  id: string;
  name: string;
  email: string;
}

/** This app has no login: everyone shares one knowledge base. */
export const authEnabled = false;

/** The signed-in user, or null in an app without login. */
export async function currentUser(): Promise<AppUser | null> {
  return null;
}
