/** 每个计量 DB 实例拥有一个作用域，普通 D1 连接直接读取。
 * 只在连续的只读操作之间复用结果。任何写入、混合 batch 或 exec 都结束本轮读取。
 */
export const FARM_READ_SCOPE = Symbol('farmReadScope');

export class FarmReadScope {
  private readonly cache = new Map<string, Promise<unknown>>();
  private writing = 0;

  read<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (this.writing) return load();
    const cached = this.cache.get(key);
    if (cached) return cached as Promise<T>;
    const pending = load();
    this.cache.set(key, pending);
    pending.catch(() => {
      if (this.cache.get(key) === pending) this.cache.delete(key);
    });
    return pending;
  }

  async write<T>(run: () => Promise<T>): Promise<T> {
    this.cache.clear();
    this.writing++;
    try {
      return await run();
    } finally {
      this.writing--;
    }
  }
}

export function farmRead<T>(db: D1Database, key: string, load: () => Promise<T>): Promise<T> {
  const scope = (db as D1Database & { [FARM_READ_SCOPE]?: FarmReadScope })[FARM_READ_SCOPE];
  return scope ? scope.read(key, load) : load();
}
