/**
 * The editor a diagram type is edited in: a box-and-arrow canvas, a sequence diagram's columns and
 * rows, a gantt chart's bars, a chart's numbers table, or its source alone.
 */
export type Family = "canvas" | "sequence" | "gantt" | "chart" | "source";

/**
 * Every diagram type Mermaid 12.3.0 registers (`getRegisteredDiagramsMetadata`, less its own `error`
 * and `---`), by the id its detector gives it, and the family of its editor.
 */
export const DIAGRAM_TYPES = {
	"flowchart-v2": "canvas",
	"flowchart-elk": "canvas",
	swimlane: "canvas",
	classDiagram: "canvas",
	stateDiagram: "canvas",
	er: "canvas",
	architecture: "canvas",
	c4: "canvas",
	sequence: "sequence",
	gantt: "gantt",
	pie: "chart",
	xychart: "chart",
	quadrantChart: "chart",
	sankey: "chart",
	radar: "chart",
	treemap: "chart",
	packet: "chart",
	journey: "chart",
	venn: "chart",
	wardley: "chart",
	mindmap: "source",
	requirement: "source",
	usecase: "source",
	agentflow: "source",
	block: "source",
	kanban: "source",
	gitGraph: "source",
	timeline: "source",
	ishikawa: "source",
	cynefin: "source",
	eventmodeling: "source",
	treeView: "source",
	railroad: "source",
	railroadEbnf: "source",
	railroadAbnf: "source",
	railroadPeg: "source",
	info: "source",
} as const satisfies Record<string, Family>;

export type DiagramType = keyof typeof DIAGRAM_TYPES;

const isDiagramType = (type: string): type is DiagramType => Object.hasOwn(DIAGRAM_TYPES, type);

/** The family of a type's editor; a type Mermaid adds later, or one not named, has the source's. */
export const familyOf = (type: string): Family =>
	isDiagramType(type) ? DIAGRAM_TYPES[type] : "source";
