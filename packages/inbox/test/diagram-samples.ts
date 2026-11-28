/**
 * One source of every diagram type Mermaid 12.3.0 registers, by the id its detector gives it: what each
 * type parses from, and what the editors read.
 */
export const SAMPLES: ReadonlyArray<readonly [id: string, source: string]> = [
	[
		"flowchart-v2",
		`flowchart LR
  %% the agent's own comment
  stripe["Stripe<br>Outside"]
  webhooks["webhooks<br>Worker"]
  ledger[("LEDGER<br>D1 database")]
  retries["RETRIES<br>Queue · 2s → 64s"]
  retrier["retrier<br>Worker"]
  dead_letters["DEAD_LETTERS<br>R2 bucket"]
  subgraph billing [Billing Worker]
    webhooks
    retrier
  end
  stripe -->|POST| webhooks
  webhooks -->|apply| ledger
  webhooks -->|on failure| retries
  retries --> retrier
  retrier -.->|retry apply| ledger
  retrier -->|after 6 attempts| dead_letters
  classDef store fill:#1c1d22
  class ledger,dead_letters store`,
	],
	[
		"flowchart-elk",
		`flowchart-elk TD
  a[Start] --> b{Retry?}
  b -->|yes| c[Queue]
  b -->|no| d[Dead letters]`,
	],
	[
		"classDiagram",
		`classDiagram
  class Webhook {
    +String id
    +apply() bool
  }
  class Ledger
  Webhook --> Ledger : apply
  Webhook <|-- RetriedWebhook
  namespace Billing {
    class Retrier
  }`,
	],
	[
		"stateDiagram",
		`stateDiagram-v2
  [*] --> Received
  Received --> Applied : apply
  Received --> Retrying : on failure
  state Retrying {
    [*] --> Waiting
    Waiting --> Attempt
  }
  Retrying --> DeadLetter : after 6 attempts
  Applied --> [*]`,
	],
	[
		"er",
		`erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  CUSTOMER {
    string name
    string email PK
  }`,
	],
	[
		"architecture",
		`architecture-beta
  group api(cloud)[Billing]
  service webhooks(server)[webhooks] in api
  service ledger(database)[LEDGER] in api
  service dead(disk)[DEAD_LETTERS] in api
  service stripe(internet)[Stripe]
  stripe:R --> L:webhooks
  webhooks:R --> L:ledger
  webhooks:B --> T:dead`,
	],
	[
		"requirement",
		`requirementDiagram
  requirement retries {
    id: 1
    text: Retry failed webhooks.
    risk: medium
    verifymethod: test
  }
  element retrier {
    type: worker
  }
  retrier - satisfies -> retries`,
	],
	[
		"c4",
		`C4Context
  title Billing
  Person(customer, "Customer", "Pays")
  System(billing, "Billing API", "Takes payments")
  System_Ext(stripe, "Stripe", "Payments")
  Rel(customer, billing, "Uses")
  Rel(stripe, billing, "POSTs webhooks")`,
	],
	[
		"mindmap",
		`mindmap
  root((Webhooks))
    Retries
      Backoff
    Dead letters`,
	],
	[
		"usecase",
		`usecase-beta
  actor Customer
  Customer --> Pay
  Customer --> "Refund"`,
	],
	[
		"swimlane",
		`swimlane-beta LR
  subgraph Stripe
    a[Send webhook]
  end
  subgraph Billing
    b[Apply] --> c[Retry]
  end
  a --> b`,
	],
	[
		"agentflow",
		`agentflow-beta
  start[Start] --> plan[Plan]
  plan --> done[Done]`,
	],
	[
		"sequence",
		`sequenceDiagram
  participant S as Stripe
  participant W as webhooks
  participant L as LEDGER
  S->>W: POST /webhook
  W->>L: apply
  alt failed
    W-)S: 500
  end
  Note over W,L: retried with backoff
  L-->>W: ok`,
	],
	[
		"gantt",
		`gantt
  title Release C
  dateFormat YYYY-MM-DD
  section Server
  Contract :s1, 2026-12-01, 2d
  Server and agent text :s2, after s1, 2d
  section UI
  Canvas, read only :u1, after s2, 1d
  Editing :u2, after u1, 2d`,
	],
	[
		"pie",
		`pie title Retries by outcome
  "Applied" : 86
  "Dead-lettered" : 4
  "Retrying" : 10`,
	],
	[
		"xychart",
		`xychart
  title "Retries per day"
  x-axis [mon, tue, wed]
  y-axis "Retries" 0 --> 100
  bar [12, 40, 33]
  line [10, 30, 30]`,
	],
	[
		"quadrantChart",
		`quadrantChart
  title Reach and engagement
  x-axis Low Reach --> High Reach
  y-axis Low Engagement --> High Engagement
  quadrant-1 Expand
  quadrant-2 Promote
  quadrant-3 Re-evaluate
  quadrant-4 Improve
  Campaign A: [0.3, 0.6]
  Campaign B: [0.45, 0.23]`,
	],
	[
		"sankey",
		`sankey
Webhooks,Applied,86
Webhooks,Retried,14
Retried,Applied,10
Retried,Dead letters,4`,
	],
	[
		"radar",
		`radar-beta
  axis a["Speed"], b["Cost"], c["Safety"]
  curve x["Plan A"]{1, 2, 3}
  curve y["Plan B"]{3, 2, 1}`,
	],
	[
		"treemap",
		`treemap-beta
"Billing"
    "Webhooks": 30
    "Ledger": 50
"Other"
    "Docs": 20`,
	],
	[
		"packet",
		`packet
  0-15: "Source Port"
  16-31: "Destination Port"
  32-63: "Sequence Number"`,
	],
	[
		"journey",
		`journey
  title Paying
  section Checkout
    Enter card: 3: Customer
    Confirm: 5: Customer, Stripe`,
	],
	[
		"venn",
		`venn-beta
  set A["Webhooks"]: 10
  set B["Retries"]: 6
  union A,B: 3`,
	],
	[
		"wardley",
		`wardley-beta
  title Billing
  component Customer [0.95, 0.6]
  component Ledger [0.4, 0.8]
  Customer -> Ledger`,
	],
	[
		"gitGraph",
		`gitGraph
  commit
  branch retries
  commit
  checkout main
  merge retries`,
	],
	[
		"timeline",
		`timeline
  title Release C
  2026-12 : Contract : Server
  2027-01 : UI`,
	],
	[
		"kanban",
		`kanban
  todo[To do]
    t1[Write retrier]
  doing[Doing]
    t2[Queue]`,
	],
	[
		"block",
		`block-beta
  columns 3
  a["Stripe"] b["webhooks"] c["LEDGER"]
  a --> b
  b --> c`,
	],
	[
		"ishikawa",
		`ishikawa-beta
  Webhooks fail
    Network
      Timeouts
    Code
      Bad signature`,
	],
	[
		"cynefin",
		`cynefin-beta
  clear
    "Retry with backoff"
  complex
    "Fraud"`,
	],
	[
		"eventmodeling",
		`eventmodeling
  tf 01 cmd PayInvoice
  tf 02 evt InvoicePaid`,
	],
	[
		"treeView",
		`treeView-beta
  src
    canvas
      flow.ts`,
	],
	[
		"railroad",
		`railroad-beta
digit = choice(terminal("0"), terminal("1"));`,
	],
	[
		"railroadEbnf",
		`railroad-ebnf-beta
digit = "0" | "1" ;`,
	],
	[
		"railroadAbnf",
		`railroad-abnf-beta
digit = "0" / "1";`,
	],
	[
		"railroadPeg",
		`railroad-peg-beta
digit <- "0" / "1";`,
	],
	["info", `info`],
];
