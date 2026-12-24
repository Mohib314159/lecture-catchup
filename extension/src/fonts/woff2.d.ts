/** build.mjs puts the font's bytes in the bundle; the public demo and the test runner give an address instead. */
declare module '*.woff2' {
  const data: Uint8Array<ArrayBuffer> | string;
  export default data;
}
