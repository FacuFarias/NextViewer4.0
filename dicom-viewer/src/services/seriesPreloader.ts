interface Selection {
  viewportId: string;
  center: number;
  pending: Map<string, number>;
  attempts: Map<string, number>;
}

interface Download {
  selections: Map<Selection, number>;
}

export interface SeriesPreloaderOptions {
  load: (imageId: string) => Promise<unknown>;
  isCached: (imageId: string) => boolean;
  concurrency?: number;
  maxAttempts?: number;
}

/** Bounded, session-only prefetch for every image in the displayed series. */
export class SeriesPreloader {
  private selections = new Map<string, Selection>();
  private inFlight = new Map<string, Download>();
  private nextViewport = 0;
  private readonly concurrency: number;
  private readonly maxAttempts: number;

  constructor(private readonly options: SeriesPreloaderOptions) {
    this.concurrency = options.concurrency ?? 4;
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  start(viewportId: string, imageIds: readonly string[], center = 0) {
    const selection: Selection = {
      viewportId, center,
      pending: new Map(imageIds.map((id, index) => [id, index])),
      attempts: new Map(),
    };
    this.selections.set(viewportId, selection);
    // A second viewport can share an existing request for the same image.
    for (const [imageId, download] of this.inFlight) {
      const index = selection.pending.get(imageId);
      if (index === undefined) continue;
      selection.pending.delete(imageId);
      selection.attempts.set(imageId, 1);
      download.selections.set(selection, index);
    }
    this.pump();
  }

  setCenter(viewportId: string, center: number) {
    const selection = this.selections.get(viewportId);
    if (selection) selection.center = center;
  }

  stop(viewportId: string) {
    this.selections.delete(viewportId);
  }

  stopAll() {
    this.selections.clear();
  }

  private take(): string | undefined {
    const selections = [...this.selections.values()];
    for (let offset = 0; offset < selections.length; offset++) {
      const viewportIndex = (this.nextViewport + offset) % selections.length;
      const selection = selections[viewportIndex];
      let closest: string | undefined;
      let distance = Infinity;
      for (const [imageId, index] of selection.pending) {
        const candidateDistance = Math.abs(index - selection.center);
        if (candidateDistance < distance) {
          closest = imageId;
          distance = candidateDistance;
        }
      }
      if (closest === undefined) continue;
      this.nextViewport = (viewportIndex + 1) % selections.length;
      return closest;
    }
  }

  private pump() {
    while (this.inFlight.size < this.concurrency) {
      const imageId = this.take();
      if (imageId === undefined) return;
      const download: Download = { selections: new Map() };
      for (const selection of this.selections.values()) {
        const index = selection.pending.get(imageId);
        if (index === undefined) continue;
        selection.pending.delete(imageId);
        download.selections.set(selection, index);
      }
      if (this.options.isCached(imageId)) continue;
      for (const selection of download.selections.keys()) {
        selection.attempts.set(imageId, (selection.attempts.get(imageId) ?? 0) + 1);
      }
      this.inFlight.set(imageId, download);
      void Promise.resolve().then(() => this.options.load(imageId)).catch(() => {
        for (const [selection, index] of download.selections) {
          // Late failures must not restart a replaced series or a closed study.
          if (this.selections.get(selection.viewportId) === selection &&
              selection.attempts.get(imageId)! < this.maxAttempts) {
            selection.pending.set(imageId, index);
          }
        }
      }).finally(() => {
        this.inFlight.delete(imageId);
        this.pump();
      });
    }
  }
}
