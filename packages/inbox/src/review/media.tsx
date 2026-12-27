import { Loader, Text } from "@cloudflare/kumo";
import { useAtomValue } from "@effect/atom-react";
import type { ApiError, ImageBlock, Spot, VideoBlock } from "@loopbacktools/client";
import { AsyncResult } from "effect/reactivity";
import { use } from "react";
import type { MouseEvent, ReactNode, SyntheticEvent } from "react";
import { ShownAsk, useClient } from "../context.tsx";
import { LOADING } from "../marks.ts";
import { fileAtom } from "../state.ts";
import { Characters, markedText } from "../unseen.tsx";
import { pointOf } from "./anchor.ts";

/** A caption under an image, a video or a diagram, as CBS-0's chart has. */
export function Caption({ children }: { readonly children: string }) {
	return (
		<figcaption className="text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))">
			<Characters words={children} />
		</figcaption>
	);
}

/**
 * An upload, as an object URL once it has loaded: read from the store of the ask that shows it
 * (`ShownAsk`), as the same id in two people's asks is two uploads.
 */
export const useUpload = (uploadId: string): AsyncResult.AsyncResult<string, ApiError> => {
	const shownBy = use(ShownAsk);

	if (shownBy === null) {
		throw new Error("An upload is drawn inside the ask that shows it.");
	}

	return useAtomValue(fileAtom(useClient())(uploadId, shownBy));
};

/** Where an upload goes while it loads: until it has come, it hasn't been seen (`LOADING`). */
function Loading() {
	return (
		<div
			{...{ [LOADING]: "" }}
			className="flex h-40 items-center justify-center rounded-xl bg-kumo-recessed"
		>
			<Loader />
		</div>
	);
}

/** `value` as a percentage of `of`, as CSS takes one. */
const percent = (value: number, of: number) => `${(value / of) * 100}%`;

/**
 * A part of an image the agent named: outlined, as B2F-0 outlines one, while the pointer is on it. Its
 * name shows only then, and a yes doesn't wait for it: it is there for a note on the part to come back
 * under, and the image it names a part of is seen whole.
 */
function RegionArea({
	block,
	region,
}: {
	readonly block: ImageBlock & { readonly width: number; readonly height: number };
	readonly region: NonNullable<ImageBlock["regions"]>[number];
}) {
	return (
		// A part of the image, named: HTML has no element for a named area that isn't a link.
		<span
			role="img"
			aria-label={region.label}
			title={markedText(region.label)}
			className="group absolute"
			style={{
				left: percent(region.x, block.width),
				top: percent(region.y, block.height),
				width: percent(region.width, block.width),
				height: percent(region.height, block.height),
			}}
		>
			<span
				aria-hidden
				className="pointer-events-none absolute -inset-[7px] rounded-[13px] border-2 border-(--loopback-region,#1c1d22) opacity-0 transition-opacity group-hover:opacity-100"
			/>
		</span>
	);
}

/** Where a click fell on an element, as fractions of its width and height. */
const spotOf = (event: MouseEvent<HTMLElement>): Spot =>
	pointOf(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);

/**
 * An image the agent uploaded, its regions outlined and named as the pointer finds them. `onSpot`
 * takes the spot the person clicks, and `pins` are drawn over the image, placed in its own terms.
 * Without `onSpot`, a click opens the image whole in a new tab.
 */
export function Picture({
	block,
	onSpot,
	pins,
}: {
	readonly block: ImageBlock;
	readonly onSpot?: (spot: Spot) => void;
	readonly pins?: ReactNode;
}) {
	const result = useUpload(block.uploadId);
	const { width, height } = block;

	const sized =
		width === undefined || height === undefined ? undefined : { ...block, width, height };

	let shown: ReactNode;

	if (AsyncResult.isFailure(result)) {
		shown = <Text variant="error">This image could not be loaded.</Text>;
	} else if (!AsyncResult.isSuccess(result)) {
		shown = <Loading />;
	} else {
		const drawn = (
			<div
				className={`relative w-full ${onSpot === undefined ? "" : "cursor-crosshair"}`}
				{...(onSpot === undefined
					? {}
					: { onClick: (event: MouseEvent<HTMLDivElement>) => onSpot(spotOf(event)) })}
			>
				<img
					src={result.value}
					alt={block.caption ?? "An image the agent uploaded"}
					className="block w-full rounded-xl max-md:max-w-none max-md:rounded-none"
				/>
				{sized === undefined
					? null
					: // The largest first, so a smaller region inside it lies over it and takes the pointer,
						// as a spot inside several belongs to the smallest.
						(sized.regions ?? [])
							.toSorted((a, b) => b.width * b.height - a.width * a.height)
							.map((region) => <RegionArea key={region.id} block={sized} region={region} />)}
				{pins}
			</div>
		);

		// As wide as the card, at its own shape, however tall that makes it: drawn at its own
		// size, or held to part of the window's height, a tall screenshot or a small image filled a
		// sliver of the card. On a phone it runs to the screen's edges: a screenshot needs every pixel.
		shown =
			onSpot === undefined ? (
				<a
					href={result.value}
					target="_blank"
					rel="noreferrer noopener"
					className="block w-full max-md:-mx-5 max-md:w-auto max-md:max-w-none"
				>
					{drawn}
				</a>
			) : (
				<div className="max-md:-mx-5">{drawn}</div>
			);
	}

	return (
		<figure className="flex flex-col gap-2.5">
			{shown}
			{block.caption === undefined ? null : <Caption>{block.caption}</Caption>}
		</figure>
	);
}

/**
 * A video the agent uploaded, to play in place. `onTime` follows where it is, as it plays or moves,
 * and whether it has a moment of its own yet: once it has played, or been moved to one.
 */
export function Video({
	block,
	onTime,
}: {
	readonly block: VideoBlock;
	readonly onTime?: (seconds: number, begun: boolean) => void;
}) {
	const result = useUpload(block.uploadId);

	return (
		<figure className="flex flex-col gap-2.5">
			{AsyncResult.isFailure(result) ? (
				<Text variant="error">This video could not be loaded.</Text>
			) : !AsyncResult.isSuccess(result) ? (
				<Loading />
			) : (
				// An agent's clip comes with no captions file to give it a <track>.
				<video
					data-testid="video"
					src={result.value}
					controls
					playsInline
					preload="metadata"
					{...(block.caption === undefined ? {} : { "aria-label": block.caption })}
					{...(onTime === undefined
						? {}
						: {
								onTimeUpdate: (event: SyntheticEvent<HTMLVideoElement>) =>
									onTime(event.currentTarget.currentTime, event.currentTarget.played.length > 0),
								onSeeked: (event: SyntheticEvent<HTMLVideoElement>) =>
									onTime(event.currentTarget.currentTime, true),
							})}
					className="block max-h-[70vh] w-full rounded-xl bg-(--loopback-figure,var(--color-kumo-recessed)) max-md:-mx-5 max-md:w-[calc(100%+40px)] max-md:max-w-none max-md:rounded-none"
				/>
			)}
			{block.caption === undefined ? null : <Caption>{block.caption}</Caption>}
		</figure>
	);
}
