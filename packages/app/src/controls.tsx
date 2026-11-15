import { Loader } from "@cloudflare/kumo";
import { type ButtonTone, buttonTone } from "@loopbacktools/inbox";
import { type ComponentPropsWithoutRef, type ReactNode, useId } from "react";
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

/** A quiet button needs less room beside its words than one with a fill or an edge. */
const padding = (tone: ButtonTone, size: ActionSize): string =>
	size === "sm" ? (tone === "ghost" ? "px-3" : "px-3.5") : size === "md" ? "px-[18px]" : "px-5";

const actionClass = (tone: ButtonTone, size: ActionSize, wide: boolean, className = ""): string =>
	`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
		SIZE[size]
	} ${padding(tone, size)} ${buttonTone[tone]} ${wide ? "w-full" : ""} ${className}`;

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
	children,
}: ActionLook & {
	readonly loading?: boolean;
	readonly disabled?: boolean;
	readonly type?: "button" | "submit";
	readonly onClick?: () => void;
}) {
	return (
		<button
			type={type}
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			onClick={onClick}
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

/** Buttons side by side, sharing the width between them equally: a card page's choices. */
export function Actions({ children }: { readonly children: ReactNode }) {
	return <div className="flex gap-2.5 *:min-w-0 *:flex-1 *:basis-0">{children}</div>;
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
	readonly options: readonly { readonly value: string; readonly label: string }[];
	readonly onChange: (value: string) => void;
	readonly size?: keyof typeof SELECT_SIZE;
	readonly disabled?: boolean;
}) {
	return (
		<span className="relative inline-flex shrink-0">
			<select
				aria-label={label}
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(event.target.value)}
				className={`appearance-none border border-(--loopback-field-edge) bg-(--loopback-field) text-[15px] leading-[22px] text-kumo-default outline-none transition-colors focus:border-kumo-line disabled:opacity-60 ${SELECT_SIZE[size]}`}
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
	disabled = false,
}: {
	readonly label: string;
	readonly checked: boolean;
	readonly onChange: (checked: boolean) => void;
	readonly disabled?: boolean;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			className={`flex h-[26px] w-11 shrink-0 items-center rounded-full p-[3px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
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
