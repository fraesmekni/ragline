"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Icon } from "./icons";

/** The signed-in user and a sign-out button, at the bottom of the sidebar. */
export function Account() {
  const { data } = authClient.useSession();
  const [leaving, setLeaving] = useState(false);
  const user = data?.user;
  if (!user) return null;

  const label = user.name?.trim() || user.email;
  const signOut = async () => {
    setLeaving(true);
    await authClient.signOut().catch(() => undefined);
    window.location.assign("/login");
  };

  return (
    <div className="account">
      <span className="avatar" aria-hidden="true">
        {label.trim().charAt(0).toUpperCase() || "?"}
      </span>
      <div className="account-body">
        <div className="account-name" title={label}>
          {label}
        </div>
        {label !== user.email ? (
          <div className="account-email" title={user.email}>
            {user.email}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="icon-btn small"
        onClick={signOut}
        disabled={leaving}
        title="Sign out"
        aria-label="Sign out"
      >
        <Icon name="logout" />
      </button>
    </div>
  );
}
