import { SAMPLES } from "./diagram-samples.ts";

/** A name of many words, and one of a single word that has to break somewhere. */
const PHRASE = "Every webhook Stripe sends again after its first attempt has failed";
const WORD = "reconciliationOfIncomingPaymentWebhooksWithTheLedger";

/**
 * What is renamed in each type's sample, by what it is called there: a phrase, a word, or both. A chart's
 * numbers are long ones too.
 */
const RENAMED: ReadonlyMap<string, ReadonlyArray<readonly [from: string, to: string]>> = new Map([
	[
		"flowchart-v2",
		[
			['"webhooks<br>Worker"', `"${PHRASE}<br>Worker"`],
			['"retrier<br>Worker"', `"${WORD}<br>Worker"`],
			["[Billing Worker]", `["${PHRASE}"]`],
			["|on failure|", `|${PHRASE}|`],
		],
	],
	[
		"flowchart-elk",
		[
			["[Start]", `[${PHRASE}]`],
			["[Queue]", `[${WORD}]`],
			["|yes|", `|${PHRASE}|`],
		],
	],
	[
		"classDiagram",
		[
			["+apply() bool", `+${WORD}() bool`],
			[": apply", `: ${PHRASE}`],
			["class Ledger", `class Ledger["${PHRASE}"]`],
			["namespace Billing", `namespace ${WORD}`],
		],
	],
	[
		"stateDiagram",
		[
			[": on failure", `: ${PHRASE}`],
			["  Applied --> [*]", `  Applied --> [*]\n  Waiting : ${PHRASE}\n  Attempt : ${WORD}`],
		],
	],
	[
		"er",
		[
			[": places", `: "${PHRASE}"`],
			["string name", `string ${WORD}`],
		],
	],
	[
		"architecture",
		[
			["[webhooks]", `[${PHRASE}]`],
			["[LEDGER]", `[${WORD}]`],
			["[Billing]", `[${PHRASE}]`],
		],
	],
	[
		"requirement",
		[
			["Retry failed webhooks.", PHRASE],
			["element retrier", `element ${WORD}`],
			["\n  retrier -", `\n  ${WORD} -`],
		],
	],
	[
		"c4",
		[
			['"Billing API"', `"${PHRASE}"`],
			['"Takes payments"', `"${WORD}"`],
			['"Uses"', `"${PHRASE}"`],
		],
	],
	[
		"mindmap",
		[
			["Backoff", PHRASE],
			["Dead letters", WORD],
		],
	],
	[
		"usecase",
		[
			['"Refund"', `"${PHRASE}"`],
			["--> Pay", `--> "${WORD}"`],
		],
	],
	[
		"swimlane",
		[
			["[Send webhook]", `[${PHRASE}]`],
			["[Retry]", `[${WORD}]`],
			["subgraph Stripe", `subgraph s1 [${PHRASE}]`],
		],
	],
	[
		"agentflow",
		[
			["[Plan]", `[${PHRASE}]`],
			["[Done]", `[${WORD}]`],
		],
	],
	[
		"sequence",
		[
			["S as Stripe", `S as ${PHRASE}`],
			["L as LEDGER", `L as ${WORD}`],
			["POST /webhook", PHRASE],
			[": apply", `: ${WORD}`],
			["alt failed", `alt ${PHRASE}`],
			["retried with backoff", PHRASE],
		],
	],
	[
		"gantt",
		[
			["Server and agent text", PHRASE],
			["Editing", WORD],
			["section UI", `section ${PHRASE}`],
		],
	],
	[
		"pie",
		[
			["Dead-lettered", PHRASE],
			["Retrying", WORD],
			['" : 86', '" : 1250000'],
			['" : 10', '" : 12345.678'],
		],
	],
	[
		"xychart",
		[
			["[mon, tue, wed]", `["${PHRASE}", ${WORD}, wed]`],
			['"Retries" 0 --> 100', `"${PHRASE}" -12345.678 --> 1250000`],
			["bar [12, 40,", "bar [-12345.678, 1250000,"],
		],
	],
	[
		"quadrantChart",
		[
			["quadrant-1 Expand", `quadrant-1 ${PHRASE}`],
			["Campaign A", PHRASE],
			["Campaign B", WORD],
			["High Reach", PHRASE],
			["[0.3, 0.6]", "[0.31234567, 0.61234567]"],
		],
	],
	[
		"sankey",
		[
			["Retried,Dead letters", `Retried,${PHRASE}`],
			["Webhooks,Applied,86", `Webhooks,${WORD},1250000`],
			["Webhooks,Retried,14", "Webhooks,Retried,12345.678"],
		],
	],
	[
		"radar",
		[
			['"Speed"', `"${PHRASE}"`],
			['"Plan A"', `"${WORD}"`],
			["{1, 2, 3}", "{1250000, 12345.678, 3}"],
		],
	],
	[
		"treemap",
		[
			['"Webhooks"', `"${PHRASE}"`],
			['"Docs"', `"${WORD}"`],
			['"Other"', `"${PHRASE}"`],
			[": 50", ": 50000.125"],
			[": 30", ": 30000.125"],
			[": 20", ": 20000.125"],
		],
	],
	[
		"packet",
		[
			["Source Port", PHRASE],
			["Sequence Number", WORD],
		],
	],
	[
		"journey",
		[
			["Enter card", PHRASE],
			["Confirm", WORD],
			["section Checkout", `section ${PHRASE}`],
		],
	],
	[
		"venn",
		[
			['"Webhooks"', `"${PHRASE}"`],
			['"Retries"', `"${WORD}"`],
			["]: 10", "]: 1250000"],
			["]: 6", "]: 750000.125"],
		],
	],
	[
		"wardley",
		[
			["component Customer", `component ${WORD}`],
			["Customer ->", `${WORD} ->`],
			["[0.95, 0.6]", "[0.95123456, 0.61234567]"],
		],
	],
	[
		"gitGraph",
		[
			["branch retries", `branch ${WORD}`],
			["merge retries", `merge ${WORD}`],
		],
	],
	[
		"timeline",
		[
			[": Contract", `: ${PHRASE}`],
			[": UI", `: ${WORD}`],
		],
	],
	[
		"kanban",
		[
			["[Write retrier]", `[${PHRASE}]`],
			["[Queue]", `[${WORD}]`],
			["[Doing]", `[${PHRASE}]`],
		],
	],
	[
		"block",
		[
			['"webhooks"', `"${PHRASE}"`],
			['"LEDGER"', `"${WORD}"`],
		],
	],
	[
		"ishikawa",
		[
			["Timeouts", PHRASE],
			["Bad signature", WORD],
			["Webhooks fail", PHRASE],
		],
	],
	[
		"cynefin",
		[
			["Retry with backoff", PHRASE],
			["Fraud", WORD],
		],
	],
	[
		"eventmodeling",
		[
			["PayInvoice", WORD],
			["InvoicePaid", `${WORD}Paid`],
		],
	],
	[
		"treeView",
		[
			["flow.ts", PHRASE],
			["canvas", WORD],
		],
	],
	[
		"railroad",
		[
			['terminal("0")', `terminal("${PHRASE}")`],
			['terminal("1")', `terminal("${WORD}")`],
		],
	],
	[
		"railroadEbnf",
		[
			['"0"', `"${PHRASE}"`],
			['"1"', `"${WORD}"`],
		],
	],
	[
		"railroadAbnf",
		[
			['"0"', `"${PHRASE}"`],
			['"1"', `"${WORD}"`],
		],
	],
	[
		"railroadPeg",
		[
			['"0"', `"${PHRASE}"`],
			['"1"', `"${WORD}"`],
		],
	],
	// It says Mermaid's own version, and takes no name.
	["info", []],
]);

/** One source of every diagram type with names far longer than their boxes, by the type's id. */
export const LONG_SAMPLES: ReadonlyArray<readonly [id: string, source: string]> = SAMPLES.map(
	([id, source]) => {
		const renamed = RENAMED.get(id);

		if (renamed === undefined) {
			throw new Error(`No long names for ${id}.`);
		}

		return [
			id,
			renamed.reduce((text, [from, to]) => {
				if (!text.includes(from)) {
					throw new Error(`${id} has no ${from}.`);
				}

				return text.replace(from, () => to);
			}, source),
		];
	},
);
