import {
  AmbientLight, Box3, DirectionalLight, Group, Matrix4, Mesh, PerspectiveCamera, Plane, Ray,
  Scene, Texture, Vector3, WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Compiler, Controller } from "../../vendor/mind-ar/mindar-image.prod.js";

const MAX_TARGET_EDGE = 640;
const MAX_TARGET_BYTES = 10 * 1024 * 1024;

export async function prepareTarget(file: File, signal: AbortSignal) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_TARGET_BYTES)
    throw new Error("Hãy chọn ảnh JPG, PNG hoặc WebP, tối đa 10 MB.");

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Không đọc được ảnh này. Hãy chọn ảnh khác.");
  });
  const canvas = document.createElement("canvas");
  try {
    if (Math.min(bitmap.width, bitmap.height) < 256)
      throw new Error("Ảnh mốc cần rộng và cao ít nhất 256 pixel.");
    const scale = Math.min(1, MAX_TARGET_EDGE / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    if (Math.min(canvas.width, canvas.height) < 128)
      throw new Error("Ảnh mốc quá hẹp. Hãy cắt ảnh gần với hình vuông hoặc chữ nhật.");
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  return compileTarget(canvas, signal);
}

export async function captureTarget(video: HTMLVideoElement, signal: AbortSignal) {
  const width = Math.round(video.videoWidth * 0.8);
  const height = Math.round(video.videoHeight * 0.8);
  if (Math.min(width, height) < 128) throw new Error("Khung hình camera quá nhỏ. Hãy mở lại camera.");
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, MAX_TARGET_EDGE / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(video, (video.videoWidth - width) / 2,
    (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return compileTarget(canvas, signal);
}

async function compileTarget(canvas: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const compiler = new Compiler();
  await compiler.compileImageTargets([canvas], () => undefined);
  signal.throwIfAborted();
  return compiler.exportData().slice().buffer;
}

function disposeModel(model: Group) {
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof Texture) {
          value.dispose();
          const data: unknown = value.source.data;
          if (data instanceof ImageBitmap) data.close();
        }
      }
      material.dispose();
    }
  });
}

export async function loadSharedModel(src: string, signal: AbortSignal) {
  const response = await fetch(src, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.error?.code === "MODEL_NOT_FOUND")
      throw new Error("File 3D không còn trên máy chủ local. Hãy mở tác phẩm và kiểm tra mục Xem 3D.");
    if (response.status === 404)
      throw new Error("Liên kết mô hình đã hết hạn hoặc không hợp lệ. Hãy tạo liên kết mới từ tác phẩm.");
    throw new Error(`Máy chủ không tải được mô hình 3D (HTTP ${response.status}). Hãy thử lại.`);
  }
  const data = await response.arrayBuffer();
  if (data.byteLength < 20 || new DataView(data).getUint32(0, false) !== 0x676c5446)
    throw new Error("Máy chủ không trả về file 3D hợp lệ. Hãy mở lại tác phẩm để kiểm tra.");
  return data;
}

export type ModelControls = {
  zoom(scale: number): void;
  rotate(yaw: number, pitch: number): void;
  move(from: { x: number; y: number }, to: { x: number; y: number }): void;
};

export async function trackModel(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  modelData: ArrayBuffer,
  target: ArrayBufferLike,
  signal: AbortSignal,
  onTarget: (visible: boolean) => void,
) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error("Camera không gửi được hình ảnh.");

  const { scene: model } = await new GLTFLoader().parseAsync(modelData, "");
  let renderer: WebGLRenderer | undefined;
  let tracker: Controller | undefined;
  const release = () => {
    tracker?.dispose();
    renderer?.dispose();
    disposeModel(model);
  };

  try {
    signal.throwIfAborted();
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    const anchor = new Group();
    anchor.matrixAutoUpdate = false;
    anchor.visible = false;
    const targetOrigin = new Matrix4();
    const render = () => renderer?.render(scene, camera);

    tracker = new Controller({
      inputWidth: width,
      inputHeight: height,
      onUpdate(update) {
        if (signal.aborted || update.type !== "updateMatrix") return;
        const visible = update.worldMatrix !== null;
        if (anchor.visible !== visible) onTarget(visible);
        anchor.visible = visible;
        if (update.worldMatrix) {
          anchor.matrix.fromArray(update.worldMatrix).multiply(targetOrigin);
          anchor.matrixWorldNeedsUpdate = true;
        }
        render();
      },
    });

    const { dimensions, trackingDataList } = tracker.addImageTargetsFromBuffer(target);
    if ((trackingDataList[0]?.[1]?.points.length ?? 0) < 12)
      throw new Error("Ảnh mốc có quá ít chi tiết. Hãy thử bìa sách hoặc mặt hộp có hình và chữ rõ.");

    const [targetWidth, targetHeight] = dimensions[0];
    targetOrigin.makeScale(targetWidth, targetWidth, targetWidth);
    targetOrigin.setPosition(targetWidth / 2, targetHeight / 2, 0);

    const bounds = new Box3().setFromObject(model);
    const size = bounds.getSize(new Vector3());
    const longestEdge = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(longestEdge) || longestEdge <= 0)
      throw new Error("Mô hình này không có hình học để hiển thị.");

    const center = bounds.getCenter(new Vector3());
    const scale = 0.8 / longestEdge;
    const stand = new Group();
    stand.rotation.x = Math.PI / 2;
    stand.scale.setScalar(scale);
    model.position.sub(new Vector3(center.x, bounds.min.y, center.z));
    // Tilt around the center of the model so it stays in view while inspecting its underside.
    const tilt = new Group();
    tilt.position.y = size.y / 2;
    model.position.y -= size.y / 2;
    tilt.add(model);
    stand.add(tilt);
    const placement = new Group();
    placement.add(stand);
    anchor.add(placement);
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(1, 2, 3);
    scene.add(anchor, new AmbientLight(0xffffff, 1.4), key);
    camera.projectionMatrix.fromArray(tracker.getProjectionMatrix());
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setSize(width, height, false);
    // MindAR reads the element width/height rather than the intrinsic frame dimensions.
    video.width = width;
    video.height = height;
    tracker.processVideo(video);
    signal.addEventListener("abort", release, { once: true });
    const surface = new Plane(new Vector3(0, 0, 1), 0);
    const screenPointOnTarget = (point: { x: number; y: number }, inverse: Matrix4) => {
      const direction = new Vector3(point.x, point.y, 0.5).unproject(camera).normalize();
      return new Ray(new Vector3(), direction).applyMatrix4(inverse).intersectPlane(surface, new Vector3());
    };

    return {
      zoom(factor) {
        if (signal.aborted) return;
        stand.scale.setScalar(scale * factor);
        render();
      },
      rotate(yaw, pitch) {
        if (signal.aborted || !anchor.visible) return;
        placement.rotation.z = -yaw;
        tilt.rotation.x = pitch;
        render();
      },
      move(from, to) {
        if (signal.aborted || !anchor.visible) return;
        const inverse = new Matrix4().copy(anchor.matrix).invert();
        const start = screenPointOnTarget(from, inverse);
        const end = screenPointOnTarget(to, inverse);
        if (!start || !end) return;
        // Limit movement to the vicinity of the reference image.
        placement.position.x = Math.max(-0.75, Math.min(0.75, placement.position.x + end.x - start.x));
        const limitY = 0.75 * targetHeight / targetWidth;
        placement.position.y = Math.max(-limitY, Math.min(limitY, placement.position.y + end.y - start.y));
        render();
      },
    } satisfies ModelControls;
  } catch (error) {
    release();
    throw error;
  }
}