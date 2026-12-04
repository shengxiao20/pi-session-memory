/** Parameters written by the parent process and read by the isolated worker. */
export interface RunOptions {
  repository: string;
  output: string;
  home: string;
  agent: string;
  timeoutMs: number;
  scenario: string;
}
