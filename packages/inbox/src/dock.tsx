import { Banner, Loader } from "@cloudflare/kumo";
import { WarningCircle, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef } from "react";

/** What failed when a reply was sent, in the person's terms. */
export interface Failure {
	readonly title: string;
	readonly description: string;
}

export function SendError({ error }: { readonly error: Failure | null }) {
	return error === null ? null : (
		<Banner
			role="alert"
			variant="error"
			icon={<WarningCircle />}
			title={error.title}
			description={error.description}
		/>
	);
}

/** Whether this keyboard has a ⌘ key: a Mac's, an iPad's. */
const apple = (): boolean =>
	typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * ⌘↵, or Ctrl↵ off Apple's keyboards, as keycaps on the button the shortcut presses, so the
 * shortcut is learnt where it is used. The button names the shortcut to assistive technology itself.
 */
export function Keys() {
	return (
		<span aria-hidden className="flex items-center gap-[3px] pl-1">
			<kbd className="keycap font-sans">{apple() ? "⌘" : "Ctrl"}</kbd>
			<kbd className="keycap font-sans">↵</kbd>
		</span>
	);
}

const TONE = {
	primary: "bg-kumo-brand px-3.5 font-semibold text-kumo-inverse enabled:hover:bg-kumo-brand-hover",
	secondary:
		"border border-(--loopback-button-edge) bg-(--loopback-button) px-3.5 font-medium text-kumo-default enabled:hover:bg-(--loopback-row-on)",
	ghost: "px-3 font-medium text-(--loopback-ghost) enabled:hover:bg-(--loopback-row-hover)",
} as const;

/** A button's height and type: the dock's on a wide screen, a thumb's on a phone. */
const SIZE = {
	md: "h-[38px] text-[15px] leading-[22px]",
	lg: "h-12 text-[17px] leading-6",
} as const;

/**
 * One of the dock's moves: the main one filled, the others outlined, dismissing plain. Every dock,
 * on any screen, draws its moves with this, so their corners and colours match.
 */
export function DockButton({
	tone,
	size = "md",
	grow = false,
	label,
	icon,
	loading = false,
	disabled = false,
	keys = false,
	count,
	onClick,
	children,
}: {
	readonly tone: keyof typeof TONE;
	readonly size?: keyof typeof SIZE;
	/** Whether it shares the row's width with the moves beside it. */
	readonly grow?: boolean;
	/** Its name, for a button that shows only its icon. */
	readonly label?: string;
	readonly icon?: ReactNode;
	readonly loading?: boolean;
	readonly disabled?: boolean;
	/** Whether ⌘↵ presses it: its keycaps show, and assistive technology is told. */
	readonly keys?: boolean;
	/** How many things go with it, in an orange badge: line notes on a review, say. */
	readonly count?: number;
	readonly onClick: () => void;
	readonly children?: ReactNode;
}) {
	const iconOnly = children === undefined;
	return (
		<button
			type="button"
			disabled={disabled || loading}
			aria-label={label}
			aria-busy={loading || undefined}
			aria-keyshortcuts={keys ? "Meta+Enter Control+Enter" : undefined}
			data-tone={tone}
			onClick={onClick}
			className={`inline-flex shrink-0 items-center gap-2 rounded-lg whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${SIZE[size]} ${TONE[tone]} ${
				grow ? "flex-1 justify-center" : ""
			} ${iconOnly ? (size === "lg" ? "w-12 justify-center px-0!" : "w-[38px] justify-center px-0!") : ""}`}
		>
			{loading ? (
				<Loader size="sm" />
			) : icon === undefined ? null : (
				<span aria-hidden className="flex">
					{icon}
				</span>
			)}
			{children}
			{count === undefined || count === 0 ? null : (
				<span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-(--loopback-waiting) px-1.5 text-[14px] leading-4 font-bold text-[#0a0a0a] tabular-nums">
					{count}
				</span>
			)}
			{keys ? <Keys /> : null}
		</button>
	);
}

/** Dismissing an ask: a labelled button, never a bare ×, so it is easy to hit. */
export function DismissButton({
	loading,
	disabled,
	onClick,
}: {
	readonly loading: boolean;
	readonly disabled: boolean;
	readonly onClick: () => void;
}) {
	return (
		<DockButton
			tone="ghost"
			icon={<X size={16} weight="bold" />}
			loading={loading}
			disabled={disabled}
			onClick={onClick}
		>
			Dismiss
		</DockButton>
	);
}

/** Fits a box to what is written in it, up to `max` pixels; beyond that it scrolls. */
const fit = (box: HTMLTextAreaElement, max: number) => {
	box.style.height = "auto";
	box.style.height = `${Math.min(box.scrollHeight + box.offsetHeight - box.clientHeight, max)}px`;
};

/**
 * The dock's box for words: one line until written in, growing to eight before it scrolls. A
 * phone's is set at 17px, as a phone zooms into a box set smaller than 16px.
 */
export function DockField({
	value,
	onChange,
	label,
	placeholder,
	disabled,
	size = "md",
	focus = false,
}: {
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly label: string;
	readonly placeholder: string;
	readonly disabled: boolean;
	readonly size?: "md" | "lg";
	/** Whether the person just asked for the box, by tapping a move that needs words. */
	readonly focus?: boolean;
}) {
	const box = useRef<HTMLTextAreaElement | null>(null);
	useEffect(() => {
		if (focus) box.current?.focus();
	}, [focus]);
	const max = size === "lg" ? 8 * 24 + 24 : 8 * 22 + 24;
	return (
		<textarea
			// Fitted on every render, so it shrinks back once a reply is sent and the box is emptied, as
			// well as growing as it is written in.
			ref={(element) => {
				box.current = element;
				if (element !== null) fit(element, max);
			}}
			aria-label={label}
			value={value}
			onChange={(event) => onChange(event.target.value)}
			placeholder={placeholder}
			disabled={disabled}
			rows={1}
			className={`block w-full min-w-0 resize-none rounded-[10px] border border-(--loopback-field-edge) bg-(--loopback-field) px-3.5 py-[11px] text-kumo-default outline-none transition-colors placeholder:text-kumo-placeholder focus:border-kumo-line disabled:opacity-60 ${
				size === "lg" ? "min-h-12 text-[17px] leading-6" : "min-h-[46px] text-[15px] leading-[22px]"
			}`}
		/>
	);
}

/**
 * The reply, docked over the bottom of the ask on a wide screen: what failed, if sending did, a box
 * for words where the ask takes them, and a row of moves with a hint or what goes with them on the
 * left.
 */
export function Dock({
	error,
	field,
	aside,
	children,
}: {
	readonly error: Failure | null;
	readonly field?: ReactNode;
	/** On the left of the moves: a hint, or a count of what goes with the reply. */
	readonly aside?: ReactNode;
	/** The moves, the main one first. */
	readonly children: ReactNode;
}) {
	return (
		<div className="surface-dock flex flex-col gap-2.5 p-3">
			<SendError error={error} />
			{field}
			<div className="flex flex-wrap items-center gap-2">
				<div className="min-w-0 flex-1 px-1 text-[14px] leading-5 text-kumo-subtle">{aside}</div>
				<div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
			</div>
		</div>
	);
}
