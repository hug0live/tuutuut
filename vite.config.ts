import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

function getProcessEnv(): Record<string, string | undefined> {
  const processValue =
    typeof globalThis === "object"
      ? (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      : undefined;

  return processValue?.env ?? {};
}

function normalizeBasePath(value: string | undefined): string | undefined {
  const trimmedValue = value?.trim();

  if (!trimmedValue) {
    return undefined;
  }

  const withLeadingSlash = trimmedValue.charAt(0) === "/" ? trimmedValue : `/${trimmedValue}`;
  return withLeadingSlash.slice(-1) === "/" ? withLeadingSlash : `${withLeadingSlash}/`;
}

function resolveBasePath(env: Record<string, string>): string {
  const processEnv = getProcessEnv();
  const configuredBasePath = normalizeBasePath(processEnv.VITE_BASE_PATH ?? env.VITE_BASE_PATH);

  if (configuredBasePath) {
    return configuredBasePath;
  }

  const githubActions = processEnv.GITHUB_ACTIONS ?? env.GITHUB_ACTIONS;
  const repositorySlug = (processEnv.GITHUB_REPOSITORY ?? env.GITHUB_REPOSITORY)?.trim();

  if (githubActions === "true" && repositorySlug && repositorySlug.indexOf("/") !== -1) {
    const repositoryName = repositorySlug.split("/", 2)[1];
    return normalizeBasePath(repositoryName) ?? "/";
  }

  return "/";
}

function normalizeBusTrackerProxyPath(value: string | undefined): string {
  const trimmedValue = value?.trim();

  if (!trimmedValue) {
    return "/api/bus-tracker";
  }

  return trimmedValue.charAt(0) === "/" ? trimmedValue : `/${trimmedValue}`;
}

function resolveLastUpdatedAt(env: Record<string, string>): string {
  const processEnv = getProcessEnv();
  const candidates = [
    processEnv.VITE_APP_LAST_UPDATED_AT,
    env.VITE_APP_LAST_UPDATED_AT,
    processEnv.VERCEL_GIT_COMMIT_DATE,
    env.VERCEL_GIT_COMMIT_DATE,
    processEnv.CI_COMMIT_TIMESTAMP,
    env.CI_COMMIT_TIMESTAMP
  ];

  for (const value of candidates) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return new Date().toISOString();
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, new URL(".", import.meta.url).pathname, "");
  const busTrackerProxyPath = normalizeBusTrackerProxyPath(env.VITE_BUS_TRACKER_PROXY_PATH);
  const lastUpdatedAt = resolveLastUpdatedAt(env);
  const devGps = command === "serve" && mode === "development" && env.VITE_BT_DEV_GPS !== "false";
  const prodGps = command === "build" && (getProcessEnv().VITE_BT_PROD_GPS ?? env.VITE_BT_PROD_GPS) === "true";
  const localTracker = devGps || Boolean(env.VITE_BT_DEV_BOARDS && env.VITE_BT_BOARD_BUDGET_MS);

  return {
    base: resolveBasePath(env),
    define: {
      "import.meta.env.VITE_BT_DEV_GPS": JSON.stringify(devGps),
      "import.meta.env.VITE_BT_PROD_GPS": JSON.stringify(prodGps),
      __APP_LAST_UPDATED_AT__: JSON.stringify(lastUpdatedAt)
    },
    plugins: [react()],
    server: {
      host: localTracker ? "localhost" : "0.0.0.0",
      port: localTracker ? 3000 : 5173,
      strictPort: localTracker,
      proxy: {
        [busTrackerProxyPath]: {
          target: "https://bus-tracker.fr",
          changeOrigin: true,
          rewrite: (path) => path.replace(new RegExp(`^${busTrackerProxyPath}`), "/api")
        }
      }
    }
  };
});
