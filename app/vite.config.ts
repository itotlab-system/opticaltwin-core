import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";

// The commit this bundle was built from, so the page can tell whether it and
// the server are the same version. "unknown" outside a git clone.
function gitCommit(): string {
  try {
    return execSync("git rev-parse --short=7 HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

// Dev: proxy API + generated models to the Python backend on :8000.
// LAN prod: `npm run build` -> dist/, served by the backend.
export default defineConfig({
  plugins: [react()],
  define: { __APP_COMMIT__: JSON.stringify(gitCommit()) },
  server: {
    host: true, // expose on the LAN for testing from other machines
    proxy: {
      "/api": "http://localhost:8000",
      "/model": "http://localhost:8000",
    },
  },
});
