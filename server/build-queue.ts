export interface QueuedBuildJob {
  buildId: number;
  projectId: number;
  run: () => Promise<void>;
}

const DEFAULT_CONCURRENCY = 2;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

function readPositiveIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

class AndroidBuildQueue {
  private readonly maxConcurrency = readPositiveIntEnv('APPBUILDER_BUILD_CONCURRENCY', DEFAULT_CONCURRENCY, 1, 4);
  private readonly jobTimeoutMs = readPositiveIntEnv('APPBUILDER_BUILD_TIMEOUT_MS', DEFAULT_TIMEOUT_MS, 30_000, 15 * 60 * 1000);
  private readonly pending: QueuedBuildJob[] = [];
  private readonly activeProjects = new Set<number>();
  private activeCount = 0;

  enqueue(job: QueuedBuildJob): { queuePosition: number; maxConcurrency: number } {
    this.pending.push(job);
    const position = this.pending.length;
    this.drain();
    return { queuePosition: position, maxConcurrency: this.maxConcurrency };
  }

  getSnapshot(): {
    activeCount: number;
    queuedCount: number;
    maxConcurrency: number;
    activeProjects: number[];
  } {
    return {
      activeCount: this.activeCount,
      queuedCount: this.pending.length,
      maxConcurrency: this.maxConcurrency,
      activeProjects: Array.from(this.activeProjects),
    };
  }

  private drain(): void {
    while (this.activeCount < this.maxConcurrency && this.pending.length > 0) {
      // Pick first job whose project is not currently building (prevents concurrent workspace clobbering)
      const nextIdx = this.pending.findIndex((j) => !this.activeProjects.has(j.projectId));
      if (nextIdx === -1) break;
      const [job] = this.pending.splice(nextIdx, 1);
      this.activeCount += 1;
      this.activeProjects.add(job.projectId);
      void this.execute(job);
    }
  }

  private async execute(job: QueuedBuildJob): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        job.run(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Build job ${job.buildId} timed out after ${this.jobTimeoutMs}ms`)),
            this.jobTimeoutMs,
          );
        }),
      ]);
    } catch (err) {
      console.error(`[BuildQueue] Job #${job.buildId} (project ${job.projectId}) error:`, err);
    } finally {
      if (timer) clearTimeout(timer);
      this.activeProjects.delete(job.projectId);
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.drain();
    }
  }
}

export const buildQueue = new AndroidBuildQueue();

export function enqueueBuildJob(job: QueuedBuildJob): { queuePosition: number; maxConcurrency: number } {
  return buildQueue.enqueue(job);
}

export function getBuildQueueSnapshot() {
  return buildQueue.getSnapshot();
}
