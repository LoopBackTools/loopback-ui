import type { Change } from "@loopbacktools/client";
import { statementsOf } from "../statements.ts";
import type { Part, Statement, StatementMap } from "../statements.ts";

/**
 * What every family's patch shares: the source an edit is made on and the changes it gathers, a
 * refusal and how it is thrown, and the words a patch says what it did in.
 */

/** A name as a phrase says it: its first line, cut short past 48 characters. */
export const said = (name: string): string => {
	const line = name.split(/\r?\n|<br\s*\/?>/i)[0]?.trim() ?? "";

	return line.length > 48 ? line.slice(0, 48).trimEnd() : line;
};

export const ordinal = (row: number): string => `row ${row + 1}`;

/** Which arrow: its ends, and its place among the arrows between them. */
export interface ArrowRef {
	readonly from: string;
	readonly to: string;
	readonly nth: number;
}

/** What an edit was refused for, thrown inside a patch and answered as its refusal. */
export class Refusal extends Error {
	override readonly name = "Refusal";
}

export const refuse = (reason: string): never => {
	throw new Refusal(reason);
};

/**
 * A change an edit makes, in the order it was made. `arrows` names the arrows the text it puts in
 * draws, as they were before the edit and in order, where it draws any (`linkStyle` numbers them);
 * a change that rewrites exactly one statement and names none draws what that statement drew.
 */
interface Made extends Change {
	readonly order: number;
	readonly arrows?: ReadonlyArray<ArrowRef>;
}

/** How a change is made: the arrows its text draws, and whether it goes before others at its place. */
export interface Making {
	readonly arrows?: ReadonlyArray<ArrowRef>;
	readonly first?: boolean;
}

/** The source an edit is made on, and the changes it gathers. */
export class Text {
	readonly eol: string;
	private readonly gathered: Array<Made> = [];

	constructor(
		readonly source: string,
		readonly map: StatementMap,
	) {
		this.eol = source.includes("\r\n") ? "\r\n" : "\n";
	}

	get statements(): ReadonlyArray<Statement> {
		return this.map.statements;
	}

	textOf(statement: Statement): string {
		return this.source.slice(statement.from, statement.to);
	}

	lineStart(offset: number): number {
		return this.source.lastIndexOf("\n", offset - 1) + 1;
	}

	lineEnd(offset: number): number {
		const newline = this.source.indexOf("\n", offset);
		const end = newline === -1 ? this.source.length : newline;

		return end > 0 && this.source.charAt(end - 1) === "\r" ? end - 1 : end;
	}

	/** The spaces a statement's line starts with. */
	indentOf(statement: Statement): string {
		return /^[ \t]*/.exec(this.source.slice(this.lineStart(statement.from)))?.[0] ?? "";
	}

	/** The indent one step in from `indent`: a tab, or two spaces. */
	inner(indent: string): string {
		return `${indent}${indent.startsWith("\t") ? "\t" : "  "}`;
	}

	/** Whether a statement is the only one on its lines. */
	alone(statement: Statement): boolean {
		return (
			this.source.slice(this.lineStart(statement.from), statement.from).trim() === "" &&
			/^[\s;]*$/.test(this.source.slice(statement.to, this.lineEnd(statement.to)))
		);
	}

	/** The changes made so far, in the order they were made. */
	get made(): ReadonlyArray<Made> {
		return this.gathered;
	}

	change(from: number, to: number, insert: string, making: Making = {}): void {
		const order = making.first === true ? -1 - this.gathered.length : this.gathered.length;

		this.gathered.push(
			making.arrows === undefined
				? { from, to, insert, order }
				: { from, to, insert, order, arrows: making.arrows },
		);
	}

	replace(statement: Statement, text: string, arrows?: ReadonlyArray<ArrowRef>): void {
		this.change(statement.from, statement.to, text, arrows === undefined ? {} : { arrows });
	}

	/** A statement taken away: its lines where it is alone on them, else it and its `;`. */
	remove(statement: Statement): void {
		const { source } = this;

		if (this.alone(statement)) {
			const start = this.lineStart(statement.from);
			const end = this.lineEnd(statement.to);
			const newline = source.indexOf("\n", end);

			if (newline !== -1) {
				this.change(start, newline + 1, "");
			} else {
				this.change(start > 0 ? start - 1 : start, source.length, "");
			}

			return;
		}

		const after = /^[ \t]*;?[ \t]*/.exec(source.slice(statement.to))?.[0] ?? "";
		const rest = source.slice(statement.to + after.length, this.lineEnd(statement.to));

		if (rest.trim() !== "") {
			this.change(statement.from, statement.to + after.length, "");

			return;
		}

		const before =
			/[ \t]*;?[ \t]*$/.exec(source.slice(this.lineStart(statement.from), statement.from))?.[0] ??
			"";

		this.change(statement.from - before.length, statement.to, "");
	}

	/** Lines put on their own after a statement's line, as `lines` are written (with their indent). */
	after(statement: Statement, lines: string, making: Making = {}): void {
		const at = this.lineEnd(statement.to);

		this.change(at, at, `${this.eol}${lines}`, making);
	}

	/** Lines put on their own before a statement's line. */
	before(statement: Statement, lines: string, making: Making = {}): void {
		const at = this.lineStart(statement.from);

		this.change(at, at, `${lines}${this.eol}`, making);
	}

	/** Lines put at the end of the source, after its last line. */
	end(lines: string, making: Making = {}): void {
		const at = this.source.length;
		const ends = this.source.endsWith("\n") || at === 0;

		this.change(at, at, ends ? `${lines}${this.eol}` : `${this.eol}${lines}`, making);
	}

	extend(changes: ReadonlyArray<Change>): void {
		for (const each of changes) {
			this.change(each.from, each.to, each.insert);
		}
	}

	/** The changes, sorted; two that overlap would corrupt the source, so they refuse the edit. */
	changes(): Array<Change> {
		const sorted = [...this.gathered].sort((a, b) => a.from - b.from || a.order - b.order);
		const result: Array<Change> = [];

		for (const each of sorted) {
			const last = result.at(-1);

			// Two lines taken away side by side share a line break where the second is the source's
			// last, unended line, which goes with the line break before it: both go, with every line
			// taken away just before them, and so does the line break before them all, so the source
			// still ends unended.
			if (last !== undefined && each.from < last.to && last.insert === "" && each.insert === "") {
				result.pop();
				let from = last.from;

				for (let before = result.at(-1); before !== undefined && from <= before.to;) {
					if (before.insert !== "" || before.from === before.to) {
						break;
					}

					result.pop();
					from = before.from;
					before = result.at(-1);
				}

				const ending = each.to === this.source.length && !this.source.endsWith("\n");
				const lineBreak = ending && this.source.charAt(from - 1) === "\n";

				if (lineBreak && from - 1 < (result.at(-1)?.to ?? 0)) {
					return refuse("The edit would change one statement twice.");
				}

				result.push({
					from: lineBreak ? from - 1 : from,
					to: Math.max(last.to, each.to),
					insert: "",
				});
				continue;
			}

			if (last !== undefined && each.from < last.to) {
				return refuse("The edit would change one statement twice.");
			}

			if (
				last !== undefined &&
				last.from === each.from &&
				last.to === each.from &&
				each.to === each.from
			) {
				result[result.length - 1] = { ...last, insert: `${last.insert}${each.insert}` };
				continue;
			}

			result.push({ from: each.from, to: each.to, insert: each.insert });
		}

		return result.filter((each) => each.from !== each.to || each.insert !== "");
	}
}

/**
 * The source with changes made: for the checks a patch makes of its own result. Each change's
 * offsets are into the source before any is made, and where one puts text in at the place another
 * starts to take text away, the text put in stays, before what is left.
 */
export const applyChanges = (source: string, changes: ReadonlyArray<Change>): string =>
	[...changes]
		.sort((a, b) => b.from - a.from || b.to - a.to)
		.reduce((made, each) => made.slice(0, each.from) + each.insert + made.slice(each.to), source);

const samePart = (a: Part, b: Part): boolean => JSON.stringify(a) === JSON.stringify(b);

export const declaring = (statement: Statement, part: Part): boolean =>
	statement.declares.some((each) => samePart(each, part));

/** What an edit did: its phrase, and whether it only moved boxes. */
export interface Done {
	readonly says: string;
	readonly move: boolean;
}

/** The statement that declares a part, the first: for a row, a block's `end` too, which is one. */
export const statementOf = (text: Text, part: Part): Statement =>
	statementsOf(text.map, part).find((each) => each.kind !== "close" || part.kind === "row") ??
	refuse(
		`No statement declares ${part.kind} ${"nth" in part ? part.nth + 1 : "id" in part ? part.id : ""}.`,
	);
