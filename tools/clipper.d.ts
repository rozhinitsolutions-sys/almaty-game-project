declare module 'clipper-lib' {
  export interface P { X: number; Y: number }
  export type Path = P[];
  export type Paths = Path[];
  export class PolyNode { Contour(): Path; Childs(): PolyNode[]; IsHole(): boolean }
  export class PolyTree extends PolyNode {}
  export class Clipper {
    constructor(opts?: number);
    AddPaths(p: Paths, type: number, closed: boolean): boolean;
    AddPath(p: Path, type: number, closed: boolean): boolean;
    Execute(op: number, out: Paths | PolyTree, subj: number, clip: number): boolean;
    static Area(p: Path): number;
    static CleanPolygons(p: Paths, distance: number): Paths;
    static PointInPolygon(p: P, path: Path): number;
    static StrictlySimple: boolean;
  }
  export class ClipperOffset {
    constructor(miter?: number, arc?: number);
    AddPaths(p: Paths, join: number, end: number): void;
    Execute(out: Paths, delta: number): void;
  }
  const lib: {
    Clipper: typeof Clipper; ClipperOffset: typeof ClipperOffset; PolyTree: typeof PolyTree;
    ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
    PolyType: { ptSubject: number; ptClip: number };
    PolyFillType: { pftEvenOdd: number; pftNonZero: number };
    JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
    EndType: { etOpenRound: number; etOpenButt: number; etOpenSquare: number; etClosedPolygon: number };
  };
  export default lib;
}
