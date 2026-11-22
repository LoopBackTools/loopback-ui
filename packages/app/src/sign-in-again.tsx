import { Dialog, DialogRoot, DialogTitle } from "@cloudflare/kumo";
import { ApiError } from "@loopbacktools/client";
import type { CODES } from "@loopbacktools/client";
import { Effect, Option } from "effect";
import { createContext, use, useCallback, useState } from "react";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { Action } from "./controls.tsx";
import { safeNext } from "./paths.ts";
import type { Session } from "./ports.ts";

/**
 * What the server refuses a change with, as 403, when the person's sign-in isn't recent enough for
 * it: removing a group, setting who is in one, and changing who may decide an ask. A deployment's
 * own refusals of the kind use it too, as hosted's do.
 */
const REAUTHENTICATE = "auth.reauthenticate" satisfies (typeof CODES)[number];

/** Whether a change failed because the server wants a fresh sign-in before it makes it. */
const wantsSignIn = (cause: unknown): boolean =>
	cause instanceof ApiError && cause.status === 403 && cause.code === REAUTHENTICATE;

/**
 * A change run so that the server wanting a fresh sign-in asks the person to sign in again: some of
 * what the change gave back, or none where the server refused it so, and nothing changed. Any other
 * failure fails as the change did.
 */
export type SignInAgain = <A, E, R>(
	change: Effect.Effect<A, E, R>,
) => Effect.Effect<Option.Option<A>, E, R>;

/** Opens the prompt to sign in again, as the app draws it: `null` outside the app. */
const PromptContext = createContext<(() => void) | null>(null);

/**
 * How a page runs a change the server may refuse for a stale sign-in (403 `auth.reauthenticate`),
 * the app's or a deployment's, through the client's `ApiError`. On that refusal the app asks the
 * person to sign in again, by the deployment's way in (`Session.reauthenticate`), and the change
 * gives back none: the page shows no error and nothing as done, and the person makes the change
 * again once signed in. Any other refusal reaches the page as it would have.
 *
 *     const signInAgain = useSignInAgain();
 *     const exit = await Effect.runPromiseExit(signInAgain(client.removeGroup(id)));
 */
export const useSignInAgain = (): SignInAgain => {
	const prompt = use(PromptContext);

	if (prompt === null) {
		throw new Error("Only a page inside the Loopback app can ask someone to sign in again.");
	}

	return useCallback<SignInAgain>(
		(change) =>
			change.pipe(
				Effect.map(Option.some),
				Effect.catchIf(wantsSignIn, () =>
					Effect.sync(() => {
						prompt();

						return Option.none();
					}),
				),
			),
		[prompt],
	);
};

/**
 * The prompt to sign in again, over whatever is on screen, and the way pages open it
 * (`useSignInAgain`). A decision, as Loopback draws one: its title and the choice, Sign in or
 * Cancel, side by side, or one above the other on a phone. Sign in takes the person through the
 * deployment's way in and back to the path they are on, as `safeNext` keeps it, and stays pressed
 * while that runs; Cancel leaves everything as it was, and is there again once a way in fails.
 */
export function SignInAgainPrompt({
	reauthenticate,
	children,
}: {
	readonly reauthenticate: Session["reauthenticate"];
	readonly children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const { pathname, search, hash } = useLocation();
	const prompt = useCallback(() => setOpen(true), []);

	const close = (next: boolean) => {
		if (!busy) {
			setOpen(next);
		}
	};

	const signIn = async () => {
		setBusy(true);
		// Back to where they are, as the sign-in page sends someone on: a path in this app, or the inbox.
		const next = safeNext(`${pathname}${search}${hash}`);

		// A way in that throws and one that rejects end alike: the prompt stays, to be pressed again or
		// closed, as the host's way in says what went wrong itself (`Session.reauthenticate`).
		try {
			await reauthenticate(next);
			setOpen(false);
		} catch (error) {
			// oxlint-disable-next-line no-console -- the app has no log helper, and the host's error goes as is
			console.error("Signing in again failed:", error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<PromptContext value={prompt}>
			{children}
			<DialogRoot role="alertdialog" open={open} onOpenChange={close}>
				<Dialog className="surface-dock flex flex-col items-center gap-7 rounded-[20px]! p-8!">
					<DialogTitle className="text-center text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-balance text-kumo-strong">
						Sign in again to do this
					</DialogTitle>
					<div className="flex w-full flex-col items-center gap-2.5 sm:w-auto sm:flex-row sm:gap-4">
						<Action
							tone="primary"
							size="md"
							className="w-full sm:w-auto"
							loading={busy}
							onClick={() => void signIn()}
						>
							Sign in
						</Action>
						<span className="text-[15px] leading-[22px] text-kumo-subtle">or</span>
						<Action
							tone="secondary"
							size="md"
							className="w-full sm:w-auto"
							disabled={busy}
							onClick={() => close(false)}
						>
							Cancel
						</Action>
					</div>
				</Dialog>
			</DialogRoot>
		</PromptContext>
	);
}
