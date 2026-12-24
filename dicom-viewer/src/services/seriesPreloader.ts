interface SeriesJob {
  imageIds: readonly string[];
  pending: Set<string>;
}

/** Shares the image request budget between open viewports and the rest of the study. */
export class SeriesPreloader {
  private viewportJobs = new Map<string, SeriesJob>();
  private studyJobs = new Map<string, SeriesJob>();
  private inFlight = new Set<string>();
  private preferredViewport = '';

  constructor(
    private loadImage: (imageId: string) => Promise<unknown>,
    private isCached: (imageId: string) => boolean,
    private concurrency = 4,
  ) {}

  setStack(viewportId: string, imageIds: readonly string[], currentIndex = 0) {
    this.viewportJobs.set(viewportId, this.createJob(imageIds));
    this.prioritize(viewportId, currentIndex);
  }

  preloadSeries(seriesUID: string, imageIds: readonly string[]) {
    this.studyJobs.set(seriesUID, this.createJob(imageIds));
    this.pump();
  }

  prioritize(viewportId: string, currentIndex: number) {
    const job = this.viewportJobs.get(viewportId);
    if (!job) return;
    this.preferredViewport = viewportId;
    const pending = new Set<string>();
    const center = Math.max(0, Math.min(job.imageIds.length - 1, currentIndex));
    // Start near the current image, then continue to both ends without a range limit.
    for (let distance = 0; distance < job.imageIds.length; distance++) {
      for (const index of distance ? [center + distance, center - distance] : [center]) {
        const imageId = job.imageIds[index];
        if (job.pending.has(imageId)) pending.add(imageId);
      }
    }
    job.pending = pending;
    this.pump();
  }

  remove(viewportId: string) {
    this.viewportJobs.delete(viewportId);
  }

  clearViewports() {
    this.viewportJobs.clear();
    this.preferredViewport = '';
  }

  clear() {
    // Already dispatched requests finish normally; no more old images are queued.
    this.clearViewports();
    this.studyJobs.clear();
  }

  private createJob(imageIds: readonly string[]): SeriesJob {
    return { imageIds, pending: new Set(imageIds.filter(id => !this.inFlight.has(id))) };
  }

  private nextImage(): string | undefined {
    const preferred = this.viewportJobs.get(this.preferredViewport);
    const jobs = [...this.viewportJobs.values(), ...this.studyJobs.values()];
    if (preferred) jobs.unshift(preferred);
    for (const job of jobs) {
      for (const imageId of job.pending) {
        job.pending.delete(imageId);
        if (!this.inFlight.has(imageId) && !this.isCached(imageId)) {
          for (const other of jobs) other.pending.delete(imageId);
          return imageId;
        }
      }
    }
  }

  private pump() {
    while (this.inFlight.size < this.concurrency) {
      const imageId = this.nextImage();
      if (!imageId) return;
      this.inFlight.add(imageId);
      void Promise.resolve().then(() => this.loadImage(imageId))
        // A failed instance must not prevent the rest of the series from loading.
        .catch(() => undefined)
        .finally(() => {
          this.inFlight.delete(imageId);
          this.pump();
        });
    }
  }
}
