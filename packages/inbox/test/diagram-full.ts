import { SAMPLES } from "./diagram-samples.ts";

/**
 * What a type can write beyond what its sample has: every kind of box, bar, line and note with words
 * on it, and as many of them as the type has colours for. Its words are measured against what lies
 * behind them, so a kind of word that isn't here isn't measured.
 */
const FULLER: ReadonlyMap<string, string> = new Map([
	[
		"flowchart-v2",
		`flowchart LR
  subgraph group [A group]
    box[Box] --> round(Round)
    round -- words --> ask{Ask}
  end
  ask -.->|dotted| store[(Store)]
  store ==> six{{Six}}
  six --> circle((Circle))
  circle --> flag>Flag]
  flag --> sub[[Sub]]`,
	],
	[
		"classDiagram",
		`classDiagram
  class Shape {
    <<interface>>
    +int sides
    +area() int
  }
  namespace Drawn {
    class Square
  }
  Shape <|-- Square : is a
  Shape "1" --> "many" Point : has
  note "a note by itself"
  note for Shape "a note on it"`,
	],
	[
		"stateDiagram",
		`stateDiagram-v2
  [*] --> One
  One --> Two : go
  note right of One : a note
  state Big {
    [*] --> Inner
    --
    [*] --> Beside
  }
  Two --> Big
  state choice <<choice>>
  Big --> choice`,
	],
	[
		"er",
		`erDiagram
  CUSTOMER ||--o{ ORDER : places
  CUSTOMER {
    int id PK "its number"
    string name
    string email UK
  }
  ORDER {
    int id PK
    int customer FK
  }`,
	],
	[
		"c4",
		`C4Container
  title Billing
  Person(customer, "Customer", "Pays")
  Person_Ext(helper, "Helper", "Answers")
  Enterprise_Boundary(all, "Everything") {
    System(mail, "Mail", "Sends")
    SystemDb(old, "Archive", "Keeps")
    SystemQueue(line, "Line", "Waits")
    Container_Boundary(api, "Billing API") {
      Container(worker, "Worker", "TS", "Takes payments")
      ContainerDb(ledger, "Ledger", "D1", "Keeps them")
      ContainerQueue(retries, "Retries", "Queue", "Tries again")
      Component(check, "Check", "TS", "Reads them")
      ComponentDb(cache, "Cache", "KV", "Keeps some")
      ComponentQueue(late, "Late", "Queue", "Waits")
    }
  }
  System_Ext(stripe, "Stripe", "Payments")
  Container_Ext(site, "Site", "HTML", "Shows it")
  Component_Ext(sdk, "SDK", "JS", "Asks")
  Rel(customer, worker, "Uses", "HTTPS")
  BiRel(stripe, worker, "Calls", "JSON")`,
	],
	[
		"mindmap",
		`mindmap
  root((Middle))
    one
      under one
    two
      under two
    three
      under three
    four
      under four
    five
      under five
    six
      under six
    seven
      under seven
    eight
      under eight
    nine
      under nine
    ten
      under ten
    eleven
      under eleven
    twelve
      under twelve`,
	],
	[
		"swimlane",
		`swimlane-beta LR
  subgraph Stripe
    a[Send webhook]
  end
  subgraph Billing
    b[Apply] -- fails --> c{Retry}
  end
  a --> b`,
	],
	[
		"sequence",
		`sequenceDiagram
  autonumber
  title Paying
  box Ours
    participant W as webhooks
    participant L as LEDGER
  end
  actor C as Customer
  C->>+W: pay
  Note over W,L: kept twice
  loop every day
    W->>L: read
  end
  alt good
    W-->>-C: yes
  else bad
    W-xC: no
  end
  par at once
    W-)L: write
  and
    W-)C: tell
  end
  critical now
    W->>L: lock
  option late
    W->>L: wait
  end
  Note right of C: done`,
	],
	[
		"gantt",
		`gantt
  title Release C
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  excludes 2026-12-06
  section Server
  Contract over many days :done, s1, 2026-12-01, 9d
  Server and agent text :active, s2, after s1, 9d
  Short :done, s3, after s1, 1d
  section UI
  Canvas that is critical :crit, u1, after s2, 9d
  Critical and done :crit, done, u2, after s2, 9d
  Critical and active :crit, active, u3, after s2, 9d
  section Later
  Editing as it is :u4, after u1, 9d
  Out :milestone, m1, after u4, 0d
  section Last
  The end of it all :l1, after u4, 9d`,
	],
	[
		"pie",
		`pie showData title Twelve slices
  "slice 1" : 19
  "slice 2" : 18
  "slice 3" : 17
  "slice 4" : 16
  "slice 5" : 15
  "slice 6" : 14
  "slice 7" : 13
  "slice 8" : 12
  "slice 9" : 11
  "slice 10" : 10
  "slice 11" : 9
  "slice 12" : 8`,
	],
	[
		"xychart",
		`xychart
  title "Retries per day"
  x-axis "Day" [mon, tue, wed]
  y-axis "Retries" 0 --> 100
  bar [12, 40, 33]
  bar [22, 30, 43]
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
  Campaign A: [0.2, 0.7]
  Campaign B: [0.7, 0.7]
  Campaign C: [0.2, 0.2]
  Campaign D: [0.7, 0.2]`,
	],
	[
		"radar",
		`radar-beta
  title Plans
  axis a["Speed"], b["Cost"], c["Safety"]
  curve one["Plan A"]{1, 2, 3}
  curve two["Plan B"]{3, 2, 1}
  curve three["Plan C"]{2, 2, 2}`,
	],
	[
		"treemap",
		`treemap-beta
"Part 1"
    "leaf 1": 30
"Part 2"
    "leaf 2": 30
"Part 3"
    "leaf 3": 30
"Part 4"
    "leaf 4": 30
"Part 5"
    "leaf 5": 30
"Part 6"
    "leaf 6": 30
"Part 7"
    "leaf 7": 30
"Part 8"
    "leaf 8": 30`,
	],
	[
		"packet",
		`packet
  title A packet
  0-15: "Source Port"
  16-31: "Destination Port"
  32-63: "Sequence Number"`,
	],
	[
		"journey",
		`journey
  title Paying
  section Part 1
    Task 1: 2: Person 1
  section Part 2
    Task 2: 3: Person 2
  section Part 3
    Task 3: 4: Person 3
  section Part 4
    Task 4: 5: Person 4
  section Part 5
    Task 5: 1: Person 5
  section Part 6
    Task 6: 2: Person 6
  section Part 7
    Task 7: 3: Person 7
  section Part 8
    Task 8: 4: Person 8`,
	],
	[
		"venn",
		`venn-beta
  title Three
  set A["Webhooks"]: 10
  set B["Retries"]: 10
  set C["Alerts"]: 10
  union A,B["Late"]: 3
  union B,C["Loud"]: 3
  union A,C["Known"]: 3
  union A,B,C["All"]: 1`,
	],
	[
		"wardley",
		`wardley-beta
  title Billing
  anchor User [0.95, 0.6]
  component Ledger [0.4, 0.5]
  component Mail [0.6, 0.3]
  User -> Ledger
  User -> Mail
  evolve Ledger 0.8
  note "Costs the most" [0.2, 0.3]
  annotations [0.1, 0.1]
  annotation 1,[0.45, 0.45] "Ours alone"
  annotation 2,[0.7, 0.2] "Bought in"
  accelerator "Demand" [0.8, 0.2]
  deaccelerator "Rules" [0.3, 0.1]`,
	],
	[
		"gitGraph",
		`gitGraph
  commit id: "first" tag: "v1"
  branch b1
  commit
  branch b2
  commit type: HIGHLIGHT
  branch b3
  commit type: REVERSE
  branch b4
  commit
  branch b5
  commit
  branch b6
  commit
  branch b7
  commit
  branch b8
  commit
  checkout main
  merge b8`,
	],
	[
		"timeline",
		`timeline
  title Years
  section Part 1
    2001 : thing 1 : more 1
  section Part 2
    2002 : thing 2 : more 2
  section Part 3
    2003 : thing 3 : more 3
  section Part 4
    2004 : thing 4 : more 4
  section Part 5
    2005 : thing 5 : more 5
  section Part 6
    2006 : thing 6 : more 6
  section Part 7
    2007 : thing 7 : more 7
  section Part 8
    2008 : thing 8 : more 8
  section Part 9
    2009 : thing 9 : more 9
  section Part 10
    2010 : thing 10 : more 10
  section Part 11
    2011 : thing 11 : more 11
  section Part 12
    2012 : thing 12 : more 12`,
	],
	[
		"kanban",
		`kanban
  c1[Column 1]
    t1[Task 1]@{ ticket: T-1, assigned: 'P1', priority: 'High' }
  c2[Column 2]
    t2[Task 2]@{ ticket: T-2, assigned: 'P2', priority: 'High' }
  c3[Column 3]
    t3[Task 3]@{ ticket: T-3, assigned: 'P3', priority: 'High' }
  c4[Column 4]
    t4[Task 4]@{ ticket: T-4, assigned: 'P4', priority: 'High' }
  c5[Column 5]
    t5[Task 5]@{ ticket: T-5, assigned: 'P5', priority: 'High' }
  c6[Column 6]
    t6[Task 6]@{ ticket: T-6, assigned: 'P6', priority: 'High' }
  c7[Column 7]
    t7[Task 7]@{ ticket: T-7, assigned: 'P7', priority: 'High' }
  c8[Column 8]
    t8[Task 8]@{ ticket: T-8, assigned: 'P8', priority: 'High' }
  c9[Column 9]
    t9[Task 9]@{ ticket: T-9, assigned: 'P9', priority: 'High' }`,
	],
	[
		"block",
		`block-beta
  columns 3
  a["One"] b(("Two")) c{{"Three"}}
  block:group
    d["Four"]
    e["Five"]
  end
  a -- "words" --> b`,
	],
	[
		"cynefin",
		`cynefin-beta
  title Where it is
  complex
    "Probe"
  complicated
    "Ask"
  clear
    "Do"
  chaotic
    "Stop"
  confusion
    "Wait"`,
	],
]);

/** One source of every diagram type with all it can write, by the type's id. */
export const FULL_SAMPLES: ReadonlyArray<readonly [id: string, source: string]> = SAMPLES.map(
	([id, source]) => [id, FULLER.get(id) ?? source],
);
