import { DropdownMenu, Loader } from "@cloudflare/kumo";
import { LIMITS, PAGE_SIZE } from "@loopbacktools/client";
import type { Ask, AskPage } from "@loopbacktools/client";
import { WarningCircle } from "@phosphor-icons/react";
import { Cause, Effect, Exit, Match } from "effect";
import type { Types } from "effect";
import { use, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { askKey, headline, outcomeOf } from "./asks.ts";
import {
	AskLink,
	SearchContext,
	useClient,
	useInbox,
	useNavigation,
	useSearch,
} from "./context.tsx";
import type { SearchFilter } from "./context.tsx";
import { placed } from "./hits.tsx";
import { useNow, useWide } from "./hooks.ts";
import { KindIcon, Waiting } from "./list.tsx";
import { useMe } from "./people.tsx";
import { BottomSheet } from "./sheet.tsx";
import { dayLabel } from "./time.ts";
import { Characters } from "./unseen.tsx";
import { marked, matchedLine, queryWords } from "./words.ts";
import type { Matched } from "./words.ts";

export { type SearchFilter, useSearch } from "./context.tsx";

/** How long typing waits after the last key before it searches. */
const WAIT = 200;

/** How many asks a page of results holds: a page's worth, as the server pages its lists. */
const PAGE = PAGE_SIZE;

/** The magnifier EJ6-0 draws, in the header and in the field. */
function Magnifier({ size, stroke }: { readonly size: number; readonly stroke: number }) {
	return (
		<svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
			<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth={stroke} />
			<path
				d="m16 16 4.5 4.5"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** The chevron beside "All projects". */
function Chevron() {
	return (
		<svg
			aria-hidden
			width="16"
			height="16"
			viewBox="0 0 24 24"
			className="shrink-0 text-kumo-subtle"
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
	);
}

/**
 * Search, for the host's header: the magnifier, which opens search in the list's place, and closes it
 * again, as EJ6-0 draws it beside the bell, on a fill while search is open. It reads `useSearch()`,
 * so it does nothing outside an `Inbox`.
 */
export function SearchButton() {
	const { open, start, close } = useSearch();

	return (
		<button
			type="button"
			aria-label="Search"
			aria-pressed={open}
			onClick={() => (open ? close() : start())}
			className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-(--loopback-search-button,#e4e4e7) transition-colors hover:bg-(--loopback-row-hover,#ffffff0d) aria-pressed:bg-(--loopback-row-on,#ffffff17)"
		>
			<Magnifier size={22} stroke={1.85} />
		</button>
	);
}

/** A search as it is sent: its words, project and whether the asks are open, where it has them. */
interface Request {
	readonly query?: string;
	readonly project?: string;
	readonly open?: boolean;
}

/**
 * The request for what the panel shows, or `null` for nothing: All with no words and no project lists
 * nothing until something is typed. Open lists open asks and Closed closed ones, with words or a
 * project or without.
 */
const requestOf = (
	query: string,
	filter: SearchFilter,
	project: string | undefined,
): Request | null => {
	const words = query.trim();

	if (words === "" && project === undefined && filter === "all") {
		return null;
	}

	const request: Types.Mutable<Request> = {};

	if (words !== "") {
		request.query = words;
	}

	if (project !== undefined) {
		request.project = project;
	}

	if (filter !== "all") {
		request.open = filter === "open";
	}

	return request;
};

/** What a search brought, page by page, for the request it was made for. */
interface Found {
	readonly request: string;
	readonly items: ReadonlyArray<Ask>;
	/** Where its list carries on, while it does. */
	readonly next?: string;
	/** The next page is on its way. */
	readonly paging?: boolean;
	readonly failure?: string;
}

/** Why a request failed, in words. */
const reasonOf = (cause: Cause.Cause<unknown>): string => {
	const failure = Cause.squash(cause);

	return failure instanceof Error ? failure.message : "no reason given";
};

/** Where a page leaves its list: the cursor of the next, while there is one. */
const nextOf = (page: AskPage) =>
	page.nextBefore === undefined ? {} : ({ next: page.nextBefore } as const);

/**
 * The asks a request finds: the first page once the request changes, and each next one by `more`.
 * What the last request found stays on screen, `fresh` false, while the next one's page is on its way.
 * A page still on its way once the person has searched again, or closed search, is called off, and
 * what it found is dropped: a page of an earlier search never joins a later one's, though the same
 * request is asked for again.
 */
const useFound = (request: Request | null) => {
	const client = useClient();
	const key = request === null ? null : JSON.stringify(request);
	const [found, setFound] = useState<Found | null>(null);
	// The next page on its way, called off with the first page it carries on from.
	const paging = useRef<AbortController | null>(null);

	useEffect(() => {
		if (key === null) {
			return undefined;
		}

		const asking = new AbortController();

		void Effect.runPromiseExit(
			// SAFETY: `key` is the JSON of `request`, the request this search is for.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `key` holds, which this sends as written
			client.list({ ...(JSON.parse(key) as Request), limit: PAGE }),
			{ signal: asking.signal },
		).then((exit) => {
			if (asking.signal.aborted) {
				return;
			}

			if (Exit.isFailure(exit)) {
				setFound({ request: key, items: [], failure: reasonOf(exit.cause) });

				return;
			}

			setFound({ request: key, items: exit.value.items, ...nextOf(exit.value) });
		});

		return () => {
			asking.abort();
			paging.current?.abort();
		};
	}, [key, client]);

	const more = useCallback(() => {
		if (found?.request !== key || found.paging === true || found.next === undefined) {
			return;
		}

		const { request: asked, items, next: before } = found;
		const asking = new AbortController();
		paging.current = asking;
		setFound({ request: asked, items, next: before, paging: true });
		void Effect.runPromiseExit(
			// SAFETY: `asked` is the key the first page was found for, the JSON of its request.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `asked` holds, which this sends as written
			client.list({ ...(JSON.parse(asked) as Request), before, limit: PAGE }),
			{ signal: asking.signal },
		).then((exit) => {
			if (asking.signal.aborted) {
				return;
			}

			if (Exit.isFailure(exit)) {
				setFound({ request: asked, items, next: before, failure: reasonOf(exit.cause) });

				return;
			}

			const held = new Set(items.map(askKey));
			setFound({
				request: asked,
				items: [...items, ...exit.value.items.filter((ask) => !held.has(askKey(ask)))],
				...nextOf(exit.value),
			});
		});
	}, [found, key, client]);

	return key === null
		? { found: null, fresh: false, more }
		: { found, fresh: found?.request === key, more };
};

/**
 * The end of the results, which loads the next page once it is on screen. Each new page draws it
 * anew, and the browser says at once whether it is still on screen, so a short page loads the next.
 */
function Sentinel({ onSeen }: { readonly onSeen: () => void }) {
	const end = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = end.current;

		if (element === null || typeof IntersectionObserver === "undefined") {
			return undefined;
		}

		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				onSeen();
			}
		});

		observer.observe(element);

		return () => observer.disconnect();
	}, [onSeen]);

	return <div ref={end} aria-hidden className="h-px shrink-0" />;
}

const FILTERS: ReadonlyArray<readonly [SearchFilter, string]> = [
	["all", "All"],
	["open", "Open"],
	["closed", "Closed"],
];

/** All | Open | Closed, as EJ6-0 draws it: a track, the choice on a lighter fill. */
function Filters({
	filter,
	onChange,
	wide,
}: {
	readonly filter: SearchFilter;
	readonly onChange: (next: SearchFilter) => void;
	readonly wide: boolean;
}) {
	const name = useId();

	return (
		<fieldset className="flex shrink-0 rounded-[10px] border border-(--loopback-search-track-edge,#ffffff14) bg-(--loopback-search-track,#ffffff0a) p-[3px]">
			<legend className="sr-only">Show</legend>
			{FILTERS.map(([value, label]) => (
				<label
					key={value}
					className={`flex cursor-pointer items-center rounded-lg px-3 text-[15px] leading-[22px] font-medium text-kumo-subtle transition-colors hover:text-kumo-default has-checked:bg-(--loopback-search-on,#ffffff1f) has-checked:text-kumo-default has-focus-visible:outline-2 has-focus-visible:outline-kumo-brand ${
						wide ? "h-8" : "h-[34px]"
					}`}
				>
					<input
						type="radio"
						name={name}
						value={value}
						checked={filter === value}
						onChange={() => onChange(value)}
						className="sr-only"
					/>
					{label}
				</label>
			))}
		</fieldset>
	);
}

/** The project filter's trigger, as EJ6-0 draws "All projects". */
const PROJECTS =
	"flex shrink-0 items-center gap-1.5 rounded-[10px] border border-(--loopback-search-menu-edge,#ffffff1f) px-3 text-[15px] leading-[22px] font-medium text-(--loopback-search-menu-text,#e4e4e7) transition-colors hover:bg-(--loopback-row-hover,#ffffff0d) data-popup-open:bg-(--loopback-row-on,#ffffff17)";

/** A row of the project menu, as the menu beside a plan's Approve sets one. */
const PROJECT_ITEM =
	"flex h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-[16px] leading-6 text-kumo-default focus-visible:outline-solid data-highlighted:bg-(--loopback-menu-on,#ffffff12)";

/** A tick beside the project chosen. */
function Tick() {
	return (
		<svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
			<path
				d="M5 12.5l4.5 4.5L19 7.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * "All projects", or the project chosen, and the menu of every project the inbox and the results
 * know: under the button on a wide screen, a sheet from the foot of a phone's.
 */
function ProjectMenu({
	project,
	projects,
	onChange,
	wide,
}: {
	readonly project: string | undefined;
	readonly projects: ReadonlyArray<string>;
	readonly onChange: (next: string | undefined) => void;
	readonly wide: boolean;
}) {
	const [open, setOpen] = useState(false);
	const label = project ?? "All projects";

	const choices: ReadonlyArray<readonly [string | undefined, string]> = [
		[undefined, "All projects"],
		...projects.map((each) => [each, each] as const),
	];

	if (wide) {
		return (
			<DropdownMenu>
				<DropdownMenu.Trigger>
					<button type="button" className={`${PROJECTS} h-10`}>
						<Characters words={label} />
						<Chevron />
					</button>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
						<DropdownMenu.Popup className="flex max-h-[min(420px,var(--available-height))] min-w-[220px] flex-col overflow-y-auto rounded-[14px] border border-(--loopback-menu-edge,#ffffff26) bg-(--loopback-menu,#26272d) p-2 text-kumo-default shadow-[0_16px_48px_#00000099] ring-0 outline-none">
							<DropdownMenu.RadioGroup
								value={project ?? ""}
								onValueChange={(value: string) => onChange(value === "" ? undefined : value)}
							>
								{choices.map(([value, name]) => (
									<DropdownMenu.RadioItem
										key={value === undefined ? "*" : `project:${value}`}
										value={value ?? ""}
										className={PROJECT_ITEM}
									>
										<Characters words={name} />
										<DropdownMenu.RadioItemIndicator className="flex">
											<Tick />
										</DropdownMenu.RadioItemIndicator>
									</DropdownMenu.RadioItem>
								))}
							</DropdownMenu.RadioGroup>
						</DropdownMenu.Popup>
					</DropdownMenu.Positioner>
				</DropdownMenu.Portal>
			</DropdownMenu>
		);
	}

	return (
		<>
			<button
				type="button"
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => setOpen(true)}
				className={`${PROJECTS} h-[42px]`}
			>
				<Characters words={label} />
				<Chevron />
			</button>
			<BottomSheet menu open={open} onClose={() => setOpen(false)} title="Projects">
				<div className="flex flex-col">
					{choices.map(([value, name]) => (
						<button
							key={value === undefined ? "*" : `project:${value}`}
							type="button"
							aria-pressed={value === project}
							onClick={() => {
								onChange(value);
								setOpen(false);
							}}
							className="flex h-[52px] w-full shrink-0 items-center justify-between gap-3 rounded-[10px] px-3 text-left text-[17px] leading-6 text-kumo-default transition-colors hover:bg-(--loopback-menu-on,#ffffff12)"
						>
							<Characters words={name} />
							{value === project ? <Tick /> : null}
						</button>
					))}
				</div>
			</BottomSheet>
		</>
	);
}

/** A line in parts, the query's words bold: in white where `lit`, as EJ6-0 draws them. */
function Bold({ line, lit = true }: { readonly line: Matched; readonly lit?: boolean }) {
	return placed(line).map((part) =>
		part.hit ? (
			<strong key={part.at} className={`font-bold ${lit ? "text-(--loopback-hit,#ffffff)" : ""}`}>
				<Characters words={part.text} />
			</strong>
		) : (
			<span key={part.at}>
				<Characters words={part.text} />
			</span>
		),
	);
}

/** How a result ended, or "Archived" once the person archived it; an open one, whether it waits. */
function Ending({ ask }: { readonly ask: Ask }) {
	const ending = ask.archivedAt === undefined ? outcomeOf(ask) : "Archived";

	if (ending === null) {
		return <Waiting ask={ask} />;
	}

	return <span className="shrink-0 text-[15px] leading-[22px] text-kumo-subtle">{ending}</span>;
}

/**
 * A result, as EJ6-0 draws one: its kind, its title with the query's words bold, the line that
 * matched, "project · date" and how it ended. On a phone, as ESD-0 draws it: no kind, a rule under
 * each but the last.
 */
function Result({
	ask,
	query,
	selected,
	now,
	wide,
	onOpen,
}: {
	readonly ask: Ask;
	readonly query: string;
	readonly selected: boolean;
	readonly now: number;
	readonly wide: boolean;
	/** The person opens it: its view then marks the words searched for. */
	readonly onOpen: () => void;
}) {
	const me = useMe();
	const id = useId();
	const looked = queryWords(query);
	const line = matchedLine(ask, query, me);

	// Named by its title; its line, place and ending describe it.
	const named = {
		"aria-labelledby": `${id}-title`,
		"aria-describedby": [line === undefined ? null : `${id}-line`, `${id}-meta`]
			.filter((part) => part !== null)
			.join(" "),
	};

	const closed = ask.status === "closed";

	const day = dayLabel(ask.closedAt ?? ask.updatedAt, new Date(now));

	const text = (
		<span className="flex min-w-0 flex-1 flex-col gap-1">
			<span
				id={`${id}-title`}
				className={`text-[17px] leading-[25px] ${
					wide && closed && !selected ? "text-(--loopback-body,#d4d4d8)" : "text-kumo-default"
				}`}
			>
				<Bold line={marked(headline(ask), looked)} lit={wide} />
			</span>
			{line === undefined ? null : (
				<span id={`${id}-line`} className="text-[15px] leading-[22px] text-kumo-subtle">
					<Bold line={line} />
				</span>
			)}
			<span
				id={`${id}-meta`}
				className={`flex items-center justify-between gap-3 ${wide ? "pt-0.5" : ""}`}
			>
				{/* The project in the body's colour, as the list's rows set it apart from when. */}
				<span className="min-w-0 text-[15px] leading-[22px] text-kumo-subtle tabular-nums">
					{ask.project === undefined ? null : (
						<>
							<span className="font-medium text-(--loopback-body,#d4d4d8)">
								<Characters words={ask.project} />
							</span>
							{" · "}
						</>
					)}
					{day}
				</span>
				<Ending ask={ask} />
			</span>
		</span>
	);

	if (!wide) {
		return (
			<li className="border-b border-(--loopback-rule,#ffffff14) last:border-b-0">
				<AskLink ask={ask} onClick={onOpen} {...named} className="flex py-3.5">
					{text}
				</AskLink>
			</li>
		);
	}

	return (
		<li>
			<AskLink
				ask={ask}
				onClick={onOpen}
				{...named}
				aria-current={selected ? "page" : undefined}
				className={`flex gap-3 rounded-xl px-5 py-3.5 transition-colors ${
					selected
						? "bg-(--loopback-row-on,#ffffff17)"
						: "hover:bg-(--loopback-row-hover,#ffffff0d)"
				}`}
			>
				<span
					className={`flex h-[25px] w-5 shrink-0 items-center ${
						closed ? "text-kumo-subtle" : "text-(--loopback-body,#d4d4d8)"
					}`}
				>
					<KindIcon ask={ask} weight={closed ? "regular" : "duotone"} />
				</span>
				{text}
			</AskLink>
		</li>
	);
}

/** The projects of `asks`, each once. */
const projectsOf = (asks: ReadonlyArray<Ask>): ReadonlyArray<string> =>
	asks.flatMap((ask) => (ask.project === undefined ? [] : [ask.project]));

/**
 * Search in the list's place, as EJ6-0 draws it, and on a phone full screen with Cancel, as ESD-0
 * does: the field, All | Open | Closed, the project menu, "N results" and the results. Typing waits
 * WAIT after the last key; a filter or a project searches at once. Results come newest first, a page
 * at a time, the next loading as the end of the results comes on screen: a search by words reads at
 * most the newest 20,000 asks a page, so a page of one may come back empty and carry on. Escape, or
 * Cancel on a phone, closes it.
 */
export function SearchPanel() {
	const { from, close, query, setQuery, setOpened, shown } = use(SearchContext);
	const wide = useWide();
	const inbox = useInbox();
	const now = useNow();
	const { selected } = useNavigation();
	const selectedKey = selected === null ? null : askKey(selected);

	// Every ask the inbox holds, by key: in its lists, or heard of by its feeds past where they stop.
	const held = useMemo(
		() =>
			new Map([
				...inbox.heard,
				...[...inbox.open, ...inbox.recent].map((ask) => [askKey(ask), ask] as const),
			]),
		[inbox],
	);

	const field = useRef<HTMLInputElement>(null);
	const [text, setText] = useState(from.query ?? "");
	const [filter, setFilter] = useState<SearchFilter>(from.filter ?? "all");
	const [project, setProject] = useState<string | undefined>(undefined);
	const request = requestOf(query, filter, project);
	const { found, fresh, more } = useFound(request);
	// Every project the results have brought, kept as they narrow, beside the inbox's.
	const [seen, setSeen] = useState<ReadonlyArray<string>>([]);
	const brought = found === null ? [] : projectsOf(found.items);

	if (brought.some((each) => !seen.includes(each))) {
		setSeen([...new Set([...seen, ...brought])]);
	}

	const projects = [
		...new Set([
			...projectsOf(inbox.open),
			...projectsOf(inbox.recent),
			...seen,
			...(project === undefined ? [] : [project]),
		]),
	].toSorted((a, b) => a.localeCompare(b));

	// Opened, it takes the keys.
	useEffect(() => field.current?.focus(), []);

	// The words typed are searched for once the person stops typing.
	useEffect(() => {
		if (text === query) {
			return undefined;
		}

		const timer = setTimeout(() => setQuery(text), WAIT);

		return () => clearTimeout(timer);
	}, [text, query, setQuery]);

	const clear = () => {
		setText("");
		setQuery("");
		field.current?.focus();
	};

	const box = (
		<div
			className={`flex h-12 min-w-0 items-center gap-2.5 rounded-xl border border-(--loopback-search-field-edge,#ffffff40) bg-(--loopback-search-field,#ffffff0f) px-3.5 text-kumo-subtle ${
				wide ? "shrink-0" : "flex-1"
			}`}
		>
			<Magnifier size={20} stroke={1.9} />
			<input
				ref={field}
				type="search"
				aria-label="Search"
				placeholder="Search"
				value={text}
				maxLength={LIMITS.queryLength}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					// Enter is the field's: ⌘↵ here never makes the open ask's main move.
					if (event.key === "Enter") {
						event.stopPropagation();
					}

					if (event.key !== "Escape") {
						return;
					}

					event.preventDefault();
					close();
				}}
				className="min-w-0 flex-1 bg-transparent text-[17px] leading-6 text-kumo-default caret-kumo-default outline-none placeholder:text-(--loopback-placeholder,#77777c) [&::-webkit-search-cancel-button]:appearance-none"
			/>
			{text === "" ? null : (
				<button
					type="button"
					aria-label="Clear"
					onClick={clear}
					className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-md hover:text-kumo-default"
				>
					<svg aria-hidden width="18" height="18" viewBox="0 0 24 24">
						<path
							d="M7 7l10 10M17 7 7 17"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
						/>
					</svg>
				</button>
			)}
		</div>
	);

	// Each result as its card shows it (`useAskFor`): the inbox's copy where it holds one, which its
	// feeds keep as they hear every reply, snooze and archive; the card's, for the ask it shows; or
	// else as the search found it.
	const results = (found?.items ?? []).map(
		(ask) =>
			held.get(askKey(ask)) ?? (shown !== undefined && askKey(shown) === askKey(ask) ? shown : ask),
	);

	// A page on its way: the request's first, while the last request's results stay, or its next.
	const loading = request !== null && (!fresh || found?.paging === true);
	const failure = fresh ? found?.failure : undefined;

	return (
		<div className={`flex min-h-0 flex-1 flex-col ${wide ? "gap-5 pt-6" : "gap-4 px-3 pt-2"}`}>
			<div className={`flex shrink-0 flex-col ${wide ? "gap-3 px-1" : "gap-4"}`}>
				{wide ? (
					box
				) : (
					<div className="flex items-center gap-3">
						{box}
						<button
							type="button"
							onClick={close}
							className="shrink-0 text-[17px] leading-6 font-medium text-kumo-default"
						>
							Cancel
						</button>
					</div>
				)}
				<div className="flex flex-wrap items-center gap-2">
					<Filters filter={filter} onChange={setFilter} wide={wide} />
					<ProjectMenu project={project} projects={projects} onChange={setProject} wide={wide} />
				</div>
			</div>
			<div
				aria-busy={loading || undefined}
				className={`flex min-h-0 flex-1 flex-col overflow-y-auto pb-6 ${wide ? "" : "-mx-3 px-3"}`}
			>
				{failure === undefined ? null : (
					<p
						role="alert"
						className={`flex items-start gap-2 pb-3 text-[15px] leading-[22px] text-kumo-default ${wide ? "px-5" : ""}`}
					>
						<WarningCircle aria-hidden size={18} className="mt-0.5 shrink-0" />
						The search didn&apos;t load: {failure}
					</p>
				)}
				{request === null || (failure !== undefined && results.length === 0) ? null : loading &&
				  results.length === 0 ? (
					<div className="flex justify-center p-6">
						<Loader />
					</div>
				) : (
					<>
						<p
							className={`text-[15px] leading-[22px] text-kumo-subtle tabular-nums ${
								wide ? "px-5 pb-1.5" : "pb-1"
							}`}
						>
							{Match.value(results.length).pipe(
								Match.when(0, () => "No results"),
								Match.when(1, () => "1 result"),
								Match.orElse((count) => `${count} results`),
							)}
						</p>
						<ol aria-label="Results" className={`flex flex-col ${wide ? "gap-0.5" : ""}`}>
							{results.map((ask) => (
								<Result
									key={askKey(ask)}
									ask={ask}
									query={query}
									selected={askKey(ask) === selectedKey}
									now={now}
									wide={wide}
									onOpen={() => setOpened(ask)}
								/>
							))}
						</ol>
						{!fresh || loading || failure !== undefined || found?.next === undefined ? null : (
							<Sentinel onSeen={more} />
						)}
					</>
				)}
			</div>
		</div>
	);
}
