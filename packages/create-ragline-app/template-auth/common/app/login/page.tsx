import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/LoginForm";
import { providers } from "@/lib/auth-options";
import { brand } from "@/lib/brand";
import { missingEnv } from "@/lib/server";
import { sessionUser } from "@/lib/user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Sign in · ${brand.name}` };

export default async function LoginPage() {
  // Until the keys are set, the app's setup screen explains what is missing.
  if (missingEnv().length > 0) redirect("/");
  if (await sessionUser().catch(() => null)) redirect("/");
  return <LoginForm providers={providers} />;
}
