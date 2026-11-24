import { Button } from "@cloudflare/kumo";
import { ArrowLeft, Check, Copy } from "@phosphor-icons/react";
import { Sheet } from "@loopbacktools/inbox";
import { createContext, Fragment, use, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Wordmark } from "./wordmark.tsx";

/**
 * Whether a page is drawn inside the app, beside the list, rather than alone: the app says so for
 * its own pages and a deployment's marked `inApp`.
 */
export const InAppContext = createContext(false);

/**
 * A page off the inbox: a heading, what it's for, and its sections. Inside the app it is a card on
 * the canvas beside the list, as an ask is; alone, it has the wordmark above it and a way back.
 */
export function Page({
	back,
	above,
	lead,
	title,
	description,
	children,
}: {
	/** The way back, for a page drawn alone: inside the app, the list beside it is the way back. */
	readonly back: { readonly to: string; readonly label: string };
	/** Drawn above the heading, close to it: a page's breadcrumb to the list it belongs to. */
	readonly above?: ReactNode;
	/** A tile beside the breadcrumb and heading: what the page is about, as a group's icon. */
	readonly lead?: ReactNode;
	readonly title: string;
	readonly description?: string;
	/**
	 * What goes under the heading. Whatever is passed is drawn, `null` too; a page given none at all,
	 * as one whose description says everything, ends at its description.
	 */
	readonly children?: ReactNode;
}) {
	const heading = (
		<>
			{above === undefined ? null : <div className="mb-0.5">{above}</div>}
			<h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-kumo-strong md:text-[34px] md:leading-[42px] md:tracking-[-0.025em]">
				{title}
			</h1>
		</>
	);

	const body = (
		<>
			{lead === undefined ? (
				heading
			) : (
				<div className="flex items-center gap-4">
					{lead}
					<div className="flex min-w-0 flex-col">{heading}</div>
				</div>
			)}
			{description === undefined ? null : (
				<p className="pt-2 text-[16px] leading-6 text-(--loopback-body,var(--text-color-kumo-subtle)) md:pt-3 md:text-[17px] md:leading-7">
					{description}
				</p>
			)}
			{children === undefined ? null : <div className="flex flex-col pt-6">{children}</div>}
		</>
	);

	if (use(InAppContext)) {
		return <Sheet>{body}</Sheet>;
	}

	return (
		// On a wide screen the page sits on the canvas's ground, as the inbox does; a phone's is Kumo's
		// canvas colour.
		<div className="min-h-full bg-kumo-canvas [--wordmark-ground:var(--color-kumo-canvas)] md:bg-(--loopback-ground,var(--color-kumo-canvas)) md:[--wordmark-ground:var(--loopback-ground,var(--color-kumo-canvas))]">
			<header className="hidden h-[84px] items-center px-7 md:flex">
				<Link to="/" className="rounded-md">
					<Wordmark />
				</Link>
			</header>
			<main className="mx-auto flex w-full max-w-[49rem] flex-col px-5 pt-4 pb-16 md:px-8 md:pt-0">
				<Link
					to={back.to}
					className="-ml-2 mb-4 inline-flex min-h-11 w-fit items-center gap-2 rounded-lg px-2 text-[16px] font-medium text-kumo-default hover:bg-kumo-tint md:mb-6"
				>
					<ArrowLeft size={18} />
					{back.label}
				</Link>
				{body}
			</main>
		</div>
	);
}

/**
 * One part of a page: a heading, what it's for, and what goes under it, set apart from the part
 * above by a line. A control can stand beside the heading and its line, as an Add button does: at
 * their top, or level with them where nothing is under the part; under them where the two can't
 * share the width. A switch stands at the end of the
 * heading itself, its line running under both. A dangerous part stands in a box tinted red.
 */
export function Section({
	title,
	description,
	action,
	actionAt = "beside",
	danger = false,
	children,
}: {
	readonly title: string;
	readonly description?: ReactNode;
	readonly action?: ReactNode;
	readonly actionAt?: "beside" | "heading";
	readonly danger?: boolean;
	readonly children?: ReactNode;
}) {
	const heading = (
		<h2 className="text-[20px] leading-7 font-bold tracking-[-0.01em] text-kumo-default">
			{title}
		</h2>
	);

	const said =
		description === undefined ? null : (
			<p className="text-[16px] leading-[25px] text-kumo-subtle [&_a]:text-kumo-default [&_a]:underline [&_a]:underline-offset-2">
				{description}
			</p>
		);

	const head =
		action === undefined ? (
			<div className="flex flex-col gap-1">
				{heading}
				{said}
			</div>
		) : actionAt === "heading" ? (
			<>
				<div className="flex items-center justify-between gap-6">
					{heading}
					{action}
				</div>
				{said}
			</>
		) : (
			// Where the line and the control can't share the width, as on a phone, the control goes under.
			<div
				className={`flex flex-wrap gap-x-6 gap-y-3 ${children === undefined ? "items-center" : "items-start"}`}
			>
				<div className="flex min-w-60 flex-1 flex-col gap-1">
					{heading}
					{said}
				</div>
				<div className="flex shrink-0">{action}</div>
			</div>
		);

	return (
		<section
			className={`flex flex-col gap-3.5 ${
				danger
					? "mt-4 rounded-xl border border-[color-mix(in_srgb,var(--color-kumo-danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--color-kumo-danger)_5%,transparent)] px-6 py-5"
					: "border-t border-kumo-hairline py-7"
			}`}
		>
			{head}
			{children}
		</section>
	);
}

/**
 * A command's parts that belong together: the command itself, each flag with its value, then each
 * argument. A narrow screen breaks the line between them, never inside `--transport`.
 */
export const commandParts = (command: string): Array<string> => {
	const tokens = command.match(/"[^"]*"|\S+/g) ?? [];
	const parts: Array<string> = [];
	let seenFlag = false;

	for (let at = 0; at < tokens.length; at++) {
		const token = tokens[at] ?? "";
		const next = tokens[at + 1];

		if (token.startsWith("-")) {
			seenFlag = true;

			if (next !== undefined && !next.startsWith("-")) {
				parts.push(`${token} ${next}`);
				at++;
			} else {
				parts.push(token);
			}
		} else if (!seenFlag && parts.length > 0) {
			parts[parts.length - 1] = `${parts.at(-1)} ${token}`;
		} else {
			parts.push(token);
		}
	}

	return parts;
};

/**
 * The browser as a page has it, outside a secure context too, as on a self-hosted app served over
 * plain http: there, it gives the page no clipboard, though the DOM's types give every page one.
 */
interface Browser {
	readonly clipboard?: Clipboard | undefined;
}

/**
 * Something to copy: a command, a URL, or words to paste to an agent, in a box with a Copy button.
 * A command keeps its parts whole when it wraps.
 */
export function CopyBox({
	text,
	command = false,
}: {
	readonly text: string;
	readonly command?: boolean;
}) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) {
			return undefined;
		}

		const timer = setTimeout(() => setCopied(false), 2000);

		return () => clearTimeout(timer);
	}, [copied]);

	// Where the browser has no clipboard, outside a secure context as a self-hosted inbox on plain
	// http is, or refuses to write to it, it copies nothing and says nothing, as the inbox's Copy does.
	const copy = () => {
		const browser: Browser = navigator;

		browser.clipboard?.writeText(text).then(
			() => setCopied(true),
			() => {},
		);
	};

	return (
		<div className="flex items-start gap-3 rounded-lg border border-(--loopback-edge,var(--color-kumo-line)) bg-kumo-elevated py-2 pr-2 pl-4 md:py-3 md:pr-3 md:pl-[18px]">
			<p
				// A command wrapped onto a second line hangs under its first, so the parts read as one.
				className={`min-w-0 flex-1 py-2 text-[15px] leading-[23px] text-kumo-default md:text-[16px] md:leading-6 ${
					command ? "pl-4 -indent-4 font-medium" : ""
				}`}
			>
				{command
					? commandParts(text).map((part, index) => (
							// The parts of a command are its own, in order, and never change. The space before
							// each is outside it: that is where a line may break. A part is kept whole on a line
							// unless it is wider than the box, as at high zoom, when it breaks inside itself
							// rather than run past the box's edge.
							<Fragment key={index}>
								{index === 0 ? null : " "}
								<span className="inline-block max-w-full indent-0 wrap-anywhere">{part}</span>
							</Fragment>
						))
					: text}
			</p>
			<Button
				size="lg"
				aria-label={copied ? "Copied" : "Copy"}
				icon={copied ? <Check /> : <Copy />}
				onClick={copy}
				className="shrink-0"
			>
				<span className="hidden md:inline">{copied ? "Copied" : "Copy"}</span>
			</Button>
		</div>
	);
}
