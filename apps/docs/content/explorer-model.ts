export interface ModuleNode {
  id: string;
  x: number;
  y: number;
  label?: [number, number];
  summary: string;
  reference: string;
  guide?: { title: string; href: string };
}
export interface Explorer {
  nodes: ModuleNode[];
  edges: [number, number][];
}
