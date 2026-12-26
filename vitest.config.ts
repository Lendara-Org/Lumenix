import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/*/src/**/*.test.{ts,tsx}"],
    coverage: {
      include: ["{apps,packages}/*/src/**/*.{ts,tsx}"],
      // Entry points only wire modules together.
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/main.{ts,tsx}",
        "**/demo.ts",
        "**/testing.ts",
        "**/*.fixture.ts",
      ],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
