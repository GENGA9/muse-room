// @ts-nocheck
import { createElement } from "../desktop/dom";
import type { ClipManifest, HitArea, PictureRect } from "./clip-manifest";
import { ease, FACE_ONLY_CHANGE, faceMoves, looksAlike, movesOnePartAlone, planChange, type PoseChange, progressOf, shiftsShoes } from "./pose-change";
import {
  differenceOf,
  differenceWithin,
  FLOW_COLUMNS,
  FLOW_ROWS,
  measureFlow,
  SAMPLE_HEIGHT,
  SAMPLE_WIDTH,
  sampleAreaOf,
  type Shade,
  shadeOf,
  sharpestDifference,
} from "./pose-flow";
import type { WayHome, WayStop } from "./way-finder";
import { faceBlendMs, msUntilFaceClear, stepOnWay, type WayTrip } from "./way-home";

export interface PoseBridge {
  headHome(way: WayHome, leftAtSeconds: number): boolean;
  carry(from: HTMLVideoElement, to: HTMLVideoElement, onArrived: () => void, cutsWhenTorn?: boolean): boolean;
  release(): void;
  dispose(): void;
}

const LONGEST_FIRST_STEP_MS = 40;
const SAME_HOME_DIFFERENCE = 3;
const FACE_REACH = 0.55;
const TORN_LEFTOVER = 2;
const SAMPLE_PIXELS = SAMPLE_WIDTH * SAMPLE_HEIGHT * 4;

const VERTEX_SHADER = `#version 300 es
in vec2 spot;
in vec2 move;
uniform float moved;
uniform float upright;
out vec2 leavingSpot;
out vec2 comingSpot;
void main() {
  leavingSpot = spot;
  comingSpot = spot + move;
  vec2 place = (spot + move * moved) * 2.0 - 1.0;
  gl_Position = vec4(place.x, place.y * upright, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 leavingSpot;
in vec2 comingSpot;
uniform sampler2D leaving;
uniform sampler2D coming;
uniform float blended;
uniform float faceBlended;
uniform float faceTrail;
uniform vec4 face;
const float FACE_CORE = 0.75;
const float FACE_EDGE = 1.1;
out vec4 color;
void main() {
  float inFace = 1.0 - smoothstep(FACE_CORE, FACE_EDGE, length((comingSpot - face.xy) / face.zw));
  float share = max(blended * (1.0 - faceTrail * inFace), faceBlended * inFace);
  color = vec4(mix(texture(leaving, leavingSpot).rgb, texture(coming, comingSpot).rgb, share), 1.0);
}`;

const ON_SCREEN = -1;
const IN_TEXTURE = 1;

interface Picture {
  texture: WebGLTexture;
  frame: WebGLFramebuffer;
  width: number;
  height: number;
}

interface Look {
  moved: number;
  blended: number;
  faceBlended: number;
  faceTrail: number;
}

interface Arrival {
  to: HTMLVideoElement;
  faceReadyAt: number;
  faceMs: number;
  onArrived: () => void;
}

interface Crossing extends Arrival {
  change: PoseChange;
  startedAt: number;
  faceOnly: boolean;
}

interface Return {
  way: WayHome;
  trip: WayTrip;
  startedAt: number;
  shown: WayStop | null;
  next: Arrival | null;
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "spot");
  gl.bindAttribLocation(program, 1, "move");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "shader");
  return program;
}

function createPicture(gl: WebGL2RenderingContext, width: number, height: number): Picture {
  const texture = gl.createTexture();
  const frame = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, frame, width, height };
}

const isCut = (source: unknown): source is HTMLVideoElement => source instanceof HTMLVideoElement && source.dataset?.cut !== undefined;

function listSpots(): Float32Array {
  const spots = new Float32Array(FLOW_COLUMNS * FLOW_ROWS * 2);
  for (let node = 0; node < FLOW_COLUMNS * FLOW_ROWS; node++) {
    spots[node * 2] = (node % FLOW_COLUMNS) / (FLOW_COLUMNS - 1);
    spots[node * 2 + 1] = Math.floor(node / FLOW_COLUMNS) / (FLOW_ROWS - 1);
  }
  return spots;
}

function listTriangles(): Uint16Array {
  const corners: number[] = [];
  for (let row = 0; row < FLOW_ROWS - 1; row++) {
    for (let column = 0; column < FLOW_COLUMNS - 1; column++) {
      const node = row * FLOW_COLUMNS + column;
      const below = node + FLOW_COLUMNS;
      corners.push(node, node + 1, below, below, node + 1, below + 1);
    }
  }
  return new Uint16Array(corners);
}

class MeshPainter {
  private readonly program: WebGLProgram;
  private readonly triangles = listTriangles();
  private readonly moves = new Float32Array(FLOW_COLUMNS * FLOW_ROWS * 2);
  private readonly moveBuffer: WebGLBuffer;
  private readonly samples: Picture;
  private readonly sampled = new Uint8ClampedArray(SAMPLE_PIXELS * 2);
  private leaving: Picture;
  private spare: Picture;
  private readonly coming: Picture;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly width: number,
    private readonly height: number,
    face: HitArea | undefined,
    private readonly cutArea: PictureRect | null,
  ) {
    this.program = compile(gl);
    gl.useProgram(this.program);
    gl.uniform1i(this.uniform("leaving"), 0);
    gl.uniform1i(this.uniform("coming"), 1);
    const { x, y, w, h } = face ?? { x: 0, y: 0, w: 1, h: 1 };
    gl.uniform4f(this.uniform("face"), x + w / 2, y + h / 2, w * FACE_REACH, h * FACE_REACH);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.triangles, gl.STATIC_DRAW);
    this.attach(0, listSpots());
    this.moveBuffer = this.attach(1, this.moves);
    this.samples = createPicture(gl, SAMPLE_WIDTH, SAMPLE_HEIGHT * 2);
    [this.leaving, this.spare, this.coming] = [0, 1, 2].map(() => createPicture(gl, width, height));
  }

  takeLeaving(source: HTMLVideoElement | ImageBitmap, around: HTMLVideoElement | null = null): void {
    if (around && isCut(source)) this.upload(this.leaving, around);
    this.upload(this.leaving, source);
  }

  takeComing(video: HTMLVideoElement, around: HTMLVideoElement | null = null): void {
    if (around && isCut(video)) this.upload(this.coming, around);
    this.upload(this.coming, video);
  }

  keepPainted(look: Look): void {
    this.fitPicture(this.spare);
    this.paint(this.spare.frame, [0, 0, this.width, this.height], look, IN_TEXTURE);
    [this.leaving, this.spare] = [this.spare, this.leaving];
  }

  sample(): Shade[] {
    const { gl, sampled } = this;
    this.setMoves(null);
    [this.leaving, this.coming].forEach(({ texture }) => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    });
    for (const half of [0, 1]) {
      this.paint(this.samples.frame, [0, SAMPLE_HEIGHT * half, SAMPLE_WIDTH, SAMPLE_HEIGHT], { moved: 0, blended: half, faceBlended: 0, faceTrail: 0 }, IN_TEXTURE);
    }
    gl.readPixels(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT * 2, gl.RGBA, gl.UNSIGNED_BYTE, sampled);
    [this.leaving, this.coming].forEach(({ texture }) => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    });
    return [sampled.subarray(0, SAMPLE_PIXELS), sampled.subarray(SAMPLE_PIXELS)].map((pixels) =>
      shadeOf(pixels, SAMPLE_WIDTH, SAMPLE_HEIGHT),
    );
  }

  setMoves(moves: Float32Array | null): void {
    for (let at = 0; at < this.moves.length; at += 2) {
      this.moves[at] = moves ? moves[at] / SAMPLE_WIDTH : 0;
      this.moves[at + 1] = moves ? moves[at + 1] / SAMPLE_HEIGHT : 0;
    }
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.moveBuffer);
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.moves);
  }

  show(look: Look): void {
    this.paint(null, [0, 0, this.width, this.height], look, ON_SCREEN);
  }

  private paint(
    target: WebGLFramebuffer | null,
    [x, y, width, height]: [number, number, number, number],
    { moved, blended, faceBlended, faceTrail }: Look,
    upright: number,
  ): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(x, y, width, height);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.coming.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.leaving.texture);
    gl.uniform1f(this.uniform("moved"), moved);
    gl.uniform1f(this.uniform("blended"), blended);
    gl.uniform1f(this.uniform("faceBlended"), faceBlended);
    gl.uniform1f(this.uniform("faceTrail"), faceTrail);
    gl.uniform1f(this.uniform("upright"), upright);
    gl.drawElements(gl.TRIANGLES, this.triangles.length, gl.UNSIGNED_SHORT, 0);
  }

  private fitPicture(picture: Picture): void {
    if (picture.width === this.width && picture.height === this.height) return;
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, picture.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    picture.width = this.width;
    picture.height = this.height;
  }

  private upload(picture: Picture, source: HTMLVideoElement | ImageBitmap): void {
    if (source instanceof HTMLVideoElement && source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const { gl } = this;
    if (isCut(source)) {
      const { x, y } = this.cutArea ?? { x: 0, y: 0 };
      this.fitPicture(picture);
      gl.bindTexture(gl.TEXTURE_2D, picture.texture);
      return gl.texSubImage2D(gl.TEXTURE_2D, 0, Math.round(x * this.width), Math.round(y * this.height), gl.RGBA, gl.UNSIGNED_BYTE, source);
    }
    gl.bindTexture(gl.TEXTURE_2D, picture.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (width > 0 && height > 0) {
      picture.width = width;
      picture.height = height;
    }
  }

  private attach(location: number, values: Float32Array): WebGLBuffer {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, values, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    return buffer;
  }

  private uniform(name: string): WebGLUniformLocation | null {
    return this.gl.getUniformLocation(this.program, name);
  }
}

class CanvasPoseBridge implements PoseBridge {
  private painter: MeshPainter | null;
  private crossing: Crossing | null = null;
  private returning: Return | null = null;
  private frameRequest = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly face: HitArea | undefined,
    private readonly shoes: HitArea | undefined,
    private readonly cutArea: PictureRect | null,
  ) {
    const prepare = () => new MeshPainter(gl, canvas.width, canvas.height, face, cutArea);
    this.painter = prepare();
    this.painter.sample();
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.painter = null;
      this.arrive();
    });
    canvas.addEventListener("webglcontextrestored", () => (this.painter = prepare()));
    this.release();
  }

  headHome(way: WayHome, leftAtSeconds: number): boolean {
    const entry = way.entries[Math.floor(leftAtSeconds / way.stepSeconds)] ?? null;
    if (entry === null || !this.painter || this.crossing || this.returning || document.hidden) return false;
    const { home, faceClearFrom } = way;
    this.returning = { way, trip: { entry, home, faceClearFrom }, startedAt: performance.now(), shown: null, next: null };
    this.begin();
    return true;
  }

  carry(from: HTMLVideoElement, to: HTMLVideoElement, onArrived: () => void, cutsWhenTorn = false): boolean {
    try {
      return this.tryCarry(from, to, onArrived, cutsWhenTorn);
    } catch (error) {
      console.warn("pose bridge skipped", error);
      this.release();
      return false;
    }
  }

  private tryCarry(from: HTMLVideoElement, to: HTMLVideoElement, onArrived: () => void, cutsWhenTorn: boolean): boolean {
    const { painter } = this;
    if (!painter || document.hidden || (isCut(from) && isCut(to)) || ![from, to].every((video) => this.fits(video))) {
      this.release();
      return false;
    }
    const startedAt = performance.now();
    if (this.joinReturn(painter, to, onArrived, startedAt)) return true;
    const { crossing, returning } = this;
    if (crossing) painter.keepPainted(this.lookOf(crossing, startedAt));
    else if (returning?.next) this.keepReturnedFace(painter, returning.next, startedAt);
    else if (!returning) painter.takeLeaving(from, to);
    painter.takeComing(to, from);

    const [leaving, coming] = painter.sample();
    if (!crossing && !returning) {
      if (this.wouldShowDouble(leaving, coming)) return this.cutTo(painter, leaving, coming, { to, onArrived }, startedAt);
      if (looksAlike(differenceOf(leaving, coming))) return false;
    }
    if (cutsWhenTorn && measureFlow(leaving, coming).leftover > TORN_LEFTOVER) {
      this.release();
      onArrived();
      return true;
    }
    this.returning = null;
    this.cross(painter, leaving, coming, { to, onArrived, faceReadyAt: Infinity, faceMs: 0 }, startedAt);
    this.begin();
    return true;
  }

  release(): void {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0;
    this.crossing = null;
    this.returning = null;
    this.canvas.hidden = true;
  }

  dispose(): void {
    this.release();
    this.painter = null;
    this.canvas.remove();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private fits(video: HTMLVideoElement): boolean {
    if (!isCut(video)) return true;
    const { canvas, cutArea } = this;
    return cutArea !== null && video.videoWidth === Math.round(cutArea.w * canvas.width) && video.videoHeight === Math.round(cutArea.h * canvas.height);
  }

  private wouldShowDouble(leaving: Shade, coming: Shade): boolean {
    if (movesOnePartAlone({ sharpest: sharpestDifference(leaving, coming), face: this.faceDifference(leaving, coming) })) return true;
    return shiftsShoes(this.shoes ? sharpestDifference(leaving, coming, sampleAreaOf(this.shoes)) : null);
  }

  private faceDifference(leaving: Shade, coming: Shade): number | null {
    return this.face ? differenceWithin(sampleAreaOf(this.face), leaving, coming) : null;
  }

  private cutTo(
    painter: MeshPainter,
    leaving: Shade,
    coming: Shade,
    { to, onArrived }: Pick<Arrival, "to" | "onArrived">,
    startedAt: number,
  ): boolean {
    if (!faceMoves(this.faceDifference(leaving, coming))) {
      this.release();
      onArrived();
      return true;
    }
    painter.setMoves(null);
    this.crossing = { to, onArrived, faceReadyAt: Infinity, faceMs: 0, change: FACE_ONLY_CHANGE, startedAt, faceOnly: true };
    this.begin();
    return true;
  }

  private joinReturn(painter: MeshPainter, to: HTMLVideoElement, onArrived: () => void, now: number): boolean {
    const { returning } = this;
    if (!returning) return false;
    painter.takeComing(to);
    const [, coming] = painter.sample();
    if (returning.shown) painter.setMoves(returning.shown.moves);
    if (differenceOf(coming, returning.way.homeShade) > SAME_HOME_DIFFERENCE) return false;
    const { trip, startedAt } = returning;
    const faceClearMs = msUntilFaceClear(trip);
    const faceReadyAt = this.face ? Math.max(startedAt + faceClearMs, returning.next?.faceReadyAt ?? now) : Infinity;
    returning.next = { to, onArrived, faceReadyAt, faceMs: faceBlendMs(faceClearMs) };
    if (this.frameRequest === 0) this.begin();
    return true;
  }

  private keepReturnedFace(painter: MeshPainter, next: Arrival, now: number): void {
    if (next.faceReadyAt === Infinity) return;
    const faceBlended = ease(now - next.faceReadyAt, next.faceMs);
    if (faceBlended <= 0) return;
    painter.takeComing(next.to);
    painter.keepPainted({ moved: 0, blended: 0, faceBlended, faceTrail: 0 });
  }

  private cross(painter: MeshPainter, leaving: Shade, coming: Shade, next: Arrival, startedAt: number): void {
    const flow = measureFlow(leaving, coming);
    const change = planChange(flow);
    painter.setMoves(change.moveMs > 0 ? flow.moves : null);
    this.crossing = { ...next, change, startedAt: Math.max(startedAt, performance.now() - LONGEST_FIRST_STEP_MS), faceOnly: false };
  }

  private begin(): void {
    cancelAnimationFrame(this.frameRequest);
    this.advance();
    this.canvas.hidden = false;
  }

  private advance(): void {
    const { painter } = this;
    if (!painter) return;
    const now = performance.now();
    if (this.returning) this.stepHome(painter, this.returning, now);
    const { crossing } = this;
    if (crossing) {
      const look = this.lookOf(crossing, now);
      if (progressOf(crossing.change, now - crossing.startedAt).arrived) return this.arrive();
      painter.takeComing(crossing.to);
      painter.show(look);
    } else if (this.returning && !this.returning.next && this.returning.shown?.step === this.returning.way.home) {
      this.frameRequest = 0;
      return;
    }
    this.frameRequest = requestAnimationFrame(() => this.advance());
  }

  private stepHome(painter: MeshPainter, returning: Return, now: number): void {
    const { way, trip, startedAt, next } = returning;
    const stop = way.stops[Math.round(stepOnWay(trip, now - startedAt)) - way.stops[0].step];
    if (stop !== returning.shown) {
      painter.takeLeaving(stop.picture);
      painter.setMoves(stop.moves);
      returning.shown = stop;
    }
    if (next) painter.takeComing(next.to);
    if (next && stop.step === way.home) {
      const [leaving, coming] = painter.sample();
      this.returning = null;
      return this.cross(painter, leaving, coming, next, now);
    }
    painter.show({ moved: 0, blended: 0, faceBlended: next ? ease(now - next.faceReadyAt, next.faceMs) : 0, faceTrail: 0 });
  }

  private lookOf({ change, startedAt, faceReadyAt, faceMs, faceOnly }: Crossing, now: number): Look {
    const { moved, blended } = progressOf(change, now - startedAt);
    if (faceOnly) return { moved: 0, blended: 1, faceBlended: 0, faceTrail: 1 - blended };
    return { moved, blended, faceBlended: faceReadyAt < Infinity ? ease(now - faceReadyAt, faceMs) : 0, faceTrail: 0 };
  }

  private arrive(): void {
    const onArrived = this.crossing?.onArrived ?? this.returning?.next?.onArrived;
    this.release();
    onArrived?.();
  }
}

export function createPoseBridge(layer: HTMLElement, { width, height, hitAreas, phone }: ClipManifest): PoseBridge | null {
  const canvas = createElement("canvas", { width, height });
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  try {
    const area = (name: string) => hitAreas.find(({ id }) => id === name);
    const bridge = new CanvasPoseBridge(canvas, gl, area("face"), area("shoes"), phone?.area ?? null);
    layer.append(canvas);
    return bridge;
  } catch (error) {
    console.warn("pose bridge unavailable", error);
    return null;
  }
}
