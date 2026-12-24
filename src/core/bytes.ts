/** Kompaktní binární zápis: varinty, delty a typovaná pole. */
export class ByteWriter {
  buf = new Uint8Array(1 << 16);
  pos = 0;
  private need(n: number) {
    if (this.pos + n <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.pos + n));
    b.set(this.buf);
    this.buf = b;
  }
  u8(v: number) { this.need(1); this.buf[this.pos++] = v; }
  varint(v: number) {
    this.need(8);
    while (v > 127) { this.buf[this.pos++] = (v % 128) | 128; v = Math.floor(v / 128); }
    this.buf[this.pos++] = v;
  }
  svarint(v: number) { this.varint(v < 0 ? -v * 2 - 1 : v * 2); }
  bytes(b: Uint8Array) { this.need(b.length); this.buf.set(b, this.pos); this.pos += b.length; }
  str(s: string) { const b = new TextEncoder().encode(s); this.varint(b.length); this.bytes(b); }
  /** Pole kladných čísel. */
  arr(a: ArrayLike<number>) { this.varint(a.length); for (let i = 0; i < a.length; i++) this.varint(a[i]); }
  /** Pole kódované rozdíly sousedů (vhodné pro seřazená data). */
  deltas(a: ArrayLike<number>) {
    this.varint(a.length);
    for (let i = 0, p = 0; i < a.length; i++) { this.svarint(a[i] - p); p = a[i]; }
  }
  strs(a: string[]) { this.varint(a.length); for (const s of a) this.str(s); }
  done() { return this.buf.slice(0, this.pos); }
}

export class ByteReader {
  pos = 0;
  private dec = new TextDecoder();
  constructor(readonly buf: Uint8Array) {}
  u8() { return this.buf[this.pos++]; }
  varint() {
    let b = this.buf[this.pos++];
    if (b < 128) return b;
    let r = b & 127, m = 128;
    do { b = this.buf[this.pos++]; r += (b & 127) * m; m *= 128; } while (b >= 128);
    return r;
  }
  svarint() { const v = this.varint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  str() { const n = this.varint(); const s = this.dec.decode(this.buf.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
  arr<T extends Uint8Array | Uint16Array | Uint32Array>(C: new (n: number) => T): T {
    const a = new C(this.varint()); for (let i = 0; i < a.length; i++) a[i] = this.varint(); return a;
  }
  deltas<T extends Int32Array | Int16Array | Uint32Array>(C: new (n: number) => T): T {
    const a = new C(this.varint()); for (let i = 0, p = 0; i < a.length; i++) { p += this.svarint(); a[i] = p; } return a;
  }
  strs(): string[] { const n = this.varint(); const a: string[] = []; for (let i = 0; i < n; i++) a.push(this.str()); return a; }
}

/** Rostoucí číselné pole nad typovanou pamětí. */
export class Grow<T extends Int32Array | Uint32Array | Float64Array> {
  a: T; length = 0;
  constructor(private C: new (n: number) => T, cap = 1024) { this.a = new C(cap); }
  push(v: number) {
    if (this.length === this.a.length) { const b = new this.C(this.a.length * 2); b.set(this.a as never); this.a = b; }
    this.a[this.length++] = v;
  }
  done(): T { return this.a.slice(0, this.length) as T; }
}
