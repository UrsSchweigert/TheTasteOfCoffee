// A WebAssembly file imported as its bytes: esbuild's `binary` loader (scripts/build.ts) and the test setup (vitest.config.ts) both do this.
declare module '*.wasm' {
  const bytes: Uint8Array;
  export default bytes;
}

// Node's built-in WebAssembly object; the project's lib has no DOM or WebAssembly types.
declare namespace WebAssembly {
  interface Module {
    readonly brand?: never;
  }
  function compile(bytes: Uint8Array): Promise<Module>;
}
