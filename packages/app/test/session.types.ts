// What a deployment's session must give the app, held by the compiler: `pnpm typecheck` checks this
// file, and a directive below that nothing needs fails it as unused (TS2578). Every deployment says
// how a person signs in again, so one that leaves it out does not compile, and a stale sign-in the
// server refuses always has a way in.
import type { Session } from "../src/index.ts";

// @ts-expect-error A session says how a person signs in again.
const unsaid: Session = { useSignedIn: () => null, SignIn: () => null };

// @ts-expect-error Nor may it leave it to be read as missing.
const undefinedWayIn: Session = { ...unsaid, reauthenticate: undefined };

/** A session with each kind of way in: one that leaves the page, and one that signs in in place. */
const said: ReadonlyArray<Session> = [
	{
		...unsaid,
		reauthenticate: (next) =>
			window.location.assign(`/reauthenticate?next=${encodeURIComponent(next)}`),
	},
	{ ...unsaid, reauthenticate: async () => {} },
];

void [undefinedWayIn, said];
