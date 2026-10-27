import type { WindowLevel } from '../types/dicom';

interface VoiRange { lower: number; upper: number }
interface WindowLevelViewport {
  setProperties(properties: { voiRange: VoiRange }, suppressEvents?: boolean): void;
  render(): void;
}

/** Window settings belong to the stack viewport, including multiframe images. */
export class ViewportWindowLevel {
  private value: WindowLevel;
  hasManualAdjustment = false;

  constructor(initial: WindowLevel, private onChange: (value: WindowLevel) => void) {
    this.value = initial;
  }

  apply(viewport: WindowLevelViewport, value: WindowLevel, manual = false): void {
    this.value = value;
    this.hasManualAdjustment = manual;
    this.restore(viewport);
    this.onChange(value);
  }

  // Cornerstone's WindowLevel tool emits this event for mouse adjustments.
  // Ignore unchanged events emitted while Cornerstone loads another image.
  handleVoiModified(range?: VoiRange): void {
    if (!range || !Number.isFinite(range.lower) || !Number.isFinite(range.upper) || range.upper <= range.lower) return;
    const value = { windowWidth: range.upper - range.lower, windowCenter: (range.upper + range.lower) / 2 };
    if (value.windowWidth === this.value.windowWidth && value.windowCenter === this.value.windowCenter) return;
    this.value = value;
    this.hasManualAdjustment = true;
    this.onChange(value);
  }

  restore(viewport: WindowLevelViewport): void {
    const { windowWidth, windowCenter } = this.value;
    // Suppress our own VOI event so programmatic settings are not manual edits.
    viewport.setProperties({ voiRange: {
      lower: windowCenter - windowWidth / 2,
      upper: windowCenter + windowWidth / 2,
    } }, true);
    viewport.render();
  }
}
