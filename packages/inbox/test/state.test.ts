import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { make } from "@loopbacktools/client";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vitest";
import { fileAtom } from "../src/state.ts";

/** The engine's own collector, which tests otherwise can't call. */
setFlagsFromString("--expose_gc");

const collect: () => void = runInNewContext("gc");

/** Lets the engine collect what nothing holds: a weak reference lasts until its job has ended. */
const collected = async () => {
	for (let round = 0; round < 3; round += 1) {
		await new Promise((done) => {
			setTimeout(done, 0);
		});
		collect();
	}
};

it("keeps an upload's atom for as long as its client, so a render after a collection doesn't load it again", async () => {
	const client = make({ baseUrl: "http://loopback.test", token: "token" });
	const first = fileAtom(client)("u-pricing", { id: "r1", owner: "ada" });
	await collected();
	expect(fileAtom(client)("u-pricing", { id: "r1", owner: "ada" })).toBe(first);
});

it("stops downloading a file once nothing shows it", async () => {
	// Each download's signal, as the client hands it to `fetch`; none of them ever lands.
	const downloads: Array<AbortSignal | null | undefined> = [];

	const client = make({
		baseUrl: "http://loopback.test",
		token: "token",
		fetch: async (_url, init) => {
			downloads.push(init?.signal);

			return await new Promise<Response>(() => {});
		},
	});

	const registry = AtomRegistry.make();
	const unmount = registry.mount(fileAtom(client)("u-video", { id: "r1", owner: "ada" }));
	await vi.waitFor(() => expect(downloads).toHaveLength(1));
	expect(downloads[0]?.aborted).toBe(false);
	unmount();
	await vi.waitFor(() => expect(downloads[0]?.aborted).toBe(true));
});
