/**
 * A character a diagram's source spells out by its number or its name, as `#34;` and `#quot;` are
 * `"`; and, so that none is looked for in them, what Mermaid takes out before it reads the rest, and
 * where a colour can end in what looks like one, each as Mermaid 12.3.0 tells it:
 *
 * - the source's front matter, at its start: `---` on a line of its own, indented or not, to the
 *   first `---` on a line of its own indented as it is;
 * - a directive, `%%{init: …}%%`, over as many lines as it runs, or to the source's end where it is
 *   never closed;
 * - a comment, a line of `%%` and more (`%%` alone is none);
 * - a line that gives something its style (`style`, `classDef`), whose colours end in `;`.
 */
const SPELLED =
	/^([^\S\n]*)---[^\S\n]*\n[\s\S]*?\n\1---[^\S\n]*\n|%%\{\s*(?:\w+\s*:|\w+)\s*(?:\w+|(?:(?!\}%%).|\r?\n)*)?\s*(?:\}%%)?|(?<=^|\n)[^\S\n]*%%(?!\{)[^\n]+|(?:style|classDef).*:\S*#.*;|#(\w+);/g;

/** The private-use characters, one of which stands for each spelled character while Mermaid draws. */
const FIRST = 0xe0_00;
const LAST = 0xf8_ff;

/** What stands in for a spelled character in a drawing, each private-use character in it. */
const STANDING = /[-]/g;

/** Each spelling read so far, and the character it spells, or `null` where it spells none. */
const read = new Map<string, string | null>();

/**
 * What a spelling (`quot`, `34`) names, as HTML reads `&quot;` and `&#34;`, which is how Mermaid
 * reads it: one character, or two for the few HTML names that way, or `null` where it names none
 * (`nosuchname`). A number HTML takes for another character (`#128;` is `€`) is that character.
 */
export const spelledAs = (code: string): string | null => {
	const known = read.get(code);

	if (known !== undefined) {
		return known;
	}

	const written = `x&${/^\d+$/.test(code) ? "#" : ""}${code};`;
	const said = new DOMParser().parseFromString(written, "text/html").body.textContent.slice(1);
	const character = Array.from(said).length > 2 ? null : said;
	read.set(code, character);

	return character;
};

/** A source as Mermaid is given it, and the character each stand-in in it stands for. */
export interface StandingIn {
	readonly source: string;
	readonly spelled: ReadonlyMap<string, string>;
}

/**
 * A source with one private-use character in place of each spelled one, one the source doesn't hold
 * (no font draws one). With labels as SVG text, Mermaid reads what is spelled only once it has drawn
 * it all, and by then a flowchart, a class, a state, a requirement, a block, a mindmap, a kanban and
 * a C4 diagram have written `#34;` into the drawing as the words `&#34;`: no quote, and not to be told
 * from an agent's own `#amp;#35;34;`, which is those words, to be read as they stand. So each is put
 * back in the drawing (`putBack`), not undone in it. What stands for a character is there once for
 * each time it was spelled, however Mermaid took it, and the box round it is made for one character.
 * There are 6,400 to stand in; what is left over, and what spells nothing, is Mermaid's to read.
 */
export const standingIn = (source: string): StandingIn => {
	const taken = new Set(source);
	const standsIn = new Map<string, string>();
	const spelled = new Map<string, string>();
	let next = FIRST;

	const replaced = source.replaceAll(SPELLED, (written, _indent, code: string | undefined) => {
		if (code === undefined) {
			return written;
		}

		const known = standsIn.get(code);

		if (known !== undefined) {
			return known;
		}

		while (taken.has(String.fromCharCode(next))) {
			next += 1;
		}

		const character = spelledAs(code);

		if (next > LAST || character === null) {
			return written;
		}

		const standIn = String.fromCharCode(next);
		next += 1;
		spelled.set(standIn, character);
		standsIn.set(code, standIn);

		return standIn;
	});

	return { source: replaced, spelled };
};

/**
 * Text of a drawing with each stand-in as the character it stands for (`standingIn`), once: what it
 * puts back is never read again. A private-use character the source held itself is left as it is.
 */
export const putBack = (text: string, spelled: ReadonlyMap<string, string>): string =>
	spelled.size === 0
		? text
		: text.replaceAll(STANDING, (standIn) => spelled.get(standIn) ?? standIn);
