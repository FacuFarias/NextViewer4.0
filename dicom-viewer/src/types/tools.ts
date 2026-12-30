export const CLINICAL_MOUSE_TOOLS = [
  'StackScroll',
  'Zoom',
  'Magnify',
  'WindowLevel',
  'Pan',
  'Length',
  'ArrowAnnotate',
  'Angle',
  'Probe',
  'CircleROI',
  'EllipticalROI',
  'RectangleROI',
  'Bidirectional',
  'SplineROI',
  'PlanarFreehandROI',
] as const;

export type ClinicalMouseTool = typeof CLINICAL_MOUSE_TOOLS[number];
export type ConfigurableMouseButton = 'primary' | 'auxiliary' | 'secondary';

export interface MouseToolBindings {
  primary: ClinicalMouseTool;
  auxiliary: ClinicalMouseTool;
  secondary: ClinicalMouseTool;
}

export type PrimaryTool = ClinicalMouseTool | 'KeyImage' | 'Link';
export type ViewerMouseBindings = Omit<MouseToolBindings, 'primary'> & { primary: PrimaryTool };

export const DEFAULT_MOUSE_TOOL_BINDINGS: MouseToolBindings = {
  primary: 'WindowLevel',
  auxiliary: 'Pan',
  secondary: 'Zoom',
};

export const DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS: MouseToolBindings = {
  primary: 'Length',
  auxiliary: 'RectangleROI',
  secondary: 'CircleROI',
};
