export interface DiagramOptions {
  cache?: string;
  timeout?: number;
  totalTimeout?: number;
  workerIdleTimeout?: number;
}
export interface DiagramPage {
  file?: string;
}
export interface DiagramPlugin {
  name: string;
  postprocess(html: string, page?: DiagramPage): Promise<string>;
  close(): Promise<void>;
}
export function diagrams(options?: DiagramOptions): DiagramPlugin;
