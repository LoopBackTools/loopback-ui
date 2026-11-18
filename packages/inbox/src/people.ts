import { useAtomValue } from "@effect/atom-react";
import type { Actor, Ask } from "@loopbacktools/client";
import { AsyncResult } from "effect/reactivity";
import { useClient } from "./context.tsx";
import { meAtom } from "./state.ts";

/** Who the inbox is signed in as, once it knows. */
export const useMe = (): string | undefined =>
	AsyncResult.getOrElse(useAtomValue(meAtom(useClient())), () => undefined);

/**
 * Someone the deployment named, as the person reading sees them: "You" for themselves, and for anyone
 * the deployment could not name, as on a single-person inbox; otherwise their name.
 */
export const whoIs = (actor: Actor | undefined, me: string | undefined): string =>
	actor === undefined || actor.id === me || actor.name === undefined ? "You" : actor.name;

/** A client's name as the person knows it: `claude-code 2.0.31` is Claude Code. */
export const clientName = (client: string): string =>
	client
		.replace(/\s+v?\d[\w.+-]*$/, "")
		.split(/[-_\s]+/)
		.filter((word) => word !== "")
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(" ");

/**
 * Which agent asked, as the person reads it: someone else's agent by their name ("Priya's agent"),
 * one of theirs by its client ("Claude Code"), or "Your agent" when it gave none.
 */
export const asker = (ask: Ask, me: string | undefined): string =>
	ask.raisedBy?.name !== undefined && ask.raisedBy.id !== me
		? `${ask.raisedBy.name}'s agent`
		: ask.client === undefined
			? "Your agent"
			: clientName(ask.client);
