import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";
import { brand } from "@/lib/brand";
import { emailEnabled } from "@/lib/email";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `New password · ${brand.name}` };

/** Where the "reset your password" email leads: ?token=... (or ?error=...). */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  if (!emailEnabled) redirect("/login");
  const { token, error } = await searchParams;
  return <ResetPasswordForm token={error ? undefined : token} />;
}
