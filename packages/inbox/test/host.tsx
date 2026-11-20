import { RegistryProvider } from "@effect/atom-react";
import { type InboxState, make } from "@loopbacktools/client";
import type { Stream } from "effect";
import { type ReactNode, useState } from "react";
import { type InboxNavigation, InboxProvider, NavigationContext } from "../src/context.tsx";

/** Where a component drawn on its own is told to go; nowhere, unless a test says. */
export const stayPut: InboxNavigation = {
	selectedId: null,
	onSelect: () => {},
	hrefFor: (askId) => `/asks/${askId}`,
};

/**
 * What a host gives the inbox: a registry, a client signed in with a token, and navigation. The
 * client is made on first render, so it sends through whatever `fetch` the test has stubbed. With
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
