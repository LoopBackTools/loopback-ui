import { AskList } from "../src/list.tsx";
import { useTheirsOpen } from "../src/hooks.ts";
import { RegistryProvider } from "@effect/atom-react";
import { writableAudience } from "../src/share.tsx";
import { make, permissionsOf, UNSHARED } from "@loopbacktools/client";
import type { Audience, InboxState, LoopbackApi, Whoami } from "@loopbacktools/client";
import { Effect } from "effect";
import type { Stream } from "effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { InboxProvider, NavigationContext } from "../src/context.tsx";
import type { InboxNavigation, SignInAgain } from "../src/context.tsx";
import { onceDrawn } from "../src/glass.ts";
import { MOVED_MS } from "../src/presses.ts";
import { fakeRooms } from "./fake-room.ts";

/**
 * What a test's own client answers of the lists' further pages and of groups and sharing: no page
 * more to load for either list, a workspace with no groups and no one listed, which the Share control
 * reads, and none of the calls that change groups or sharing, or that read or change the person's
 * settings, which these tests never make.
 */
export const noAudience: Pick<
	LoopbackApi,
	| "more"
	| "groups"
	| "createGroup"
	| "renameGroup"
	| "removeGroup"
	| "setMembers"
	| "people"
	| "setAudience"
	| "settings"
	| "changeSettings"
> = {
	more: () => Effect.void,
	groups: Effect.succeed({ groups: [] }),
	createGroup: () => Effect.die("unused"),
	renameGroup: () => Effect.die("unused"),
	removeGroup: () => Effect.die("unused"),
	setMembers: () => Effect.die("unused"),
	people: Effect.succeed({ people: [] }),
	setAudience: () => Effect.die("unused"),
	settings: Effect.die("unused"),
	changeSettings: () => Effect.die("unused"),
};

/**
 * What a server stamps on an ask in `owner`'s store as `reader` reads it, its owner unless named:
 * raised by the owner's agent, shared as `audience` says, with no one unless it says, and what the
 * reader may do with it. The inbox holds only asks shared with its reader, so whoever isn't the owner
 * is taken to be among those it is shared with. `hook` is whether a hook raised it, a permission
 * prompt or a plan, which only its owner may answer or ask back on.
 *
 * A server up to 0.14.3 let a sharee ask back, and answer where the audience said so (`canDecide`). A
 * later one lets them see it and no more, as `hook` does here. The page draws what `permissions` say,
 * whichever server says it, so its tests hold both.
 */
export const stamped = (
	owner: string,
	audience: Audience = UNSHARED,
	reader: string = owner,
	hook = false,
) => ({
	raisedBy: { id: owner },
	audience,
	permissions:
		reader === owner
			? permissionsOf(
					{ owner, hook, audience: writableAudience(audience) },
					{ id: reader, groups: [] },
				)
			: {
					see: true,
					askBack: !hook,
					decide: audience.canDecide && !hook,
					dismiss: false,
					share: false,
				},
});

/** Where a component drawn on its own is told to go; nowhere, unless a test says. */
export const stayPut: InboxNavigation = {
	selected: null,
	onSelect: () => {},
	hrefFor: (ask) => `/asks/${ask.id}`,
};

/**
 * Waits until an answer pressed goes again, after something new has come in (`Presses`): counted, as there,
 * from when that is drawn, which on a busy machine takes longer than any few milliseconds to spare.
 */
export const untilItCounts = () =>
	new Promise<void>((resolve) => {
		onceDrawn(() => setTimeout(resolve, MOVED_MS + 50));
	});

/** Who reads the asks most tests show: person-1, their owner, as `stamped` stamps them for. */
export const READER: Whoami = { space: "acme", actor: { id: "person-1" }, credential: "person" };

/**
 * What a host gives the inbox: a registry, a client signed in with a token, and navigation. The
 * client is made on first render, so it sends through whatever `fetch` the test has stubbed, always
 * with its URL as a string, which is what each test's `fetch` takes. With
 * `inbox`, the client's inbox is that stream, as a test moves it, in place of the event socket's.
 * With `signInAgain`, changes the server may refuse for a stale sign-in run through it, as a host's.
 * With `room`, a thread's room is joined through it, in place of a ticket and a socket; without, a
 * thread's room never admits the tab, as one out of reach, and no socket is opened.
 */
export function Host({
	children,
	navigation = stayPut,
	inbox,
	reader,
	signInAgain,
	room,
}: {
	readonly children: ReactNode;
	readonly navigation?: InboxNavigation;
	readonly inbox?: Stream.Stream<InboxState>;
	/** Who `whoami` says is reading, at once; left out, the test's own Loopback is asked. */
	readonly reader?: Whoami;
	readonly signInAgain?: SignInAgain;
	readonly room?: LoopbackApi["room"];
}) {
	const [client] = useState(() => {
		const made = make({ baseUrl: "http://loopback.test", token: "token" });
		const read = reader === undefined ? made : { ...made, whoami: Effect.succeed(reader) };
		const joined = { ...read, room: room ?? fakeRooms().room };

		return inbox === undefined ? joined : { ...joined, inbox };
	});

	return (
		<RegistryProvider>
			<InboxProvider client={client} {...(signInAgain === undefined ? {} : { signInAgain })}>
				<NavigationContext value={navigation}>{children}</NavigationContext>
			</InboxProvider>
		</RegistryProvider>
	);
}

/** What a hook read on its own is read in, as `renderHook`'s wrapper: the inbox `reader` has. */
export const readBy = (reader: Whoami) =>
	function Page({ children }: { readonly children: ReactNode }) {
		return <Host reader={reader}>{children}</Host>;
	};

/** The list as the inbox draws it, which holds whether Waiting on the agent is open. */
export function List(props: Omit<Parameters<typeof AskList>[0], "theirs">) {
	return <AskList {...props} theirs={useTheirsOpen()} />;
}
