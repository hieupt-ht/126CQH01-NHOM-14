export class Compiler {
  compileImageTargets(images: HTMLCanvasElement[], onProgress: (percent: number) => void): Promise<unknown>;
  exportData(): Uint8Array;
}

type TrackingUpdate =
  | { type: "updateMatrix"; targetIndex: number; worldMatrix: number[] | null }
  | { type: "processDone" };

export class Controller {
  constructor(options: { inputWidth: number; inputHeight: number; onUpdate(update: TrackingUpdate): void });
  addImageTargetsFromBuffer(buffer: ArrayBufferLike): {
    dimensions: [number, number][];
    trackingDataList: { points: unknown[] }[][];
  };
  getProjectionMatrix(): number[];
  processVideo(video: HTMLVideoElement): void;
  dispose(): void;
}