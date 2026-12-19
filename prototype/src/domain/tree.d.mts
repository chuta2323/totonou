/** @file @brief Existing Tree API boundary used by the prototype. */
import type {Document, Node, Position, Edge} from './document.ts';
declare const Tree: {
  DOCUMENT_ROOT_ID: string;
  MAX_LABEL: number;
  parse(source: string, format: string, filename?: string): Document;
  toJson(doc: Document): string;
  toMarkdown(doc: Document): string;
  node(text: string, children?: Node[], format?: string): Node;
  find(roots: Node[], id: string): {item: Node; siblings: Node[]; index: number} | null;
  normalize(roots: Node[], copy?: boolean): Node[];
  validateTitle(title: string): string;
  validateHeadings(roots: Node[]): void;
  pruneArrows(doc: Document): void;
  isTextNode(item: Node): boolean;
  imageInfo(text: string): {src: string; alt: string} | null;
  toOpml(doc: Document): string;
  toSvg(doc: Document): string;
  remapArrows(before: Document, roots: Node[]): {lost: number; links: NonNullable<Document['crossLinks']>};
  toggleArrow(doc: Document, from: string, to: string): boolean;
  move(roots: Node[], id: string, target: string, position: 'before' | 'after' | 'child'): boolean;
  moveByArrow(roots: Node[], id: string, key: string): boolean;
  normalizeNote(value: string): string;
  layout(doc: Document, collapsed?: Set<string>): {nodes: Position[]; edges: Edge[]; crossLinks: Edge[]; width: number; height: number};
  edgePath(edge: Edge): string;
  crossPath(edge: Edge): string;
};
export default Tree;
