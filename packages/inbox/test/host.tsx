import { RegistryProvider } from "@effect/atom-react";
import { make } from "@loopbacktools/client";
import type { AudienceApi, InboxState } from "@loopbacktools/client";
import { Effect } from "effect";
import type { Stream } from "effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { InboxProvider, NavigationContext } from "../src/context.tsx";
import type { InboxNavigation } from "../src/context.tsx";

/**
 * What a test's own client answers of what revision 4 adds beside `LoopbackApi`: no page more to
 * load for either list, and none of the calls on groups and sharing, which no page makes yet.
 */
export const noAudience: AudienceApi = {
	more: () => Effect.void,
	groups: Effect.die("unused"),
	createGroup: () => Effect.die("unused"),
	renameGroup: () => Effect.die("unused"),
	removeGroup: () => Effect.die("unused"),
	setMembers: () => Effect.die("unused"),
	people: Effect.die("unused"),
	setAudience: () => Effect.die("unused"),
};

/** Where a component drawn on its own is told to go; nowhere, unless a test says. */
export const stayPut: InboxNavigation = {
	selected: null,
	onSelect: () => {},
	hrefFor: (ask) => `/asks/${ask.id}`,
};

/**
 * What a host gives the inbox: a registry, a client signed in with a token, and navigation. The
 * client is made on first render, so it sends through whatever `fetch` the test has stubbed, always
 * with its URL as a string, which is what each test's `fetch` takes. With
 * `inbox`, the client's inbox is that stream, as a test moves it, in place of the event socket's.
 */
export function Host({
	children,
	navigation = stayPut,
	inbox,
}: {
	readonly children: ReactNode;
	readonly navigation?: InboxNavigation;
	readonly inbox?: Stream.Stream<InboxState>;
}) {
	const [client] = useState(() => {
		const made = make({ baseUrl: "http://loopback.test", token: "token" });

		return inbox === undefined ? made : { ...made, inbox };
	});

	return (
		<RegistryProvider>
			<InboxProvider client={client}>
				<NavigationContext value={navigation}>{children}</NavigationContext>
			</InboxProvider>
		</RegistryProvider>
	);
}
