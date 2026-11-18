import { CodeHighlighted } from "@cloudflare/kumo/code";
import type { Block } from "@loopbacktools/client";
import type { ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { DiffBlock } from "./diff-view.tsx";
import { CodeLines, CopyButton } from "./review/code.tsx";
import { Diagram } from "./review/diagram.tsx";
import { Picture, Video } from "./review/media.tsx";

/** The text inside a markdown node, which react-markdown hands over as children. */
const textOf = (node: ReactNode): string =>
	typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : "";

const markdownComponents: Components = {
	a: ({ href, children }) => (
		<a href={href} target="_blank" rel="noreferrer noopener">
			{children}
		</a>
	),
	pre: ({ children }) => <>{children}</>,
	code: ({ className, children }) => {
		const language = /language-(\S+)/.exec(className ?? "")?.[1];
		const source = textOf(children).replace(/\n$/, "");
		if (language === undefined && !source.includes("\n")) return <code>{children}</code>;
		return (
			<CodeHighlighted
				code={source}
				lang={language ?? "text"}
				showCopyButton
				className="loopback-code"
			/>
		);
	},
};

/**
 * The agent's words as body text: a question's context, a review's summary, and the markdown it puts
 * up for review, as A48-0 sets its document.
 */
export const BODY =
	"text-[16px] text-(--loopback-body) [--prose-leading:24px] md:text-[17px] md:[--prose-leading:28px]";

/** Markdown an agent wrote. Links open in a new tab; fenced code is highlighted. */
export function Prose({
	text,
	className = "text-kumo-default",
}: {
	readonly text: string;
	/** Size, weight and colour: body text by default, or a headline where the text is the ask. */
	readonly className?: string;
}) {
	return (
		<div className={`loopback-markdown ${className}`}>
			<Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
				{text}
			</Markdown>
		</div>
	);
}

/** The file a block is from, named above it. */
function FileName({ children }: { readonly children: string }) {
	return <p className="text-[15px] leading-[22px] text-kumo-subtle">{children}</p>;
}

/** Code from a file: named by the file, numbered from where it starts in it, with a Copy button. */
function CodeBlock({ block }: { readonly block: Extract<Block, { type: "code" }> }) {
	return (
		<figure aria-label={block.filename ?? "Code"} className="flex flex-col gap-2">
			<div className="flex min-h-8 items-center gap-3">
				<span className="min-w-0 flex-1 truncate">
					{block.filename === undefined ? null : <FileName>{block.filename}</FileName>}
				</span>
				<CopyButton text={block.code} />
			</div>
			<CodeLines
				code={block.code}
				{...(block.language === undefined ? {} : { language: block.language })}
				{...(block.startLine === undefined ? {} : { startLine: block.startLine })}
			/>
		</figure>
	);
}

function BlockView({ block, index }: { readonly block: Block; readonly index: number }) {
	switch (block.type) {
		case "markdown":
			return block.filename === undefined ? (
				<Prose text={block.text} className={BODY} />
			) : (
				<div className="flex flex-col gap-2">
					<FileName>{block.filename}</FileName>
					<Prose text={block.text} className={BODY} />
				</div>
			);
		case "code":
			return <CodeBlock block={block} />;
		case "diff":
			return <DiffBlock block={block} index={index} />;
		case "image":
			return <Picture block={block} />;
		case "video":
			return <Video block={block} />;
		case "diagram":
			return <Diagram block={block} />;
		case "unknown":
			return (
				<p className="text-[15px] leading-[22px] text-kumo-subtle">
					Part of this came from a newer version of Loopback and can't be shown here.
				</p>
			);
	}
}

/** What an agent put up for review, in order. */
export function Blocks({ blocks }: { readonly blocks: readonly Block[] }) {
	return (
		<div className="flex flex-col gap-4">
			{blocks.map((block, index) => (
				// Blocks are an ordered snapshot that never changes and has no ids: position is identity.
				// oxlint-disable-next-line react/no-array-index-key
				<BlockView key={index} block={block} index={index} />
			))}
		</div>
	);
}
