/** @file @brief Type boundary for the existing Markdown editing commands. */
export type ListCommand = 'enter' | 'break' | 'indent' | 'outdent' | 'up' | 'down';
export type InlineCommand = 'bold' | 'italic' | 'strike' | 'code';
type EditResult = {source: string; start: number; end: number};
type InlineSelection = {source: string; from: number; to: number; text: string; kind: string};
declare const MarkdownEdit: {
  apply(source: string, start: number, end: number, command: ListCommand): EditResult | null;
  inlineSelection(source: string, start: number, end: number, markdown?: boolean): InlineSelection | null;
  formatInline(selection: InlineSelection, command: InlineCommand): EditResult | null;
  expandImages(source: string, refs: Map<string, string>): string;
};
export default MarkdownEdit;
