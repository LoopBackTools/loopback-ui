/**
 * Text as its lines: none for no text, and no empty line after a final line break. A CRLF ends a
 * line as an LF does.
 */
const linesOf = (text: string): readonly string[] => {
	if (text === "") return [];
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
};

/**
 * The most lines on one side times the other that the middle of an edit is compared over line by
 * line: four million, a table of 16 MB. A larger middle is drawn as every old line removed, then
 * every new one added, which is the same edit, only not the smallest diff of it.
 */
const MOST_COMPARED = 4_000_000;

/** One line of a diff: unchanged, taken away or added. */
type Row = readonly [" " | "-" | "+", string];

/**
 * The middle of an edit, line by line: the lines of the longest run common to both sides (their
 * longest common subsequence) unchanged, every other line of the old side removed and of the new
 * added, each removal before the addition it sits beside.
 */
const middleOf = (old: readonly string[], next: readonly string[]): readonly Row[] => {
	const rows: Row[] = [];
	if (old.length * next.length > MOST_COMPARED) {
		for (const line of old) rows.push(["-", line]);
		for (const line of next) rows.push(["+", line]);
		return rows;
	}
	// longest[i * width + j]: the longest common run of old from line i and next from line j.
	const width = next.length + 1;
	const longest = new Uint32Array((old.length + 1) * width);
	for (let i = old.length - 1; i >= 0; i--) {
		for (let j = next.length - 1; j >= 0; j--) {
			longest[i * width + j] =
				old[i] === next[j]
					? (longest[(i + 1) * width + j + 1] ?? 0) + 1
					: Math.max(longest[(i + 1) * width + j] ?? 0, longest[i * width + j + 1] ?? 0);
		}
	}
	let i = 0;
	let j = 0;
	while (i < old.length && j < next.length) {
		const was = old[i] ?? "";
		const now = next[j] ?? "";
		if (was === now) {
			rows.push([" ", was]);
			i++;
			j++;
		} else if ((longest[(i + 1) * width + j] ?? 0) >= (longest[i * width + j + 1] ?? 0)) {
			rows.push(["-", was]);
			i++;
		} else {
			rows.push(["+", now]);
			j++;
		}
	}
	for (; i < old.length; i++) rows.push(["-", old[i] ?? ""]);
	for (; j < next.length; j++) rows.push(["+", next[j] ?? ""]);
	return rows;
};

/** A hunk's range for one side: where it starts and how many lines, the line before for none. */
const rangeOf = (count: number): string => `${count === 0 ? 0 : 1},${count}`;

/**
 * An edit as a unified diff of one file: the common lines at either end kept as context, the middle
 * diffed line by line (longest common subsequence), so only what changes is marked.
 *
 * It is one hunk of the whole of both sides, numbered from 1 as the strings are, not as the file is:
 * an Edit's strings carry no place in their file, so its lines are drawn unnumbered.
 */
export const replaceDiff = (before: string, after: string, path: string): string => {
	const old = linesOf(before);
	const next = linesOf(after);
	let start = 0;
	while (start < old.length && start < next.length && old[start] === next[start]) start++;
	let end = 0;
	while (
		end < old.length - start &&
		end < next.length - start &&
		old[old.length - 1 - end] === next[next.length - 1 - end]
	) {
		end++;
	}
	const rows: readonly Row[] = [
		...old.slice(0, start).map((line): Row => [" ", line]),
		...middleOf(old.slice(start, old.length - end), next.slice(start, next.length - end)),
		...old.slice(old.length - end).map((line): Row => [" ", line]),
	];
	return [
		`--- a/${path}`,
		`+++ b/${path}`,
		`@@ -${rangeOf(old.length)} +${rangeOf(next.length)} @@`,
		...rows.map(([sign, line]) => `${sign}${line}`),
		"",
	].join("\n");
};
