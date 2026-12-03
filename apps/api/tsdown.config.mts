import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    main: 'src/main.ts',
    instrumentation: 'src/instrumentation.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node26',
  outDir: 'dist',
  clean: true,
  fixedExtension: true,
  sourcemap: true,
  tsconfig: './tsconfig.json',
  deps: {
    alwaysBundle: [/^@moelian\//],
    onlyBundle: false,
  },
  outputOptions: {
    keepNames: true,
  },
});
