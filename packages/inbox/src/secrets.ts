/**
 * The one list of the patterns a secret is known by, and the rule that knows a key by what it is made
 * of. The inbox warns of what it finds before a reply goes, and hosted's events Worker replaces it in
 * shared text before that text is stored, so the two never differ on what a secret is. It imports
 * nothing, as it runs in a browser and in a Worker alike.
 *
 * Every pattern reads text in time in proportion to its length, whatever the text: an agent's words
 * reach the inbox, and a pattern that read the same run again from every start in it would freeze the
 * person's tab (200,000 characters of `eyJ-` took seconds). So a repeat that a start inside it could
 * begin again is bounded, or read once from the first start.
 *
 * A pattern's whole match is the secret, or its `secret` group alone, and then what else it reads is
 * what names the secret: `Bearer `, `Basic `, a key's name and its `=` or `:`, a URL's `scheme://`
 * and its `@`. A match whose `secret` group took no part holds none. Where a pattern's shape alone
 * doesn't say, it says what in what it found is the secret: a run of a key's characters that starts
 * with a name and its `=` holds the key after them, and a webhook's link ends before the punctuation
 * that ends the sentence. A name's prefix alone, as "an sk_live_ key" says one, isn't a key: eight
 * characters at least must follow it.
 *
 * Remove it closes up what it takes out, so a key typed hard against the word or link beside it can,
 * taken out alone, join its neighbours into a key or bare one that its neighbour hid. The run between
 * spaces around each place it closes up is read again for those, and they go with it, for Remove it
 * and redaction alike, so one press clears them. Two can still need another press: a run past what is
 * read again in all, a sixteenth of the text's length and 16,384 characters, and a private key's
 * first line, which holds spaces.
 */

/**
 * What shows a secret is one: its own `shape`, as a key's prefix and its length do, or only the words
 * around it that `name` it, as a key's name, `Bearer ` and `Basic ` do. The inbox warns of a key's
 * own shape alone, as the same words name no secret as often as one ("Tokens: 1500 used",
 * `const token = getToken();`); redaction replaces both.
 */
type Known = "shape" | "name";

/**
 * A secret's stretch of text: where it starts and ends, and how many of its first characters are a
 * name it was given to (`STRIPE_KEY=`), which stays where nothing would join it to more (`secretsIn`).
 */
interface Stretch {
	readonly start: number;
	readonly end: number;
	readonly name: number;
}

/**
 * Where a pattern's shape alone doesn't say, what in what it found is the secret, as a stretch of
 * that, or nothing where it holds none.
 */
type Within = (found: string) => Stretch | undefined;

/** A git commit's id, forty lowercase hex characters: long and random, and no secret. */
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * Whether a run holds what a key holds and a name or a path doesn't: 12 characters or more with no
 * `/`, `_` or `-` among them, mixing letters and digits.
 */
const keyLike = (run: string): boolean =>
	run
		.split(/[/_-]/)
		.some((piece) => piece.length >= 12 && /[A-Za-z]/.test(piece) && /[0-9]/.test(piece));

/** How many bits a character of `run` carries, by how often each of its characters comes up. */
const entropy = (run: string): number => {
	const counts = new Map<string, number>();

	for (const character of run) {
		counts.set(character, (counts.get(character) ?? 0) + 1);
	}

	let bits = 0;

	for (const count of counts.values()) {
		const share = count / run.length;
		bits -= share * Math.log2(share);
	}

	return bits;
};

/**
 * Whether a run of a key's characters reads as a key by what it is made of: not a git commit's id,
 * holding what a key holds, and carrying 3.5 bits a character or more.
 */
const readsAsKey = (run: string): boolean =>
	!COMMIT.test(run) && keyLike(run) && entropy(run) >= 3.5;

/** A name and the `=` that gives it a value, as `.env` and a shell write one: `STRIPE_KEY=`. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The key in a run of 32 or more of a key's characters that reads as one: all of the run, the name
 * and its `=` it starts with being the name it was given to, as `_` and `=` are a key's characters
 * and so join `STRIPE_KEY=` to its key. An `=` with nothing after it but more `=` is base64's padding,
 * not a name's, and a name that reads as a key on its own is the key's, as what Remove it left of it
 * would warn again.
 */
const keyIn = (run: string): Stretch | undefined => {
	if (!readsAsKey(run)) {
		return undefined;
	}

	const name = NAME.exec(run)?.[0] ?? "";
	const given = /[^=]/.test(run.slice(name.length));
	const nameIsKey = name.length >= 32 && readsAsKey(name);

	return { start: 0, end: run.length, name: given && !nameIsKey ? name.length : 0 };
};

/** Punctuation that ends a sentence or a clause, where it touches a link, rather than the link. */
const SENTENCE = ".,;:!?";

/** How many times `character` comes up in `text`. */
const countOf = (text: string, character: string): number => text.split(character).length - 1;

/**
 * A link to the next space, less the punctuation that ends it and not the link: a run at its end of
 * full stops, commas, `;`, `:`, `!` and `?`, and of `)` and `]` that nothing in the link opens, as
 * a markdown link's address closes. What rides on the link before that is its own, and stays with it.
 */
const linkIn = (link: string): Stretch => {
	// How many more `)` and `]` the link closes than it opens: so many at its end are left off.
	let parens = countOf(link, ")") - countOf(link, "(");
	let brackets = countOf(link, "]") - countOf(link, "[");
	let end = link.length;

	while (end > 0) {
		const last = link.charAt(end - 1);

		if (SENTENCE.includes(last)) {
			end -= 1;
		} else if (last === ")" && parens > 0) {
			parens -= 1;
			end -= 1;
		} else if (last === "]" && brackets > 0) {
			brackets -= 1;
			end -= 1;
		} else {
			break;
		}
	}

	return { start: 0, end, name: 0 };
};

/**
 * Each pattern, what shows the secret it finds is one, and, where its shape alone doesn't say, what
 * in what it found is the secret.
 */
const SECRET_PATTERNS: ReadonlyArray<readonly [Known, RegExp, Within?]> = [
	// A private key, PEM's or PGP's, from its first line to an END line of its own kind, or to the end
	// where it was cut short before one.
	[
		"shape",
		/-----BEGIN [A-Z ]*PRIVATE KEY(?<block> BLOCK)?-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY\k<block>-----|[\s\S]*)/g,
	],
	// A JWT: a JSON header, a payload and a signature, base64url; or, unsigned (`alg: none`), a JSON
	// header and payload and no signature. Read from the first `eyJ` in a run of base64url, as the last
	// branch takes the rest of the run when it holds no JWT: every later `eyJ` in it, as after each
	// `-`, ends at the same `.` and would fail as the first did, so none is read again.
	[
		"shape",
		/\b(?:(?<secret>eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.)|eyJ[A-Za-z0-9_-]*)/dg,
	],
	// A Slack or a Discord webhook's address, which lets anyone holding it post: Discord's with its
	// API's version in it or without. The address is the secret, so all of the link is, to the next
	// space: what rides on it past where its path stops (a `?`, a `.`, a `#`) goes with it, rather than
	// being left on its own to read as a key, but not the punctuation that ends the sentence or the
	// markdown around it (`linkIn`). Nothing follows the run to the space, so a start that reaches it
	// never fails and reads nothing again.
	[
		"shape",
		/\bhttps:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+\S*/g,
		linkIn,
	],
	[
		"shape",
		/\bhttps:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+\S*/g,
		linkIn,
	],
	// Credentials in a URL, `scheme://user:password@host`: the user possibly empty, and the password
	// anything but a space or an @. Read back from each `@`, which no password holds, so a run is read
	// once: read forward from each scheme, the next 256 characters were read again from each.
	["shape", /(?<=\b[a-z][a-z0-9+.-]{0,31}:\/\/(?<secret>[^\s:@/]{0,256}:[^\s@]{1,256}))@/dgi],
	// OpenAI's and Anthropic's `sk-…` keys; Stripe's secret and restricted keys, and a webhook signing
	// secret, Stripe's or Svix's.
	["shape", /\bsk-[A-Za-z0-9_-]{20,}/g],
	["shape", /\b[rs]k_(?:live|test)_[A-Za-z0-9]{8,}/g],
	["shape", /\bwhsec_[A-Za-z0-9+/=]{8,}/g],
	// GitHub's personal, OAuth, user, server and refresh tokens, and its fine-grained personal ones.
	["shape", /\bgh[pousr]_[A-Za-z0-9]{8,}/g],
	["shape", /\bgithub_pat_[A-Za-z0-9_]{8,}/g],
	// GitLab's personal tokens, npm's tokens, and Slack's bot, user, app and refresh tokens.
	["shape", /\bglpat-[A-Za-z0-9_-]{20,}/g],
	["shape", /\bnpm_[A-Za-z0-9]{36}\b/g],
	["shape", /\bxox[abprs]-[A-Za-z0-9-]{8,}/g],
	// An AWS access key's id, a long-lived one's or a session's, and a Google API key.
	["shape", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
	["shape", /\bAIza[0-9A-Za-z_-]{35}/g],
	// A bearer token: one with a digit in it, so "Bearer authentication" is left alone.
	["name", /\bBearer\s+(?=[A-Za-z0-9._~+/-]*\d)(?<secret>[A-Za-z0-9._~+/-]{8,}=*)/dgi],
	// HTTP Basic credentials, base64, after `Basic` in any case: with two capitals in them, so "Basic
	// authentication" is left alone. The word's cases are spelled out, as an `i` flag would read any
	// letter as a capital.
	[
		"name",
		/\b[Bb][Aa][Ss][Ii][Cc]\s+(?=(?:[a-z0-9+/]{0,200}[A-Z]){2})(?<secret>[A-Za-z0-9+/]{12,}={0,2})/dg,
	],
	// A value given to a password, secret, token or key, by a name that holds the word, as
	// `aws_secret_access_key`, `SECRET_KEY`, `AccountKey` or `private_key` do, quoted as JSON or YAML
	// has it or not. The match starts at the word, so what comes before it in the name costs no tries.
	[
		"name",
		/(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|account[_-]?key|private[_-]?key)[\w.-]{0,32}["']?\s*[:=]\s*(?<secret>\S+)/dgi,
	],
	// A key by what it is made of: a run of 32 or more of a key's characters that reads as one, less a
	// name and its `=` it starts with. A link is taken whole by the first branch, which holds no
	// secret, as its paths and ids are long runs that aren't keys, and a run stops where a link starts.
	["shape", /https?:\/\/\S+|(?<secret>(?:(?!https?:\/\/\S)[A-Za-z0-9+/=_-]){32,})/dg, keyIn],
];

// A `secret` group is read through the `d` flag's indices. A pattern with one and no flag would find
// nothing and say nothing of it, so the list refuses to load instead.
for (const [, pattern] of SECRET_PATTERNS) {
	if (pattern.source.includes("(?<secret>") && !pattern.hasIndices) {
		throw new Error(`The secret pattern /${pattern.source}/ has a secret group but no d flag.`);
	}
}

/**
 * Who reads text for secrets: the inbox's `warning`, which reads a key's own shape alone, or
 * `redaction`, which reads every pattern. Each takes the same stretch of a match, the secret, and
 * leaves what names it, so the warning's Remove it takes out what redaction would replace: from a
 * URL, its user and password, keeping `scheme://` and the `@` that keep the host apart from them.
 */
type Reader = "warning" | "redaction";

/**
 * Where `match` found a secret, or nothing: all of it where its pattern has no `secret` group, else the
 * group, and nothing where the group took no part. Then, where its pattern says what in that is the
 * secret (`within`), that, or nothing where it says it holds none.
 */
const stretchOf = (match: RegExpExecArray, within: Within | undefined): Stretch | undefined => {
	const whole: readonly [number, number] = [match.index, match.index + match[0].length];
	const named = match.groups !== undefined && Object.hasOwn(match.groups, "secret");
	const found = named ? match.indices?.groups?.secret : whole;

	if (found === undefined) {
		return undefined;
	}

	const [start, end] = found;

	const secret =
		within === undefined
			? { start: 0, end: end - start, name: 0 }
			: within(match.input.slice(start, end));

	return secret === undefined
		? undefined
		: { start: start + secret.start, end: start + secret.end, name: secret.name };
};

/** A key's character, of the runs the rule that knows a key by what it is made of reads. */
const KEY_CHARACTER = /[A-Za-z0-9+/=_-]/;

/** Every stretch the patterns `known` by what is `known` find in `text`, in no order. */
const foundIn = (text: string, known: Known): Array<Stretch> => {
	const found: Array<Stretch> = [];

	for (const [tag, pattern, within] of SECRET_PATTERNS) {
		if (tag !== known) {
			continue;
		}

		for (const match of text.matchAll(pattern)) {
			const stretch = stretchOf(match, within);

			if (stretch !== undefined) {
				found.push(stretch);
			}
		}
	}

	return found;
};

/**
 * `stretches` in order, those that overlap or meet as one, which keeps the name the first of them
 * leaves unless another starts inside it.
 */
const merged = (
	stretches: ReadonlyArray<Stretch>,
): Array<{ start: number; end: number; name: number }> => {
	const one: Array<{ start: number; end: number; name: number }> = [];

	for (const each of stretches.toSorted((a, b) => a.start - b.start)) {
		const last = one.at(-1);

		if (last !== undefined && each.start <= last.end) {
			last.name = each.start < last.start + last.name ? 0 : last.name;
			last.end = Math.max(last.end, each.end);
		} else {
			one.push({ ...each });
		}
	}

	return one;
};

/**
 * Where `pattern` next matches in `text` from a place, asked of places in order: the text is read
 * once, forward, as a place before the last match found has that match as its own.
 */
const nextIn = (text: string, pattern: RegExp): ((from: number) => number) => {
	let found = -1;

	return (from) => {
		if (from > found) {
			const next = new RegExp(pattern.source, "g");
			next.lastIndex = from;
			found = next.exec(text)?.index ?? text.length;
		}

		return found;
	};
};

/**
 * Every secret in `text` known by its own shape, in order, with the name it was given to that stays:
 * stretches that overlap or meet are one. The name the first of them leaves stays unless another
 * starts inside it, a key's character follows the stretch, an `@` does before the next space, or
 * another stretch ends after the last space before it. Taken out, a secret beside it would leave the
 * name joined to more, to read as a key again, or short enough for credentials in a URL, which end at
 * an `@`, to be read in it.
 */
const keysIn = (text: string): ReadonlyArray<Stretch> => {
	const stopFrom = nextIn(text, /[\s@]/);
	const spaceFrom = nextIn(text, /\s/);
	// Where the stretch before ends, or -1 before the first.
	let before = -1;

	return merged(foundIn(text, "shape")).map(({ start, end, name }) => {
		const stays =
			name > 0 &&
			!KEY_CHARACTER.test(text.charAt(end)) &&
			text.charAt(stopFrom(end)) !== "@" &&
			(before === -1 || spaceFrom(before) < start);

		before = end;

		return { start, end, name: stays ? name : 0 };
	});
};

/**
 * How many characters of what Remove it would leave of `text` it may read again: a sixteenth of the
 * text's length and 16,384 more. A reply is read again until nothing more is found, however deep its
 * joins go, unless the runs around them are longer than this; and no text built to be read again
 * costs more than a sixteenth of a reading more, and a few milliseconds.
 */
const rereadFor = (text: string): number => (text.length >>> 4) + 16_384;

/** The index of the first of `keys`, in order, that ends at `at` or after it, or `keys.length`. */
const firstEndingFrom = (keys: ReadonlyArray<Stretch>, at: number): number => {
	let low = 0;
	let high = keys.length;

	while (low < high) {
		const middle = (low + high) >>> 1;

		if ((keys[middle]?.end ?? at) < at) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}

	return low;
};

/**
 * `keys` with `found` taken as well, both in order, as `merged` would make them one, and those of the
 * result that `found` reached. Only the keys around `found` are read, so a few found among many keys
 * cost little.
 */
const takenWith = (keys: ReadonlyArray<Stretch>, found: ReadonlyArray<Stretch>) => {
	const first = found[0];
	const last = found.at(-1);

	if (first === undefined || last === undefined) {
		return { keys: keys.slice(), fresh: [] };
	}

	// The keys that could overlap or meet one found: from the first that ends at the first found's
	// start, up to the first that starts after the last found's end.
	const low = firstEndingFrom(keys, first.start);
	let high = low;

	while ((keys[high]?.start ?? Number.POSITIVE_INFINITY) <= last.end) {
		high += 1;
	}

	const one: Array<{ start: number; end: number; name: number }> = [];
	const reached: Array<boolean> = [];
	let index = low;
	let next = 0;

	while (index < high || next < found.length) {
		const key = index < high ? keys[index] : undefined;
		const more = found[next];
		const isFound = more !== undefined && (key === undefined || more.start < key.start);
		const each = isFound ? more : key;

		if (each === undefined) {
			break;
		}

		if (isFound) {
			next += 1;
		} else {
			index += 1;
		}

		const before = one.at(-1);

		if (before !== undefined && each.start <= before.end) {
			before.name = each.start < before.start + before.name ? 0 : before.name;
			before.end = Math.max(before.end, each.end);
			reached[one.length - 1] = (reached[one.length - 1] ?? false) || isFound;
		} else {
			one.push({ start: each.start, end: each.end, name: each.name });
			reached.push(isFound);
		}
	}

	return {
		keys: keys.slice(0, low).concat(one, keys.slice(high)),
		fresh: one.filter((_, at) => reached[at] ?? false),
	};
};

/**
 * A space, a tab or a line break: what ends a run read again (`runFrom` reads the same). A run goes on
 * over any other space a pattern reads as one, so it is read in the run as in the text.
 */
const SPACE = /[\t-\r ]/g;

/** Where in `text` the first space, tab or line break at `at` or after it is, or the text's end. */
const spaceFrom = (text: string, at: number): number => {
	SPACE.lastIndex = at;

	return SPACE.exec(text)?.index ?? text.length;
};

/**
 * Where in `text` the run that ends at `at` starts, after the space, tab or line break before it or at
 * the start, or -1 where it is longer than `limit`.
 */
const runFrom = (text: string, at: number, limit: number): number => {
	let from = at;

	while (from > 0 && at - from <= limit) {
		const code = text.charCodeAt(from - 1);

		if (code === 32 || (code >= 9 && code <= 13)) {
			break;
		}

		from -= 1;
	}

	return at - from > limit ? -1 : from;
};

/**
 * A run of `text`, from a space to a space, by where it starts and ends and the indexes in `keys` of
 * the first key inside it and of the first after it.
 */
type Run = readonly [from: number, to: number, first: number, last: number];

/**
 * The run around where Remove it closes up `text` once it takes `place`, `keys[index]`: back to the
 * space before it and on to the space after, past a space inside a key it takes, as a private key's
 * lines hold one. It starts at -1 where it reaches back further than `limit`.
 */
const runAround = (
	text: string,
	keys: ReadonlyArray<Stretch>,
	index: number,
	place: Stretch,
	limit: number,
): Run => {
	let from = runFrom(text, place.start + place.name, limit);
	let first = index;

	for (
		let before = keys[first - 1];
		from !== -1 && before !== undefined && before.end >= from;
		before = keys[first - 1]
	) {
		first -= 1;

		if (before.start + before.name < from) {
			from = runFrom(text, before.start + before.name, limit);
		}
	}

	let to = spaceFrom(text, place.end);
	let last = index + 1;

	for (
		let after = keys[last];
		after !== undefined && after.start + after.name <= to;
		after = keys[last]
	) {
		last += 1;

		if (after.end > to) {
			to = spaceFrom(text, after.end);
		}
	}

	return [from, to, first, last];
};

/** How many characters of `run` Remove it leaves, of those `keys` doesn't take. */
const keptOf = (keys: ReadonlyArray<Stretch>, [from, to, first, last]: Run): number => {
	let size = to - from;

	for (let index = first; index < last; index += 1) {
		const key = keys[index];
		size -= key === undefined ? 0 : key.end - key.start - key.name;
	}

	return size;
};

/**
 * What Remove it would leave of each of `runs` of `text`, one to a line, `size` characters in all, and
 * where in `text` each of its characters was, or -1 for a line's end.
 */
const leftOf = (
	text: string,
	keys: ReadonlyArray<Stretch>,
	runs: ReadonlyArray<Run>,
	size: number,
) => {
	let left = "";
	const was = new Int32Array(size + runs.length);
	let length = 0;

	for (const [from, to, first, last] of runs) {
		for (let index = first, at = from; at < to; index += 1) {
			const key = index < last ? keys[index] : undefined;
			const upTo = key === undefined ? to : key.start + key.name;

			left += text.slice(at, upTo);

			for (let character = at; character < upTo; character += 1) {
				was[length] = character;
				length += 1;
			}

			at = key === undefined ? to : key.end;
		}

		left += "\n";
		was[length] = -1;
		length += 1;
	}

	return { left, was };
};

/**
 * Every key Remove it takes out of `text` in one press, in order, with the name it was given to that
 * stays: those `keysIn` reads, and those that taking them out would join or bare. A key typed hard
 * against the word or link beside it is read on its own, so taking it out alone joins its neighbours,
 * which can read as a key (a JWT's start and its signature, either side of a webhook signing secret),
 * or bares one its neighbour hid (a webhook's address or credentials in a URL, which no word boundary
 * or scheme in reach started, after a key; a link's path, once a token took its `https`).
 *
 * So what Remove it would leave around each place it closes up, from the space before to the space
 * after, is read again, and each key found there is taken from `text` too, with all it spans, and read
 * around in turn, until nothing more is found. Only those runs change, and every pattern but a private
 * key's reads within one run, as a key's name does: so this takes what the next presses would, but a
 * private key's first line, which holds spaces. A run longer than what is left of `rereadFor` isn't
 * read again. A name found again stays as it does in what was left, but where a key taken before
 * starts inside it (`merged`).
 */
const keysToTakeIn = (text: string): ReadonlyArray<Stretch> => {
	let keys: ReadonlyArray<Stretch> = keysIn(text);
	// The keys Remove it takes, or now takes more of, whose places are read around next.
	let fresh = keys;
	let budget = rereadFor(text);

	while (fresh.length > 0) {
		const runs: Array<Run> = [];
		let size = 0;
		// Where the last run read around ends, and the index in `keys` of the key read around.
		let reached = -1;
		let index = 0;

		for (const place of fresh) {
			while (index < keys.length && keys[index] !== place) {
				index += 1;
			}

			if (budget === 0 || place.start + place.name < reached) {
				continue;
			}

			const run = runAround(text, keys, index, place, budget);
			const [from, to, first, last] = run;
			const kept = from === -1 ? Number.POSITIVE_INFINITY : keptOf(keys, run);
			reached = to;

			// A run that is a key's name and nothing more reads as no key: a name stays only where it
			// reads as none on its own, and a key that starts where it does goes with it (`keysIn`).
			const alone = last - first === 1 && keys[first]?.start === from && keys[first]?.end === to;

			if (kept > 0 && kept <= budget && !alone) {
				budget -= kept;
				size += kept;
				runs.push(run);
			}
		}

		if (runs.length === 0) {
			break;
		}

		const { left, was } = leftOf(text, keys, runs, size);

		const more = keysIn(left).map(({ start, end, name }) => ({
			start: was[start] ?? 0,
			end: (was[end - 1] ?? 0) + 1,
			name,
		}));

		if (more.length === 0) {
			break;
		}

		({ keys, fresh } = takenWith(keys, more));
	}

	return keys;
};

/**
 * Every stretch of `text` that `reader` reads as a secret, by where it starts and ends, in order:
 * stretches that overlap or meet are one, and each key that taking them out would join or bare is
 * taken too (`keysToTakeIn`). Whether a name stays is decided once, for the secrets known by their own
 * shape: redaction, which reads the words that name a secret too, takes a name only where one of those
 * reaches into it, so it replaces all that the warning's Remove it takes.
 */
const secretsIn = (text: string, reader: Reader): ReadonlyArray<readonly [number, number]> => {
	const keys = keysToTakeIn(text);

	if (reader === "warning") {
		return keys.map(({ start, end, name }) => [start + name, end]);
	}

	const named = foundIn(text, "name").toSorted((a, b) => a.start - b.start);
	// The furthest a stretch that a name's words find reaches, of those that start before where it is.
	let reach = -1;
	let at = 0;

	const decided = keys.map(({ start, end, name }) => {
		let next = named[at];

		while (next !== undefined && next.start < start + name) {
			reach = Math.max(reach, next.end);
			at += 1;
			next = named[at];
		}

		return { start: name > 0 && reach > start ? start : start + name, end, name: 0 };
	});

	return merged([...decided, ...named]).map(({ start, end }) => [start, end]);
};

/** `text` with `replacement` in place of each of `stretches`. */
const replaced = (
	text: string,
	stretches: ReadonlyArray<readonly [number, number]>,
	replacement: string,
): string => {
	let kept = "";
	let from = 0;

	for (const [start, end] of stretches) {
		kept += `${text.slice(from, start)}${replacement}`;
		from = end;
	}

	return `${kept}${text.slice(from)}`;
};

/**
 * Whether text holds a key known by its own shape, which the inbox warns of before a reply goes:
 * - anywhere in it, links included: a private key, PEM's or PGP's; a JWT; a Slack or Discord
 *   webhook's address; credentials in a URL; an `sk-` key; a Stripe key or webhook signing secret; a
 *   GitHub, GitLab, npm or Slack token; an AWS access key's id; or a Google API key;
 * - or, outside a link, a run of 32 or more of a key's characters (`[A-Za-z0-9+/=_-]`) that holds 12
 *   or more in a row with no `/`, `_` or `-`, mixing letters and digits, and carries 3.5 bits a
 *   character or more. A git commit's id, forty lowercase hex characters, is not one.
 *
 * So a branch, a path, a variable's name or a dashboard's link reads as the words it is, and so do
 * words that only name a secret, as a key's name, `Bearer` and `Basic` do: `redactSecrets` reads
 * those too. What Remove it takes is read again only for what taking it out would join or bare, so
 * one reading says whether there is any.
 */
export const looksLikeSecret = (text: string): boolean => keysIn(text).length > 0;

/**
 * `text` with every secret replaced with `replacement`, once where secrets overlap or meet: each
 * key `looksLikeSecret` reads, and each value only the words around it name, a key's name, `Bearer `
 * or `Basic `. What names a secret stays: `Bearer `, `Basic `, a key's name and its `=` or `:`, the
 * key's own run too (`STRIPE_KEY=`), a URL's `scheme://` and its `@`. A Slack or Discord webhook's
 * address is replaced whole, to the next space, less the punctuation that ends the sentence or the
 * markdown around it. A key typed hard against the word or link beside it is replaced with what
 * Remove it would take with it: what taking it out alone would join into a key, or bare. Hosted's
 * events Worker scrubs shared text with it, `[redacted]` for each secret.
 */
export const redactSecrets = (text: string, replacement: string): string =>
	replaced(text, secretsIn(text, "redaction"), replacement);

/**
 * `text` with each secret `looksLikeSecret` warns of taken out, as `redactSecrets` would replace it,
 * and the spaces it leaves closed up: what is left of a reply once the person takes a pasted key out
 * of it. From a URL, that is its user and password: `scheme://` and the `@` stay, so the host's run
 * doesn't join the `//`. From a run that starts with a key's name and its `=`, it is the key after
 * them: `STRIPE_KEY=` stays. From a Slack or Discord webhook's address, it is all of the link, to the
 * next space, less a full stop, a comma or a markdown link's `)` that ends it. Only what the warning
 * read goes, and with a key typed hard against the word or link beside it, what taking it out alone
 * would join into a key, or bare, so one press clears it, but where what it leaves isn't read again
 * (`keysToTakeIn`): a run past a sixteenth of the text's length and 16,384 characters read again in
 * all, or a private key's first line, which holds spaces.
 */
export const withoutSecrets = (text: string): string =>
	replaced(text, secretsIn(text, "warning"), "")
		.replaceAll(/[ \t]{2,}/g, " ")
		.replaceAll(/[ \t]+$/gm, "")
		.trim();
