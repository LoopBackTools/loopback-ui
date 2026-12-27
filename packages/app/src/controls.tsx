import { Loader } from "@cloudflare/kumo";
import { busyButton, buttonTone } from "@loopbacktools/inbox";
import type { ButtonTone } from "@loopbacktools/inbox";
import { Match } from "effect";
import { useId } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Link } from "react-router";

/**
 * How tall a button stands, by where it is: alone on a card page, beside a field, or in a row, a
 * banner or a section's head.
 */
const SIZE = {
	lg: "h-12 text-[16px] leading-6",
	md: "h-[46px] text-[15px] leading-[22px]",
	sm: "h-[38px] text-[15px] leading-[22px]",
} as const;

export type ActionSize = keyof typeof SIZE;

/**
 * A wide button's, which stands as tall at least. Its words take another line where they don't fit, as
 * an address in "Switch to" may not, and it grows with them. In a window narrower than any phone's, as
 * one zoomed to 200% is, they have its whole width, with the icon above them.
 */
const WIDE = {
	lg: "min-h-12 text-[16px] leading-6",
	md: "min-h-[46px] text-[15px] leading-[22px]",
	sm: "min-h-[38px] text-[15px] leading-[22px]",
} as const;

/** Any other button there: as wide as its words, on another line where they don't fit on one. */
const NARROW =
	"max-[16rem]:h-auto max-[16rem]:max-w-full max-[16rem]:px-3 max-[16rem]:py-2 max-[16rem]:text-center max-[16rem]:whitespace-normal";

/** A quiet button needs less room beside its words than one with a fill or an edge. */
const padding = (tone: ButtonTone, size: ActionSize): string =>
	Match.value(size).pipe(
		Match.when("sm", () => (tone === "ghost" ? "px-3" : "px-3.5")),
		Match.when("md", () => "px-[18px]"),
		Match.orElse(() => "px-5"),
	);

const actionClass = (tone: ButtonTone, size: ActionSize, wide: boolean, className = ""): string =>
	`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-not-allowed aria-busy:opacity-50 ${
		wide
			? `${WIDE[size]} w-full py-1.5 text-center wrap-anywhere max-[16rem]:flex-col max-[16rem]:gap-1 max-[16rem]:px-2`
			: `${SIZE[size]} whitespace-nowrap ${NARROW}`
	} ${padding(tone, size)} ${buttonTone[tone]} ${className}`;

interface ActionLook {
	/** What pressing it does: the main move, another, a quiet one, or one that destroys something. */
	readonly tone: ButtonTone;
	readonly size?: ActionSize;
	/** Whether it takes the width of what it is in: a card page's buttons do. */
	readonly wide?: boolean;
	readonly icon?: ReactNode;
	/** Where it sits among what is around it: a fixed width in a row, say. Never how it looks. */
	readonly className?: string;
	readonly children: ReactNode;
}

/**
 * A button on one of the app's pages or a deployment's, drawn as the dock draws its moves. While
 * `loading`, it spins in place of its icon and can't be pressed again.
 */
export function Action({
	tone,
	size = "lg",
	wide = false,
	icon,
	className,
	loading = false,
	disabled = false,
	type = "button",
	onClick,
	"aria-describedby": describedBy,
	children,
}: ActionLook & {
	readonly loading?: boolean;
	readonly disabled?: boolean;
	readonly type?: "button" | "submit";
	readonly onClick?: () => void;
	/** The id of what describes the button, as what a picture may be describes Upload picture. */
	readonly "aria-describedby"?: string;
}) {
	return (
		<button
			type={type === "submit" ? "submit" : "button"}
			{...busyButton({ busy: loading, disabled, onClick })}
			aria-describedby={describedBy}
			className={actionClass(tone, size, wide, className)}
		>
			{loading || icon !== undefined ? (
				// The button says it's busy itself, so its name stays its words.
				<span aria-hidden className="flex">
					{loading ? <Loader size="sm" /> : icon}
				</span>
			) : null}
			{children}
		</button>
	);
}

/** A link that looks like one of the app's buttons: "Go to your inbox", say. */
export function ActionLink({
	tone,
	size = "lg",
	wide = false,
	icon,
	className,
	to,
	children,
}: ActionLook & { readonly to: string }) {
	return (
		<Link to={to} className={actionClass(tone, size, wide, className)}>
			{icon === undefined ? null : (
				<span aria-hidden className="flex">
					{icon}
				</span>
			)}
			{children}
		</Link>
	);
}

/**
 * Buttons side by side, sharing the width between them equally: a card page's choices. Where one's words
 * need more than its share it takes that, and where they don't fit side by side each has a line of its own.
 */
export function Actions({ children }: { readonly children: ReactNode }) {
	return <div className="flex flex-wrap gap-2.5 *:min-w-fit *:flex-1 *:basis-0">{children}</div>;
}

/**
 * Something and the buttons that act on it, on one line where there's room: a field and its Save, a
 * person and their role. Where there isn't, the field keeps a line to itself.
 */
export function Line({ children }: { readonly children: ReactNode }) {
	return <div className="flex flex-wrap items-center gap-2.5">{children}</div>;
}

const BOX =
	"rounded-[10px] border border-(--loopback-field-edge) bg-(--loopback-field) text-kumo-default outline-none transition-colors placeholder:text-kumo-placeholder focus:border-kumo-line disabled:opacity-60 read-only:border-kumo-hairline read-only:bg-transparent read-only:text-kumo-subtle";

const FIELD_SIZE = {
	lg: "h-12 px-3.5 text-[17px]",
	md: "h-[46px] px-3.5 text-[16px]",
} as const;

/**
 * Where something is written: its box, and its label above it, beside it, or only for assistive
 * technology where the section's heading already says what goes in it. A field beside its label, or
 * beside buttons, goes in a `Line`. What's wrong with what was written shows under it.
 */
export function Field({
	label,
	labelAt = "above",
	size = "md",
	error,
	className = "",
	...input
}: Omit<ComponentPropsWithoutRef<"input">, "size" | "children"> & {
	readonly label: string;
	readonly labelAt?: "above" | "beside" | "hidden";
	readonly size?: keyof typeof FIELD_SIZE;
	readonly error?: string | undefined;
}) {
	const id = useId();
	const errorId = `${id}-error`;

	const box = (
		<input
			id={id}
			aria-label={labelAt === "hidden" ? label : undefined}
			aria-invalid={error === undefined ? undefined : true}
			aria-describedby={error === undefined ? undefined : errorId}
			{...input}
			className={`min-w-0 ${BOX} ${FIELD_SIZE[size]} ${labelAt === "above" ? "w-full" : "flex-1 basis-60"} ${className}`}
		/>
	);

	const said =
		error === undefined ? null : (
			<p id={errorId} role="alert" className="text-[15px] leading-[22px] text-kumo-danger">
				{error}
			</p>
		);

	if (labelAt === "hidden") {
		return said === null ? (
			box
		) : (
			<div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
				{box}
				{said}
			</div>
		);
	}

	const name = (
		<label
			htmlFor={id}
			className={`text-[15px] leading-[22px] font-semibold text-kumo-default ${
				labelAt === "beside" ? "w-full shrink-0 md:w-[72px]" : ""
			}`}
		>
			{label}
		</label>
	);

	if (labelAt === "beside") {
		return (
			<>
				{name}
				{box}
				{said === null ? null : <div className="w-full md:pl-[82px]">{said}</div>}
			</>
		);
	}

	return (
		<div className="flex flex-col gap-2.5">
			{name}
			{box}
			{said}
		</div>
	);
}

const SELECT_SIZE = {
	md: "h-[46px] rounded-[10px] pl-3.5 pr-9",
	sm: "h-[38px] w-32 rounded-lg pl-3.5 pr-9",
} as const;

/** One of a few things to pick, as a person's role: the browser's own menu, in the field's colours. */
export function Select({
	label,
	value,
	options,
	onChange,
	size = "md",
	disabled = false,
}: {
	readonly label: string;
	readonly value: string;
	readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
	readonly onChange: (value: string) => void;
	readonly size?: keyof typeof SELECT_SIZE;
	readonly disabled?: boolean;
}) {
	return (
		<span className="relative inline-flex max-w-full shrink-0">
			<select
				aria-label={label}
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(event.target.value)}
				className={`min-w-0 appearance-none truncate border border-(--loopback-field-edge) bg-(--loopback-field) text-[15px] leading-[22px] text-kumo-default transition-colors disabled:opacity-60 ${SELECT_SIZE[size]}`}
			>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
			<svg
				aria-hidden
				viewBox="0 0 24 24"
				width="14"
				height="14"
				className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-kumo-subtle"
			>
				<path
					d="m6 9 6 6 6-6"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.25"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	);
}

/** On or off, said at once: sharing a workspace's questions, say. Its label is the heading beside it. */
export function Switch({
	label,
	checked,
	onChange,
	busy = false,
	disabled = false,
	"aria-describedby": describedBy,
}: {
	readonly label: string;
	readonly checked: boolean;
	readonly onChange: (checked: boolean) => void;
	/** Whether the last change is still being kept: a press meanwhile is passed over. */
	readonly busy?: boolean;
	readonly disabled?: boolean;
	/** The id of what describes the switch, as the line that says what turning it on does. */
	readonly "aria-describedby"?: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			aria-describedby={describedBy}
			{...busyButton({ busy, disabled, onClick: () => onChange(!checked) })}
			className={`flex h-[26px] w-11 shrink-0 items-center rounded-full p-[3px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-not-allowed aria-busy:opacity-50 ${
				checked ? "bg-kumo-brand" : "bg-(--loopback-edge)"
			}`}
		>
			<span
				aria-hidden
				className={`size-5 rounded-full transition-transform ${
					checked ? "translate-x-[18px] bg-(--text-color-kumo-inverse)" : "bg-[#f5f5f5]"
				}`}
			/>
		</button>
	);
}

/**
 * One of a few things to pick, each a card with its name and a line on it, the one picked filled
 * and edged in the contrast colour: a workspace for an agent to ask in, whether to share. The
 * radio is drawn as the cards are, a ring that fills.
 */
export function Options({
	legend,
	legendHidden = false,
	name,
	value,
	options,
	onChange,
	disabled = false,
}: {
	/** What is being picked, above the cards. */
	readonly legend: string;
	/** Whether only assistive technology hears it, where the page's heading already says it. */
	readonly legendHidden?: boolean;
	readonly name: string;
	readonly value: string | null;
	readonly options: ReadonlyArray<{
		readonly value: string;
		readonly label: string;
		readonly description?: ReactNode;
		/** Drawn before its name, as a workspace's tile: for show, so hidden from assistive technology. */
		readonly mark?: ReactNode;
	}>;
	readonly onChange: (value: string) => void;
	readonly disabled?: boolean;
}) {
	return (
		// By itself a fieldset never gets narrower than its longest word.
		<fieldset className="flex min-w-0 flex-col gap-2.5">
			<legend
				className={
					legendHidden
						? "sr-only"
						: "pb-2.5 text-[15px] leading-[22px] font-semibold text-kumo-default"
				}
			>
				{legend}
			</legend>
			{options.map((option) => {
				const on = option.value === value;

				return (
					<label
						key={option.value}
						className={`flex cursor-pointer gap-3.5 rounded-[10px] border px-4 py-3.5 transition-colors max-[16rem]:flex-wrap max-[16rem]:gap-2.5 max-[16rem]:px-2.5 has-disabled:cursor-not-allowed ${
							option.mark === undefined ? "items-start" : "items-center"
						} ${
							on
								? "border-kumo-brand bg-(--loopback-row-on)"
								: "border-(--loopback-edge) bg-(--loopback-choice,var(--color-kumo-elevated)) hover:bg-(--loopback-row-hover)"
						}`}
					>
						<input
							type="radio"
							name={name}
							value={option.value}
							checked={on}
							disabled={disabled}
							onChange={() => onChange(option.value)}
							className={`${option.mark === undefined ? "mt-0.5" : ""} grid size-5 shrink-0 appearance-none place-content-center rounded-full border-2 border-(--loopback-number-edge) transition-colors before:size-2.5 before:scale-0 before:rounded-full before:bg-kumo-brand before:transition-transform before:content-[''] checked:border-kumo-brand checked:before:scale-100 disabled:opacity-60`}
						/>
						{option.mark === undefined ? null : (
							<span aria-hidden className="flex shrink-0">
								{option.mark}
							</span>
						)}
						<span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere max-[16rem]:w-full">
							<span className="text-[16px] leading-6 font-semibold text-kumo-default">
								{option.label}
							</span>
							{option.description === undefined ? null : (
								<span className="text-[14px] leading-5 text-kumo-subtle [&_a]:text-kumo-default [&_a]:underline [&_a]:underline-offset-2">
									{option.description}
								</span>
							)}
						</span>
					</label>
				);
			})}
		</fieldset>
	);
}
