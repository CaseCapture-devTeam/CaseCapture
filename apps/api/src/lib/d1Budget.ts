import { AsyncLocalStorage } from 'node:async_hooks';

export type D1BudgetMode = 'off' | 'observe' | 'enforce';

export class D1BudgetExceededError extends Error {
  readonly code = 'capacity_exceeded';
  constructor(public readonly calls: number, public readonly limit: number) {
    super('D1 query budget exceeded: ' + calls + ' of ' + limit);
    this.name = 'D1BudgetExceededError';
  }
}

export class D1Budget {
  calls = 0;
  exceeded = false;
  constructor(
    public readonly limit: number,
    public readonly mode: D1BudgetMode = 'enforce',
    public readonly warnAt = 30,
  ) {}

  consume(): void {
    this.calls += 1;
    if (this.calls > this.limit) {
      this.exceeded = true;
      if (this.mode === 'enforce') throw new D1BudgetExceededError(this.calls, this.limit);
    }
  }
}

export const d1BudgetStore = new AsyncLocalStorage<D1Budget>();

export function currentD1Budget(): D1Budget | undefined {
  return d1BudgetStore.getStore();
}

export function runWithD1Budget<T>(budget: D1Budget, fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve(d1BudgetStore.run(budget, () => fn()));
}
