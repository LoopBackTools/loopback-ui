import type { Mutable } from "./mutable.ts";

/** One line of a diff: unchanged, added or removed, with its number on each side it is on. */
export interface DiffLine {
	readonly kind: "context" | "added" | "removed";
	/** Its number in the old file; none for an added line, or where the diff gave no numbers. */
	readonly old?: number;
	/** Its number in the new file; none for a removed line, or where the diff gave no numbers. */
	readonly new?: number;
	readonly text: string;
	/** That no line break ends it: git's "\ No newline at end of file" follows it. */
	readonly noNewline?: true;
}

/** A run of changed lines and the context around them. */
export interface Hunk {
	/** `@@ -14,9 +14,13 @@`, or empty for changes the diff gave without one. */
	readonly range: string;
	readonly lines: ReadonlyArray<DiffLine>;
}

/** One file's changes. */
export interface DiffFile {
	/** Where the file is now, or where it was for one deleted. */
	readonly path: string;
	/** Where it was, for one renamed. */
	readonly from?: string;
	readonly binary: boolean;
	readonly hunks: ReadonlyArray<Hunk>;
	readonly added: number;
	readonly removed: number;
}

interface Building {
	path: string | undefined;
	from: string | undefined;
	binary: boolean;
	hunks: Array<{ range: string; lines: Array<DiffLine> }>;
}

const RANGE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** A path as git writes it: without its `a/` or `b/`, and nothing for `/dev/null`. */
const pathOf = (raw: string): string | undefined => {
	const path = raw.replace(/\t.*$/, "").trim();

	if (path === "/dev/null") {
		return undefined;
	}

	return path.replace(/^[ab]\//, "");
};

const finish = (file: Building, fallback: string | undefined): DiffFile => {
	const lines = file.hunks.flatMap((hunk) => hunk.lines);

	const finished: Mutable<Pick<DiffFile, "path" | "from">> = {
		path: file.path ?? file.from ?? fallback ?? "",
	};

	if (file.from !== undefined && file.from !== file.path) {
		finished.from = file.from;
	}

	return {
		...finished,
		binary: file.binary,
		hunks: file.hunks.map(({ range, lines: hunkLines }) => ({ range, lines: hunkLines })),
		added: lines.filter((line) => line.kind === "added").length,
		removed: lines.filter((line) => line.kind === "removed").length,
	};
};

/**
 * Reads a unified diff, as `git diff` writes it or as an agent writes one by hand: one file or
 * several, with hunk ranges or without. `filename` names a file the diff itself doesn't. Gives
 * nothing when the text holds no changes it can read, so the caller can show it as it is.
 */
export const parseDiff = (diff: string, filename?: string): ReadonlyArray<DiffFile> => {
	const files: Array<Building> = [];
	let file: Building | undefined;
	let hunk: Building["hunks"][number] | undefined;
	let old = 0;
	let next = 0;
	// How many lines the hunk's range says are still to come on each side. A numbered hunk ends
	// when both run out, so a removed line that starts "--" is never taken for a file's header.
	let oldLeft = 0;
	let newLeft = 0;
	let numbered = false;

	const start = (): Building => {
		const made: Building = {
			path: undefined,
			from: undefined,
			binary: false,
			hunks: [],
		};

		files.push(made);
		file = made;
		hunk = undefined;

		return made;
	};

	const rows = diff.replaceAll("\r\n", "\n").split("\n");

	for (const [at, raw] of rows.entries()) {
		// A hunk is done once its range's lines have all come, though an agent's own hunk may say
		// too few: its lines carry on until something else starts.
		const done = hunk === undefined || !numbered || (oldLeft <= 0 && newLeft <= 0);

		if (raw.startsWith("diff --git ")) {
			const made = start();
			const paths = / a\/(.+) b\/(.+)$/.exec(raw);

			if (paths !== null) {
				made.from = paths[1];
				made.path = paths[2];
			}

			continue;
		}

		// A file's header is "---" over "+++". Inside a hunk that hasn't run its course, the same
		// pair is a removed line starting "--" and an added one starting "++".
		if (raw.startsWith("--- ") && rows[at + 1]?.startsWith("+++ ") === true && done) {
			const current = file !== undefined && file.hunks.length === 0 ? file : start();
			const from = pathOf(raw.slice(4));

			if (from !== undefined) {
				current.from = from;
			}

			continue;
		}

		if (raw.startsWith("+++ ") && file !== undefined && file.hunks.length === 0) {
			const path = pathOf(raw.slice(4));

			if (path !== undefined) {
				file.path = path;
			}

			continue;
		}

		if (file !== undefined && hunk === undefined) {
			if (raw.startsWith("rename from ")) {
				file.from = raw.slice("rename from ".length);
				continue;
			}

			if (raw.startsWith("rename to ")) {
				file.path = raw.slice("rename to ".length);
				continue;
			}

			if (raw.startsWith("Binary files ") || raw === "GIT binary patch") {
				file.binary = true;
				continue;
			}

			if (
				/^(index |similarity index |dissimilarity index |old mode |new mode |new file mode|deleted file mode|copy )/.test(
					raw,
				)
			) {
				continue;
			}
		}

		const range = RANGE.exec(raw);

		if (range !== null) {
			const current = file ?? start();
			old = Number(range[1]);
			oldLeft = range[2] === undefined ? 1 : Number(range[2]);
			next = Number(range[3]);
			newLeft = range[4] === undefined ? 1 : Number(range[4]);
			numbered = true;
			hunk = { range: raw.slice(0, raw.indexOf("@@", 2) + 2), lines: [] };
			current.hunks.push(hunk);
			continue;
		}

		if (raw.startsWith("\\")) {
			// "\ No newline at end of file", after the line it is about.
			const last = hunk?.lines.at(-1);

			if (hunk !== undefined && last !== undefined) {
				hunk.lines[hunk.lines.length - 1] = { ...last, noNewline: true };
			}

			continue;
		}

		const sign = raw.charAt(0);

		if (sign !== "+" && sign !== "-" && sign !== " " && raw !== "") {
			continue;
		}

		if (hunk === undefined) {
			// Changes with no range before them: an agent's hand-written diff. Numbered from nothing.
			if (raw === "") {
				continue;
			}

			const current = file ?? start();
			numbered = false;
			hunk = { range: "", lines: [] };
			current.hunks.push(hunk);
		}

		const text = raw.slice(1);

		if (sign === "+") {
			hunk.lines.push(numbered ? { kind: "added", new: next++, text } : { kind: "added", text });
			newLeft--;
		} else if (sign === "-") {
			hunk.lines.push(numbered ? { kind: "removed", old: old++, text } : { kind: "removed", text });
			oldLeft--;
		} else {
			hunk.lines.push(
				numbered ? { kind: "context", old: old++, new: next++, text } : { kind: "context", text },
			);
			oldLeft--;
			newLeft--;
		}
	}

	const read = files.flatMap((file) => {
		const built = {
			...file,
			// A blank line closing a hunk is the end of the diff, not an unchanged empty line.
			hunks: file.hunks.map((each) => {
				const lines = [...each.lines];

				while (lines.at(-1)?.kind === "context" && lines.at(-1)?.text === "" && lines.length > 0) {
					lines.pop();
				}

				return { ...each, lines };
			}),
		};

		return built.binary || built.hunks.some((each) => each.lines.length > 0) ? [built] : [];
	});

	const single = read.length === 1 ? filename : undefined;

	return read.map((built) => finish(built, single ?? filename));
};

/** Diffs' files as read, by the diff's text and then the filename it was given. */
const read = new Map<string, Map<string | undefined, ReadonlyArray<DiffFile>>>();

/** How many diffs' files are kept: those of the asks on screen, and a few more. */
const KEPT = 32;

/**
 * A diff's files (`parseDiff`), read once for its text however often they are asked for: by its
 * view, by the comments on its lines, and on every keystroke the person types beside it.
 */
export const diffFiles = (diff: string, filename?: string): ReadonlyArray<DiffFile> => {
	let named = read.get(diff);

	if (named === undefined) {
		named = new Map();
		read.set(diff, named);

		if (read.size > KEPT) {
			read.delete(read.keys().next().value ?? diff);
		}
	}

	const kept = named.get(filename);

	if (kept !== undefined) {
		return kept;
	}

	const files = parseDiff(diff, filename);
	named.set(filename, files);

	return files;
};

/**
 * How many unchanged lines of the new file lie between one hunk and the next, as their ranges say:
 * none where either has no range. A range of no lines names the line before where it would be.
 */
export const hiddenBetween = (before: Hunk, after: Hunk): number => {
	const first = RANGE.exec(before.range);
	const second = RANGE.exec(after.range);

	if (first === null || second === null) {
		return 0;
	}

	const [start, count] = [Number(first[3]), first[4] === undefined ? 1 : Number(first[4])];
	const [next, nextCount] = [Number(second[3]), second[4] === undefined ? 1 : Number(second[4])];
	const end = count === 0 ? start : start + count - 1;
	const resumes = nextCount === 0 ? next + 1 : next;

	return Math.max(0, resumes - end - 1);
};

/** Where a file's name starts in its path, so the name can be set apart from its folder. */
export const splitPath = (path: string): { readonly folder: string; readonly name: string } => {
	const slash = path.lastIndexOf("/");

	return slash === -1
		? { folder: "", name: path }
		: { folder: path.slice(0, slash + 1), name: path.slice(slash + 1) };
};
