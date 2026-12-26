"use client";

import { useActionState, useEffect, useState } from "react";
import { signIn } from "./actions";

export default function LoginPage() {
  const [error, formAction, pending] = useActionState(signIn, null);
  const [next, setNext] = useState("");
  useEffect(() => setNext(new URLSearchParams(location.search).get("next") ?? ""), []);
  return (
    <main>
      <h1>כניסה</h1>
      <form action={formAction}>
        <input type="hidden" name="next" value={next} />
        <p>
          <label>
            אימייל <input name="email" type="email" autoComplete="email" required />
          </label>
        </p>
        <p>
          <label>
            סיסמה <input name="password" type="password" autoComplete="current-password" required />
          </label>
        </p>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          כניסה
        </button>
      </form>
    </main>
  );
}
