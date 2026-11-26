import { make } from "@loopbacktools/client";
import { renderHook } from "@testing-library/react";
import { Cause, Effect, Exit, Option } from "effect";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { InboxProvider, useSignInAgainPort } from "../src/context.tsx";
import type { SignInAgain } from "../src/context.tsx";

const client = make({ baseUrl: "http://loopback.test", token: "token" });

/** A provider holding `port`, or none of its own. */
function providing(port?: SignInAgain) {
	return function Provider({ children }: { readonly children: ReactNode }) {
		return (
			<InboxProvider client={client} {...(port === undefined ? {} : { signInAgain: port })}>
				{children}
			</InboxProvider>
		);
	};
}

describe("the sign-in-again port", () => {
	it("runs a change through the host's sign-in-again", async () => {
		const seen = vi.fn();

		const port: SignInAgain = (change) => {
			seen(change);

			return Effect.as(Effect.asVoid(change), Option.none());
		};

		const { result } = renderHook(() => useSignInAgainPort(), { wrapper: providing(port) });
		const change = Effect.succeed("done");
		const outcome = await Effect.runPromise(result.current(change));

		expect(seen).toHaveBeenCalledWith(change);
		expect(outcome).toEqual(Option.none());
	});

	it("without one, a change gives back what it gave", async () => {
		const { result } = renderHook(() => useSignInAgainPort(), { wrapper: providing() });
		const port = result.current;

		expect(await Effect.runPromise(port(Effect.succeed(7)))).toEqual(Option.some(7));

		const exit = await Effect.runPromiseExit(port(Effect.fail("refused")));

		expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe("refused");
	});
});
