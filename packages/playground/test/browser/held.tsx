import type { ReviewAsk } from "@loopbacktools/client";
import { createRoot } from "react-dom/client";
import { AskDetail } from "../../../inbox/src/detail.tsx";
import { Host, READER, stamped } from "../../../inbox/test/host.tsx";
import { common } from "../../../inbox/test/kinds.ts";
import "../../src/styles.css";

/**
 * A review with a picture above its thread, for `held.test.ts` to look at: the picture comes only once the
 * test says so, as one does over a slow line.
 */

declare global {
	interface Window {
		/**
		 * The ask opened anew, its picture still to come: with so few words that it fits a wide window until
		 * then, or so many that it scrolls in every window.
		 */
		openAsk: (isLong: boolean) => void;
		/** Its picture comes. */
		come: () => void;
	}
}

const said = (message: string) => ({ author: "agent" as const, message, at: common.createdAt });

const LINE = "Both plans, side by side, with what each of them holds.";

const askOf = (isLong: boolean): ReviewAsk => ({
	...common,
	id: "held",
	kind: "review",
	plan: false,
	waiting: true,
	status: "awaiting_human",
	...stamped("person-1"),
	prompt: {
		title: "The pricing page",
		content: [
			{ type: "markdown", text: Array.from({ length: isLong ? 30 : 1 }, () => LINE).join("\n\n") },
			{ type: "image", uploadId: "u-late", caption: "As a visitor first sees it" },
		],
	},
	thread: [said("It has the new prices now."), said("The latest word.")],
});

/** A picture far taller than any window here, as a screenshot of a whole page is. */
const picture = async (): Promise<Blob> => {
	const canvas = new OffscreenCanvas(400, 900);
	canvas.getContext("2d")?.fillRect(0, 0, 400, 900);

	return canvas.convertToBlob();
};

let coming = Promise.withResolvers<void>();

window.fetch = async (input, init) => {
	if (!new Request(input, init).url.includes("/files/")) {
		return new Response(null, { status: 404 });
	}

	await coming.promise;

	return new Response(await picture());
};

const element = document.querySelector("#root");

if (element === null) {
	throw new Error("No root.");
}

const root = createRoot(element);
let opened = 0;

window.come = () => {
	coming.resolve();
};

window.openAsk = (isLong) => {
	coming = Promise.withResolvers();
	opened += 1;
	root.render(
		<Host key={opened} reader={READER}>
			{/* As the inbox lays its `main` out: a review's own column scrolls only in one of a set height. */}
			<main className="flex h-dvh min-w-0 flex-col overflow-y-auto">
				<AskDetail ask={askOf(isLong)} />
			</main>
		</Host>,
	);
};
