import { auth } from "@clerk/nextjs/server";

/**
 * The signed-in user, or null.
 *
 * The app's other helpers fall back to `DEFAULT_USER_ID` so a local editor works without signing
 * in; anything that spends a provider key asks Clerk directly instead, and this one never looks at
 * that variable.
 */
export function userIdFromSession(
	session: { userId?: string | null } | null | undefined,
): string | null {
	return session?.userId ?? null;
}

export async function currentUserId(): Promise<string | null> {
	return userIdFromSession(await auth());
}
