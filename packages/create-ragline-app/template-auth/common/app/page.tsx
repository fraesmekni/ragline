import { redirect } from "next/navigation";
import { ChatApp } from "@/components/ChatApp";
import { missingEnv } from "@/lib/server";
import { sessionUser } from "@/lib/user";

export const dynamic = "force-dynamic";

export default async function Page() {
  // Until the keys are set, the app shows its setup screen instead of the login page.
  if (missingEnv().length === 0) {
    // undefined: the database can't be reached. The app then shows that error.
    const user = await sessionUser().catch(() => undefined);
    if (user === null) redirect("/login");
  }
  return <ChatApp />;
}
