/**
 * POST-P14ed: background reads that every repository makes once it opens — a
 * commit template, the large-repository file count — taken in turn, `width`
 * at a time, rather than all at once: a window of twenty repositories used to
 * start them together, dozens of git processes alongside the ones that show
 * the views. Each still runs, in the order asked; none is dropped.
 *
 * vscode-free.
 */
export class Turns {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly width: number) {}

  /** Runs `task` once fewer than `width` are running; settles as it does. */
  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        this.running++;
        let done: Promise<T>;
        try {
          done = task();
        } catch (err) {
          done = Promise.reject(err instanceof Error ? err : new Error(String(err)));
        }
        void done.then(resolve, reject).finally(() => {
          this.running--;
          this.waiting.shift()?.();
        });
      };
      if (this.running < Math.max(1, this.width)) start();
      else this.waiting.push(start);
    });
  }
}
