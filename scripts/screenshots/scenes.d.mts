export interface Scene {
  readonly name: string;
  readonly title: string;
  readonly files: readonly string[];
  run(d: unknown): Promise<void>;
  cleanUp?(d: unknown): Promise<void>;
}
export const SCENES: readonly Scene[];
export const CHANGELISTS: readonly { readonly name: string; readonly files: Readonly<Record<string, readonly string[]>> }[];
export const COMMIT_MESSAGE: string;
export const LOG_COMMIT: string;
export const REBASE_PLAN: readonly { readonly subject: string; readonly action: string }[];
export function prepare(d: unknown): Promise<void>;
export function commitWindow(d: unknown, f: unknown): unknown;
export function logTab(f: unknown): unknown;
export function layout(
  d: unknown,
  l: { width: number; height: number; sidebar?: number | false; panel?: number | 'max' | false },
): Promise<void>;
export function typeMessage(d: unknown, cw: unknown): Promise<void>;
export function logBranchesPane(d: unknown, log: unknown, shown: boolean): Promise<void>;
