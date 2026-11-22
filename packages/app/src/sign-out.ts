/**
 * Runs the host's sign-out and says whether it went through. A sign-out the host refuses leaves the
 * person signed in, and the host shows them why: the app says nothing of its own, and the caller
 * stays where it is.
 */
export const signedOut = async (signOut: () => void | Promise<void>): Promise<boolean> => {
	try {
		await signOut();

		return true;
	} catch {
		return false;
	}
};
