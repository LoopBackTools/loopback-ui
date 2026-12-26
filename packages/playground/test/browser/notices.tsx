import { ApiError, make } from "@loopbacktools/client";
import type { InboxState } from "@loopbacktools/client";
import { RegistryProvider } from "@effect/atom-react";
import { Effect, Stream, SubscriptionRef } from "effect";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { SignInAgainPrompt, useSignInAgain } from "../../../app/src/sign-in-again.tsx";
import { InboxProvider } from "../../../inbox/src/context.tsx";
import { Inbox } from "../../../inbox/src/inbox.tsx";
import { noAudience, READER, stamped } from "../../../inbox/test/host.tsx";
import { common } from "../../../inbox/test/kinds.ts";
import "../../src/styles.css";

/** Each thing the inbox says with a move beside it, one at a time, for their test to measure: the page's hash names it. */
const KINDS = ["update", "stopped", "signed-out", "whoami", "again", "sign-in"] as const;

const kind = KINDS.find((each) => `#${each}` === location.hash);
const box = document.querySelector("#root");

if (box === null || kind === undefined) {
	throw new Error("The page has no root, or its address names nothing to draw.");
}

const DOWN = new ApiError({ status: 500, code: "internal", message: "The store didn't answer." });

const SIGNED_OUT = new ApiError({
	status: 401,
	code: "auth.unauthorized",
	message: "Not signed in.",
});

/** Why the inbox has stopped, by the notice that says so. */
const REFUSALS = new Map([
	["stopped", DOWN],
	["signed-out", SIGNED_OUT],
]);

const refusal = REFUSALS.get(kind);

const asking = {
	...common,
	id: "q9",
	kind: "question" as const,
	status: "awaiting_human" as const,
	waiting: true,
	thread: [],
	...stamped("person-1"),
	prompt: { questions: [{ question: "Which store shall the readings go to?" }] },
};

const live: InboxState = {
	status: "live",
	open: kind === "again" ? [asking] : [],
	recent: [],
	heard: new Map(),
	paused: new Map(),
};

const inbox = Effect.runSync(
	SubscriptionRef.make<InboxState>(
		refusal === undefined ? live : { ...live, status: "stopped", refusal },
	),
);

const client = {
	...make({ baseUrl: "http://loopback.test", token: "token" }),
	...noAudience,
	inbox: SubscriptionRef.changes(inbox),
	update: Stream.make(kind === "update" ? ("available" as const) : ("none" as const)),
	recheck: Effect.void,
	whoami: kind === "whoami" ? Effect.fail(DOWN) : Effect.succeed(READER),
	ask: () => Effect.fail(DOWN),
};

const STALE = new ApiError({
	status: 403,
	code: "auth.reauthenticate",
	message: "Sign in again to do this.",
});

/** Makes a change that wants a fresh sign-in, as soon as it is drawn. */
function Changes() {
	const signInAgain = useSignInAgain();

	useEffect(() => {
		void Effect.runPromise(signInAgain(Effect.fail(STALE)));
	}, [signInAgain]);

	return null;
}

createRoot(box).render(
	<RegistryProvider>
		<InboxProvider client={client}>
			<div style={{ height: "100dvh" }}>
				<Inbox
					selected={kind === "again" ? { id: asking.id, owner: "person-1" } : null}
					onSelect={() => {}}
					hrefFor={(ask) => `/asks/${ask.id}`}
				/>
			</div>
			{kind === "sign-in" ? (
				<MemoryRouter>
					<SignInAgainPrompt reauthenticate={() => Promise.resolve()}>
						<Changes />
					</SignInAgainPrompt>
				</MemoryRouter>
			) : null}
		</InboxProvider>
	</RegistryProvider>,
);

// The thread is on screen first, then leaves what the page follows, and can't be loaded again.
if (kind === "again") {
	setTimeout(() => {
		Effect.runSync(SubscriptionRef.set(inbox, { ...live, open: [] }));
	}, 300);
}
